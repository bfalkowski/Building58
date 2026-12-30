# Lessons in a brief

While Use lessons is on, a Dev's brief and each reviewer's prompt carry a lessons block (`relay/lessons.ts`), kept to Lessons in a brief at most.

- **House rules** are the six rules the room stores once, with source `session` because the relay wrote them, not a person. They come after the person's own rules and in the order they were seeded, 1 to 6, so a tight budget drops the last one first, never the first.
- **A Dev's lesson ids** are kept on its task (`task.lessonBriefs`) when its brief is delivered, not when the brief is made. A brief that is never delivered records none.
- **A follow-up review's prompt** ends with the lessons block, after the history of earlier rounds. The history gets what the rest leaves, and the whole prompt stays within the terminal's 16000 characters.
