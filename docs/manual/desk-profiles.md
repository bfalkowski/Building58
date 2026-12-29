# Desk profiles

A desk profile is a named way to start a Dev. The setting **Desk profiles** (`deskProfiles`) holds up to 8 profiles split by `|`. Each is written:

`name = kinds = lines = skills = model`

- **name**: up to 24 letters, digits and hyphens, used once. `general` is kept for the desk a ticket gets when no profile fits.
- **kinds**: ticket kinds split by commas or spaces, up to 8. A ticket starts at the first profile that lists its kind. A profile with no kinds is the default desk, at most one.
- **lines**: up to 300 characters on one line, no `|`. They go into the Dev's brief after `Your desk is <name>.`
- **skills** (optional): up to 4 skill names split by commas or spaces, such as `mattpocock-skills:implement`. The brief tells the Dev to use them too. A skill that cannot be called is given with the path of its file to read.
- **model** (optional): an alias (`opus`, `sonnet`, `haiku`, `fable`, `mythos`) or a model id from the room's price list. The Dev's session starts or resumes with `--model` set to it. With no model, the Dev uses the setting **Dev: model**.

A profile with five or more parts reads its last two as skills and model, so its lines hold no `=`. Leave a field empty to skip it: `art = art = Keep to the art. = = haiku`.

A skill the room does not have, or a model it does not know, is refused when you save the setting, and nothing is saved. The check names the desk and the skill or model.

## Changing a started task's desk

The Tasks panel shows a Desk menu on each task that is not done, with `general` and every profile. It calls `POST /channels/{channel}/tasks/{id}/desk` with `{ "desk": "docs" }`. Only the person can: a session's token gets 403. The new desk applies the next time the Dev is told or restarted: its lines and skills are in the next brief, and its model when the session next starts or resumes. A Dev in the middle of a turn is not changed.

Each time a brief is built, the task reads its desk again by name from the setting, so an edit to a profile in Settings applies at the same moments.

## What a desk cannot do

A desk is a name, lines, skills and a model. It holds no permission, and nothing in `relay/desk-profiles.ts` reads who starts, moves or merges. The WIP limit and every refusal of a start stay as they are (`relay/test/desk-profiles.test.ts`).
