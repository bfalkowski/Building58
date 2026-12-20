// A push whose own changes are the same as at the last review is a merge of main, not a round. Reads the Dev's checkout
// through the git function it is given.
// refusal sorts the error of the update-branch call: workflow (main's new commits change .github/workflows, which the App may not push, so a person
// hands over), conflict (the Dev merges main), moved (the head changed, so the next pass looks again), failed (anything else).

async function ownDiff(git, head, base) {
  const mb = (await git(['merge-base', head, base])).trim();
  return git(['diff', '--no-color', '--no-ext-diff', mb + '..' + head]);
}

async function sameOwnChanges(git, reviewed, head, base) {
  if (!reviewed || !head || !base) return false;
  try {
    return (await ownDiff(git, reviewed, base)) === (await ownDiff(git, head, base));
  } catch (e) { return false; }
}

const noteMerge = (rec, head) => { rec.mainMerges = (rec.mainMerges || 0) + 1; rec.head = head; return rec; };
const roundsLine = (rounds, merges) => rounds + (rounds === 1 ? ' round' : ' rounds') + (merges ? ', plus ' + merges + (merges === 1 ? ' merge' : ' merges') + ' of main' : '');

function coveredHead(rec, commit) {
  let at = commit;
  for (let i = 0; rec && rec.covers && rec.covers[at] && i < 1000; i++) at = rec.covers[at];
  return at;
}
const coveredVerdict = (v, head) => (v && ['merge', 'fix'].includes(v.kind) && head && head !== v.commit ? Object.assign({}, v, { commit: head }) : v);

function refusal(text) {
  const said = String(text || '');
  if (/workflow/i.test(said)) return { kind: 'workflow' };
  if (/conflict/i.test(said)) return { kind: 'conflict' };
  if (/expected head sha|head ref/i.test(said)) return { kind: 'moved' };
  return { kind: 'failed' };
}

export { refusal, coveredHead, coveredVerdict, sameOwnChanges, noteMerge, roundsLine };
