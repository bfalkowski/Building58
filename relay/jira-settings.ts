// The settings of a Jira ticket store: RELAY_JIRA_URL (the site address, https only), RELAY_JIRA_PROJECT (the project
// key), RELAY_JIRA_USER (the account email) and RELAY_JIRA_TOKEN (the API token). readJira(env) returns
// { settings } or { error }, where error is one line that never holds the token. settings.host is the one host the
// egress proxy lets the room reach for Jira (relay/egress-proxy.ts takes it from RELAY_JIRA_URL by jiraHost).
// redactJira(text, env) takes the token, and the basic-auth form of user and token, out of any text, for an error
// or a log line. Tests: relay/test/jira-settings.test.ts.
import { scrub } from './scrub.ts';

const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const PROJECT = /^[A-Z][A-Z0-9_]{1,9}$/;

function jiraHost(value) {
  let u;
  try { u = new URL(String(value || '').trim()); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return null;
  return HOST.test(u.hostname) ? u.hostname : null;
}

function readJira(env) {
  const e = env || {};
  const host = jiraHost(e.RELAY_JIRA_URL);
  if (!host) return { error: 'RELAY_JIRA_URL must be an https address of a Jira site, such as https://acme.atlassian.net.' };
  const project = String(e.RELAY_JIRA_PROJECT || '').trim();
  if (!PROJECT.test(project)) return { error: 'RELAY_JIRA_PROJECT must be a project key, such as ABC (capitals, digits, underscore).' };
  const user = String(e.RELAY_JIRA_USER || '').trim();
  if (!/^[^\s@]+@[^\s@]+$/.test(user)) return { error: 'RELAY_JIRA_USER must be the email of the Jira account.' };
  const token = String(e.RELAY_JIRA_TOKEN || '').trim();
  if (!token) return { error: 'RELAY_JIRA_TOKEN is empty: make an API token (docs/manual/jira.md).' };
  return { settings: { url: 'https://' + host, host, project, user, token } };
}

function redactJira(text, env) {
  const e = env || {};
  let out = String(text == null ? '' : text);
  const token = String(e.RELAY_JIRA_TOKEN || '').trim();
  const user = String(e.RELAY_JIRA_USER || '').trim();
  if (token) {
    const pair = Buffer.from(user + ':' + token).toString('base64');
    for (const v of [pair, token]) out = out.split(v).join('[removed]');
  }
  return scrub(out);
}

export { readJira, redactJira, jiraHost };
