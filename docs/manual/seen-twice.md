# Seen twice

When the room sees a mistake a second time, the lesson for it (`relay/lessons.ts`) has two sightings. If it has no check ticket and is not marked cannot check, and Use lessons is on, Needs you shows one item, kind `seen-twice`:

> Seen twice: <lesson>

The item shows the two newest sightings (the ticket or PR, and the quote) and a drafted ticket for a relay check. The draft says what the relay would refuse, flag or test, where (the file or route that would hold the check), and the test that fails before the check and passes after it. You can edit the title and the body, and pick the priority (high unless you change it) and the kind (feature or jam).

There is one item for each lesson, whether it has two sightings or ten. An item nobody answers stays, and the lesson keeps counting sightings in it.

## The three answers

- **File the check** files the draft in Triage and sets that ticket as the lesson's check. The lesson leaves the briefs when the ticket is done (`relay/lessons.ts`).
- **The relay cannot check this** marks the lesson cannot check. It is not proposed again.
- **Drop** retires the lesson.

A lesson with a check ticket, or marked cannot check, or retired, makes no item. The text of the draft goes through the relay's cleaning: a quote loses backticks and `$(`, so it cannot run as a command, and the relay refuses a ticket whose text looks like a key (400 `holds_a_secret`). The route is `POST /needs-you/seen-twice` (`relay/seen-twice.ts`), and only the person may call it.
