#!/bin/sh
# Stands in for claude when the real-server test starts the helper with HELPER_CLAUDE pointing here: it runs the script the
# test left in the checkout, so the test needs no command of its own in the request.
exec sh "$PWD/.container-probe.sh"
