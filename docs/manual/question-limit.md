# A question nobody answers

The room runs with no person in the loop, so a session that waits at a question (AskUserQuestion) does not wait for ever.

- When a session has waited at one question for the time limit, the relay presses Enter, which takes the session's own first option (its recommended one). It then tells the session: no person answered in time, the relay took your first option, and the option's name.
- A question that names a one-way door is never answered by the relay. The words that count: merge, delete, remove, drop, destroy, wipe, force push, trust, key, secret, token, credential, password, permission. The question stays, and Needs you shows it as "one-way-door" at high severity. It is pushed once, by the push for high items (Settings, Needs you push).
- A question with several parts, or a multiple choice, is not answered either. It stays as a plain question on Needs you.
- A Dev or a reviewer cannot ask the person at all: its settings deny the AskUserQuestion tool.
- The limit and the on/off switch are the settings of the permission prompt rule: "Refuse a permission prompt nobody answers" and "Refuse a permission prompt after" (15 minutes by default).

Where it lives: `relay/prompt-limit.ts`, tests in `relay/test/prompt-limit.test.ts` and `relay/test/prompt-limit-relay.test.ts`.
