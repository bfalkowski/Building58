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

## Give work to the room in Jira

Set `RELAY_JIRA_ROOM_USER` to the Jira account id of the user that stands for the room (empty by default, which turns this off). Find it in the profile address of the user, `.../people/<account id>`. Use a user apart from the API token's account if you can.

Each Autopilot tick the relay asks Jira, with one search, for the tickets of the project changed since its last look. It opens no port. The first look after a start sets the starting point and returns nothing, so a ticket assigned while the relay was down is not started: assign it again. The reader (`relay/jira-changes.ts`) only reads; what acts on a change is `relay/jira-assign.ts`, so a webhook can replace the search later with no other change.

The rule: a ticket in Triage that a person assigns to the room user counts as the person's approval. The room moves it to Ready and puts a note on it that says who assigned it and when. It does not start the ticket when:

- the one who assigned it is the room's own account (the API token's account, or the room user itself);
- its title or body names `docs/constitution.md`, `CLAUDE.md`, `.github/workflows`, settings, trust, permissions or keys, or a session edited its text after it was filed. It stays in Triage with one note that says why, and the person approves it there;
- it is no longer assigned to the room user, or is not in Triage.
