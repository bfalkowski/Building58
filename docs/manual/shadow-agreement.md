# Shadow agreement on the Metrics page

The card **Shadow agreement** on the Trouble floor of Metrics shows how close a rung that is off comes to what the person does (article 5, `docs/manual/shadow-lead.md`). It reads the shadow records the relay keeps (`shadow.jsonl`) and is in `GET /channels/{channel}/metrics` as `shadow.agreement`. Shadow never acts, and the card sets no bar: it turns no rung on.

One row for each rung and each ticket kind (feature, bug, jam, and so on, or `unknown` when a record has none), and one row `all` for the rung. Each row has four numbers:

| Number | Meaning |
| --- | --- |
| Matches | The rung named the ticket to start or the PR to merge first, and the person did the same within the shadow window. |
| Misses | The person started the ticket or merged the PR and the rung had named nothing before it. |
| Wrong moves | The rung named it and the person did not do it within the shadow window, or closed the PR. |
| Cases | Matches, misses and wrong moves added up: the cases the rung has been judged on. |

Rung 3 is the Lead starting tickets, rung 4 the Lead merging and rung 5 Autopilot. The card counts the cases of this channel for all time, not only the range chosen on the page. With no case yet it says so. The counting is `agreement` in `relay/shadow-plan.ts`.
