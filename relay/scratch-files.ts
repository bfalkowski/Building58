// The scratch files a Dev writes in its checkout and deletes after: the review answer and the PR body. They are
// never work, so they stay out of git:
//   SCRATCH lists their names, at the top of a checkout. .gitignore lists the same names.
//   isScratch(file) -> whether a path is one of them.
// The merge hold (relay/merge-hold.ts) ignores a change to one, so a deleted tracked copy holds no merge, and
// the pre-commit hook (.githooks/no-scratch.js) refuses a commit that adds one.
const SCRATCH = ['.reply.md', '.pr-body.md'];
const isScratch = (file) => SCRATCH.includes(String(file));

export { SCRATCH, isScratch };
