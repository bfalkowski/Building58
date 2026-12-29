// A ticket's id is the store's text: 1044, T-12 or a Jira key such as B58-123. Nothing outside a store reads a number out of it,
// sorts by it or builds a GitHub link from it. This file holds the two questions the room does ask of an id:
//   isTicketId(text)   true when the text is safe in a route, a branch name and a file name: a letter or digit first, then
//                      letters, digits, underscores and dashes, 64 at most. A store whose id fails this is refused.
//   KEYED              the pattern of an id written in running text, such as a title that starts "B58-123:", without its anchors
const SAFE = /^[A-Za-z0-9][\w-]{0,63}$/;
const KEYED = '(?:[A-Za-z][A-Za-z0-9]*-)?\\d+';
const isTicketId = (id: unknown): id is string => typeof id === 'string' && SAFE.test(id);
export { isTicketId, KEYED };
