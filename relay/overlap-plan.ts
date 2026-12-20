// Which open tasks change the same file, and the one note each pair gets. Plain, so the tests can run it on its own;
// relay/overlap.ts reads the files with git and adds the notes.
//
// A row is one open task with a ticket: its ticket id, when its task began, and the files it changes (committed,
// uncommitted and untracked). Two rows that share a file are a pair. The later task (the one that began later, and
// on a tie the higher ticket id) gets the note, and the earlier one gets none: the later Dev is the one who must
// rebase. A pair gets one note: noteFor starts it with "Overlap with <ticket>:", and a ticket that already has a note
// that starts so gets no second one, so a restart does not note a pair again. Rows of different repos are never a pair.
const MAX_FILES = 5;

const lead = (other) => 'Overlap with ' + other + ':';
const alike = (a, b) => a.repo === b.repo && a.ticket !== b.ticket;
const laterOf = (a, b) => (a.began !== b.began ? (a.began > b.began ? a : b) : String(a.ticket) > String(b.ticket) ? a : b);

function sharedFiles(a, b) {
  const mine = new Set(b.files);
  return a.files.filter((f) => mine.has(f));
}

function pairsOf(rows) {
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      if (!alike(rows[i], rows[j])) continue;
      const files = sharedFiles(rows[i], rows[j]);
      if (!files.length) continue;
      const later = laterOf(rows[i], rows[j]);
      out.push({ later: later.ticket, other: (later === rows[i] ? rows[j] : rows[i]).ticket, files });
    }
  }
  return out;
}

function noteFor(pair) {
  const shown = pair.files.slice(0, MAX_FILES).join(', ');
  const more = pair.files.length - MAX_FILES;
  const names = pair.files.length === 1 ? 'the file ' + shown : pair.files.length + ' files: ' + shown + (more > 0 ? ' and ' + more + ' more' : '');
  return lead(pair.other) + ' ' + names + ' changes in both. ' + pair.other + ' began first, so merging it first leaves this ticket to rebase on it. Nothing stops either Dev.';
}

const knows = (notes, pair) => (notes || []).some((n) => n && typeof n.text === 'string' && n.text.startsWith(lead(pair.other)));

function toNote(rows, notesOf) {
  return pairsOf(rows).filter((p) => !knows(notesOf(p.later), p)).map((p) => ({ ticket: p.later, other: p.other, text: noteFor(p) }));
}

function overlapsOf(rows) {
  const by = new Map();
  for (const p of pairsOf(rows)) {
    for (const [ticket, other] of [[p.later, p.other], [p.other, p.later]]) {
      if (!by.has(ticket)) by.set(ticket, []);
      by.get(ticket).push({ ticket: other, files: p.files, later: ticket === p.later });
    }
  }
  return by;
}

export { MAX_FILES, pairsOf, noteFor, knows, toNote, overlapsOf, lead };
