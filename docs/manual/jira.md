# Jira ticket store: settings

Part 1 of the Jira store: the settings, the egress rule and the token's care. The start check, the Health line and the write queue come in the next part.

## Make the API token

1. Sign in to Atlassian as the account the room will use (a service account is best, so the token is not a person's).
2. Open https://id.atlassian.com/manage-profile/security/api-tokens and choose **Create API token**.
3. Name it (for example `building58`), set an expiry, and copy the token. It starts with `ATATT`. Atlassian shows it once.
4. Put it in the room's `.env` as `RELAY_JIRA_TOKEN`. Never put it in a ticket, a brief, a URL or a commit: the secret check stops the `ATATT` shape, and the relay's scrub and error texts remove it.

## The settings

| Setting | Value |
| --- | --- |
| `RELAY_JIRA_URL` | The site address, https only, such as `https://acme.atlassian.net`. No path, no user in it. |
| `RELAY_JIRA_PROJECT` | The project key, such as `ABC`. |
| `RELAY_JIRA_USER` | The email of the account that made the token. |
| `RELAY_JIRA_TOKEN` | The API token. |

The egress proxy allows the one host of `RELAY_JIRA_URL` (`acme.atlassian.net`), port 443, and no other Atlassian host. Set `RELAY_JIRA_URL` before `docker compose up -d --build`; the proxy reads it at start.

## Permissions the user needs

In the project `RELAY_JIRA_PROJECT`, the account needs these project permissions: Browse projects, Create issues, Edit issues, Transition issues, Add comments, and Assign issues if the room assigns tickets. It needs no admin rights.

## The status map

Which Jira status is which room status (Triage, Ready, In progress, In review, Done) is set in the next part, with the start check that reads the project's statuses and says in one line which is missing.
