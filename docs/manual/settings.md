# Settings: Models and skills

In **Settings**, the tab **Roles** has a group **Models and skills**. Each role (the Lead, Devs, reviewers, the PM, the manager, the COO and the security officer) has four rows:

- **model**: the model a new session runs on. Empty: your own default.
- **extra skills** and **why for each extra skill**: skills its brief names besides its steps. Only the ones installed here go in.
- **skill steps**: the steps the role's brief tells it to run. Each step has a skill, when to run it, and why. The step marked "Starts the session" is the skill typed in as the session's first command.

## Where a role's skills come from

The defaults are in the relay's code (`relay/skill-names.ts`). The setting `<role>Steps` holds the list the room uses, and the briefs read it. Installed skills come from Claude Code's own files, which the room reads and never writes.

## What you can change

In a step, change the skill, when to run it, or why. A change saves when you leave the box or press Enter, and applies to the next brief. **Reset** on the row puts the role's steps back to the defaults. A step's note, its start mark and its optional mark are not shown, and a change keeps them.

A skill that is not installed here shows as "left out of the brief" with the reason: "not installed here" for a plugin skill, "repo skill, not found in this checkout" for a skill with no plugin. The step stays in the list, and the brief leaves it out until the skill is installed. A skill must be named once in a role's steps, and at most one step starts the session.
