// Last hook time across a relay restart: saved once a hook came, read back as actAt, hookAt, then now.
'use strict';
function savedActAt(t) { return t.hooked && t.lastActAt ? t.lastActAt : undefined; }
function takenBackActAt(saved, now) { return Number(saved.actAt) || Number(saved.hookAt) || now; }
module.exports = { savedActAt, takenBackActAt };
