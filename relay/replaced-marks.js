// One-off: the mark "replaced" can no longer be set, since a ticket is replaced only when it is
// rejected with closedAs "replaced". A ticket stored before that may still carry it.
//   plan(all)  the change for each ticket that carries the mark, as [id, changes]. A ticket in Triage
//              or Ready is rejected as replaced (for the ticket in replacedBy when it names one), and a
//              Ready one loses its approval, as when a person rejects it. A started, done or rejected
//              ticket only loses the mark. Each change clears mark and replacedBy.
//   sweep(channel, all, update)  writes each change with update(channel, id, changes), one ticket at a
//              time, so a failure stops at a ticket that is whole. It answers true when every write
//              went through and false when one threw, so the caller tries again on the next listing.
// Delete this file, its test and its call in relay/tickets.js once no stored ticket carries the mark.
'use strict';

function plan(all) {
  return all.filter((t) => t.mark === 'replaced').map((t) => {
    const clear = { mark: null, replacedBy: null };
    if (t.status !== 'triage' && t.status !== 'ready') return [t.id, clear];
    const by = typeof t.replacedBy === 'string' && t.replacedBy ? [t.replacedBy] : [];
    return [t.id, Object.assign(clear, { status: 'rejected', closedAs: 'replaced', closedFor: by, proposal: null }, t.status === 'ready' ? { approvedBy: 'none' } : {})];
  });
}

async function sweep(channel, all, update) {
  for (const [id, changes] of plan(all)) {
    try { await update(channel, id, changes); } catch (e) { console.error('Could not clear the replaced mark of ' + id + ': ' + e.message); return false; }
  }
  return true;
}

module.exports = { plan, sweep };
