// Which routes a session's own token reaches, as a pure function: relay/server.ts asks it for each
// request with a token, and relay/openapi.ts asks it for each operation, so docs/openapi.json says which
// tokens reach a route from the same rule the relay keeps. A route a token reaches may still refuse it,
// such as a priority without its switch. rest is the path under /channels/{channel}, and seat is true
// for a session that is a seat in a game round.

const MANAGER_READS = /^\/(manager|waits|jams|jams\/kinds|metrics|tickets|rules|lessons|pause\/past|chat(\/[\w-]{1,64})?)$/;
const MANAGER_WRITES = /^\/(manager\/(lower|note|retro)|pause|pause\/retro|tickets|chat(\/[\w-]{1,64})?|tickets\/[\w-]{1,64}\/note|commands|terminals\/context)$/;
function managerReaches(method, rest) {
  return method === 'GET' ? MANAGER_READS.test(rest) || /^\/tickets\/[\w-]{1,64}$/.test(rest) : method === 'POST' && MANAGER_WRITES.test(rest);
}

function tokenReaches(agent, method, rest, seat?) {
  if (agent.role === 'manager' && !agent.lead) return managerReaches(method, rest);
  const proposer = agent.role === 'coo' || agent.role === 'security' || agent.role === 'acceptance';
  const plays = method === 'POST' && rest === '/play';
  return !!((plays || (seat ? method === 'POST' && (rest === '/commands' || rest === '/terminals/context') : ((rest === '/tickets' && !(proposer && method !== 'GET')) || (!proposer && /^\/chat(\/[\w-]{1,64})?$/.test(rest)) || (agent.lead && method === 'GET' && rest === '/floor') || (method === 'GET' && rest === '/rules') || (method === 'GET' && rest === '/lessons') || (!proposer && method === 'POST' && rest === '/lessons') ||
    (agent.board && ((method === 'GET' && rest === '/tasks') || (method === 'POST' && (rest === '/floor/stop' || rest === '/floor/end-job' || /^\/(tasks|tickets)\/[^/]+\/move$/.test(rest))))) ||
    (agent.lead && agent.starts > 0 && method === 'POST' && /^\/tickets\/[^/]+\/start$/.test(rest)) ||
    (agent.lead && method === 'POST' && rest === '/ready') ||
    (agent.lead && method === 'POST' && rest === '/shadow/answer') ||
    (agent.lead && method === 'POST' && /^\/(jams|stuck|rerun|failures)$/.test(rest)) ||
    (agent.lead && method === 'POST' && /^\/lead\/(tell|bring-back|hand-back|stop-command)$/.test(rest)) ||
    (agent.lead && method === 'POST' && /^\/failures\/[\w-]{1,64}\/tickets$/.test(rest)) ||
    (method === 'GET' && rest === '/failures') ||
    (agent.role === 'coo' && ((method === 'GET' && rest === '/officers/coo/measures') || (method === 'POST' && rest === '/officers/coo/report'))) ||
    (agent.role === 'security' && ((method === 'GET' && rest === '/officers/security/measures') || (method === 'POST' && rest === '/officers/security/report'))) ||
    (agent.role === 'acceptance' && method === 'POST' && rest === '/acceptance/report') ||
    ((agent.role === 'reviewer' || !!agent.reviewOf) && method === 'POST' && rest === '/autopilot/verdict') ||
    ((agent.role === 'pm' || agent.lead) && method === 'POST' && /^\/tickets\/[\w-]{1,64}\/order$/.test(rest)) ||
    ((agent.role === 'pm' || agent.lead) && method === 'POST' && /^\/tickets\/[\w-]{1,64}\/(edit|propose)$/.test(rest)) ||
    (!proposer && agent.role !== 'reviewer' && !agent.reviewOf && method === 'POST' && /^\/tickets\/[\w-]{1,64}\/propose$/.test(rest)) ||
    (agent.role === 'pm' && method === 'POST' && /^\/tickets\/[\w-]{1,64}\/(advice|pm-approve)$/.test(rest)) ||
    (agent.role === 'pm' && ((method === 'GET' && rest === '/proposals') || (method === 'POST' && /^\/proposals\/[\w-]{1,64}$/.test(rest)))) ||
    (!proposer && method === 'POST' && /^\/tickets\/[\w-]{1,64}\/note$/.test(rest)) ||
    (!proposer && agent.role !== 'reviewer' && !agent.reviewOf && method === 'POST' && /^\/tickets\/[\w-]{1,64}\/ask$/.test(rest)) ||
    (agent.lead && method === 'POST' && rest === '/reviews/lead') ||
    (agent.lead && method === 'POST' && rest === '/autopilot/fix') ||
    (agent.lead && agent.merge && method === 'POST' && rest === '/merge') ||
    ((agent.role === 'pm' || agent.lead) && method === 'POST' && rest === '/autopilot/gate') ||
    (method === 'POST' && rest === '/terminals/context') ||
    (method === 'POST' && rest === '/commands')))));
}

export { tokenReaches };
