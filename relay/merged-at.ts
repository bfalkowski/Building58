// When a task's PR merged: the time of its merged event, or, for a done task with a PR, the time it moved to
// done. null when it has not merged. mergesSince counts the tasks merged at or after a time (ms). Used by relay/coo.ts and by the Ready line of relay/needs-you.ts.
const doneAt = (task) => { const h = (task.history || []).find((x) => x.type === 'moved' && x.to === 'done'); return h ? h.at : null; };
function mergedAtOf(task) {
  const m = (task.history || []).find((x) => x.type === 'merged' && x.pr === task.pr);
  if (m) return m.at;
  return task.pr && task.state === 'done' ? doneAt(task) : null;
}

const mergesSince = (list, from) => list.filter((t) => Date.parse(mergedAtOf(t)) >= from).length;

export { mergedAtOf, mergesSince };
