// The wait lines for the briefs of the roles that run commands but are not a Dev (ticket 1136): the PM, the Lead and, in
// office/reviews.js, the reviewer. Claude Code refuses a command that starts with sleep, and each refusal costs a turn, so a
// brief says it first. The Dev's brief says the same in relay/tasks.ts (ticket 1093), with the wait.ts command on top. The
// manager's brief has no line: it runs no command that waits, and says to set no timer or loop.
// relay/test/wait-lines.test.ts holds each brief to the rule, and the reviewer's copy to this text.
export const WAIT_LINES = 'Never put sleep in front of a command. To wait for a condition, load Monitor first with ToolSearch "select:Monitor" and use an until-loop in it, or run a background until-loop. ';
export const WAIT_LINES_SHORT = 'Never put sleep in front of a command; wait with Monitor (load it with ToolSearch "select:Monitor") or a background until-loop. ';
