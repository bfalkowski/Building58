#!/usr/bin/env python3
"""Holds one session's pty-bridge.py for the session host, so a new host can take the session over.

    python3 pty-holder.py SOCKET KEEP COMMAND [ARGS...]

COMMAND is the bridge's whole command line (relay/session-host.ts builds it, through setpriv with a session
user). The holder runs as the relay's user and starts it with pipes: stdin for keys, stdout and stderr for
output, and fd 3 for resize lines. It listens on SOCKET, in the host's private folder, which a session cannot
open, and prints "ready" when it does. It keeps the last KEEP bytes of output and how many bytes came out in all.

A frame is one letter, a length in four bytes (big endian) and that many bytes.
  from the host: A attach  {"epoch", "from"}  becomes the connection that is served, if its epoch is the highest yet.
                           The holder answers T {"pid", "total", "exited", "code"}, then every byte from offset FROM
                           that it still keeps as O, then X when the bridge has ended.
                 W bytes   to the bridge's stdin       R "COLS ROWS"  a resize       H  closes the bridge's stdin
                 S {"signal"}  sends a signal to the bridge                          D  the host has the exit: leave
                 P         answered with P, on any connection, attached or not
  to the host:   O output, X {"code"} when the bridge ended, B when another host attached, N when an attach
                 was refused for its epoch, T and P as above.
A host that attaches replaces the one before it, which hears B. A connection that is not the one served can close
without any effect. When the one served closes, the holder hangs up the bridge, as the bridge does when its stdin
closes, and leaves after the bridge ends. It leaves after the host sends D, or at once when the bridge ended and no
host is attached. That is how a host hands its sessions to a new host without ending any of them
(relay/session-host.ts). Only the standard library.
"""
import errno, json, os, select, signal, socket, struct, subprocess, sys

HEAD = struct.Struct('>cI')


def frame(kind, payload=b''):
    return HEAD.pack(kind, len(payload)) + payload


class Conn:
    def __init__(self, sock):
        self.sock, self.inbuf, self.out, self.attached, self.epoch = sock, b'', b'', False, 0
        sock.setblocking(False)

    def send(self, kind, payload=b''):
        self.out += frame(kind, payload)

    def frames(self):
        while len(self.inbuf) >= HEAD.size:
            kind, n = HEAD.unpack_from(self.inbuf)
            if len(self.inbuf) < HEAD.size + n:
                return
            payload = self.inbuf[HEAD.size:HEAD.size + n]
            self.inbuf = self.inbuf[HEAD.size + n:]
            yield kind, payload


def main():
    path, keep, cmd = sys.argv[1], int(sys.argv[2]), sys.argv[3:]
    st = {'ring': b'', 'total': 0, 'code': None, 'exited': False, 'stdin': b'', 'served': False}
    current, conns = [], []
    listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    listener.bind(path)
    os.chmod(path, 0o600)
    listener.listen(8)
    listener.setblocking(False)
    ctl_r, ctl_w = os.pipe()
    proc = None

    def add(data):
        st['total'] += len(data)
        st['ring'] = (st['ring'] + data)[-keep:]
        if current:
            current[0].send(b'O', data)

    try:
        proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                pass_fds=(3,), preexec_fn=lambda: os.dup2(ctl_r, 3))
    except OSError as e:
        why = (cmd[0] + ' was not found.') if e.errno == errno.ENOENT else e.strerror
        add(('\r\nCould not start the terminal: %s\r\n' % why).encode())
        st['exited'], st['code'] = True, 1
    os.close(ctl_r)
    stdin_fd = out_fd = None
    if proc:
        stdin_fd, out_fd = proc.stdin.fileno(), proc.stdout.fileno()
        os.set_blocking(stdin_fd, False)
        os.set_blocking(out_fd, False)
        signal.signal(signal.SIGTERM, lambda *_: proc.poll() is None and proc.send_signal(signal.SIGTERM))
    sys.stdout.write('ready\n')
    sys.stdout.flush()

    def hang_up():
        nonlocal stdin_fd
        if stdin_fd is not None:
            proc.stdin.close()
            stdin_fd = None

    def attach(c, payload):
        try:
            a = json.loads(payload)
            epoch, start = int(a['epoch']), int(a['from'])
        except (ValueError, KeyError, TypeError):
            c.send(b'N', b'{}')
            return
        if current and epoch <= current[0].epoch:
            c.send(b'N', json.dumps({'epoch': current[0].epoch}).encode())
            return
        if current:
            current[0].send(b'B')
            current[0].attached = False
        c.attached, c.epoch, st['served'] = True, epoch, True
        current[:] = [c]
        c.send(b'T', json.dumps({'pid': proc.pid if proc else 0, 'total': st['total'], 'exited': st['exited'], 'code': st['code']}).encode())
        have = st['total'] - len(st['ring'])
        begin = max(start, have)
        if st['total'] > begin:
            c.send(b'O', st['ring'][begin - have:])
        if st['exited']:
            c.send(b'X', json.dumps({'code': st['code']}).encode())

    def serve(c, kind, payload):
        if kind == b'P':
            c.send(b'P')
        elif kind == b'A':
            attach(c, payload)
        elif not current or current[0] is not c or st['exited']:
            return
        elif kind == b'W':
            if stdin_fd is not None:
                st['stdin'] += payload
        elif kind == b'R':
            try:
                os.write(ctl_w, payload + b'\n')
            except OSError:
                pass
        elif kind == b'H':
            hang_up()
        elif kind == b'S':
            try:
                proc.send_signal(int(json.loads(payload)['signal']))
            except (OSError, ValueError, KeyError, TypeError):
                pass

    while True:
        if out_fd is None and proc and not st['exited']:
            rc = proc.wait()
            st['code'], st['exited'] = (rc if rc >= 0 else None), True
            if current:
                current[0].send(b'X', json.dumps({'code': st['code']}).encode())
        if st['exited'] and st['served'] and not current:
            return
        rl = [listener] + [c.sock for c in conns] + ([out_fd] if out_fd is not None else [])
        wl = [c.sock for c in conns if c.out] + ([stdin_fd] if st['stdin'] and stdin_fd is not None else [])
        ready, writable, _ = select.select(rl, wl, [])
        if out_fd is not None and out_fd in ready:
            try:
                data = os.read(out_fd, 65536)
            except BlockingIOError:
                data = None
            except OSError:
                data = b''
            if data == b'':
                out_fd = None
            elif data:
                add(data)
        if stdin_fd is not None and stdin_fd in writable:
            try:
                n = os.write(stdin_fd, st['stdin'])
                st['stdin'] = st['stdin'][n:]
            except BlockingIOError:
                pass
            except OSError:
                st['stdin'] = b''
        if listener in ready:
            try:
                conns.append(Conn(listener.accept()[0]))
            except BlockingIOError:
                pass
        for c in list(conns):
            if c.sock in writable and c.out:
                try:
                    c.out = c.out[c.sock.send(c.out):]
                except BlockingIOError:
                    pass
                except OSError:
                    c.out = b''
            if c.sock not in ready:
                continue
            try:
                data = c.sock.recv(65536)
            except BlockingIOError:
                continue
            except OSError:
                data = b''
            if data:
                c.inbuf += data
                for kind, payload in c.frames():
                    if kind == b'D' and current and current[0] is c:
                        if st['exited']:
                            return
                    else:
                        serve(c, kind, payload)
                continue
            conns.remove(c)
            c.sock.close()
            if current and current[0] is c:
                current.clear()
                hang_up()


if __name__ == '__main__':
    main()
