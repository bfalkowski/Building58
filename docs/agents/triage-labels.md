# Triage labels

The skills use five triage roles and two categories. The room has states, not labels, so each role
maps to a state or an action. Do not add a label or a state to match the skill (only the person adds
a label).

| Skill role | In the room |
| --- | --- |
| `needs-triage` | The state Triage. Every ticket a session files starts there. |
| `ready-for-agent` | The state Ready. Only the person, or a PM at its trust rung, moves a ticket there. A skill never does. |
| `needs-info` | A note that asks the question: `node relay/ticket.js note T-1 --body - <<'EOF'`. The ticket stays in Triage. |
| `ready-for-human` | A ticket for the person. File it with a title that starts `For the person:` and a first body line that says what only the person can do. It stays in Triage, since only the person approves it. |
| `wontfix` | A close with a reason: `node relay/ticket.js close T-5 --why 'Why it will not be done'`. The person approves it. |

| Skill category | In the room (`--kind`) |
| --- | --- |
| `bug` | `bug`. A stuck-work problem (a stall, a flaky test, a red main) is `jam`. |
| `enhancement` | `feature`. Docs-only work is `docs`, and test-only work is `tests`. |

`node relay/ticket.js kinds` lists the kinds.
