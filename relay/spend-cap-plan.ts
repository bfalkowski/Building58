// The plain rules of the spend cap per ticket (1362), as functions with no side effects, so the tests run them
// without a relay. relay/spend-cap.ts reads each Dev's spend and applies them. A cap is in dollars at API prices
// (relay/prices.ts), counted over every Dev session of one ticket, and it is off until the person turns on
// Spend cap per ticket in Settings.
//
//   levelOf({ on, capUsd, spentUsd, warnPercent }) -> off (no cap), ok, warn (at warnPercent of the cap) or stop (at the cap)
//   reservedOf(capUsd, reservePercent) -> the dollars held back for a ticket when it starts
//   committedOf(list, reservePercent) -> dollars held for the building tickets: each holds its larger of spend so far and its reserve
//   startProblem({ on, totalUsd, capUsd, reservePercent, list }) -> why a new ticket may not start, or null. Only with a total above 0
//   raiseTo(capUsd, spentUsd) -> the cap the Raise and resume button offers: double the cap, and above the spend so far
//   lineOf(found) -> the Needs you line for a ticket whose Dev was stopped at its cap
import { oneLine } from './clean.ts';

const money = (n) => '$' + (Math.round(Number(n) * 100) / 100).toFixed(2);

function levelOf({ on, capUsd, spentUsd, warnPercent }) {
  if (!on || !(capUsd > 0)) return 'off';
  const spent = Number(spentUsd) || 0;
  if (spent >= capUsd) return 'stop';
  return spent >= (capUsd * warnPercent) / 100 ? 'warn' : 'ok';
}

const reservedOf = (capUsd, reservePercent) => (capUsd > 0 ? (capUsd * Math.max(0, reservePercent)) / 100 : 0);

const committedOf = (list, reservePercent) => list.reduce((sum, t) => sum + Math.max(Number(t.spentUsd) || 0, reservedOf(t.capUsd, reservePercent)), 0);

function startProblem({ on, totalUsd, capUsd, reservePercent, list }) {
  if (!on || !(totalUsd > 0) || !(capUsd > 0)) return null;
  const held = committedOf(list, reservePercent), want = reservedOf(capUsd, reservePercent);
  if (held + want <= totalUsd) return null;
  return 'The tickets being built hold ' + money(held) + ' of the ' + money(totalUsd) + ' total spend cap, and this one needs ' + money(want) + ' reserved. Finish one first, or raise Total spend cap in Settings.';
}

const raiseTo = (capUsd, spentUsd) => Math.max(Math.ceil(capUsd * 2), Math.ceil(Number(spentUsd) || 0) + 1);

function lineOf(found) {
  return oneLine((found.ticket ? 'Ticket ' + oneLine(found.ticket, 20) : 'A task') + ' reached its spend cap: ' + money(found.spentUsd) + ' spent of ' + money(found.capUsd) + ', so its Dev was stopped. Raise the cap and resume it, or keep it stopped.', 300);
}

export { money, levelOf, reservedOf, committedOf, startProblem, raiseTo, lineOf };
