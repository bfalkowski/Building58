# The tile "Dev brief size"

Metrics page, Skills group. It shows how big the brief typed into a Dev session was, in the last range.

The relay writes a `briefed` entry in the task's history when it delivers a Dev brief (`deliver` in `relay/tasks.ts`). The entry holds `bytes`: the size of the brief's rules plus its text, in bytes, with the lessons and skills in it. `briefsOf` in `relay/metrics-plan.ts` reads those entries made in the range and answers `briefs`: how many, the median size, and the largest with its ticket.

The big number is the median. The line under it gives the count, the largest size and its ticket. A brief that was not delivered has no entry and is not counted. With no brief in the range the tile says "none yet".

A median that keeps rising means rules, lessons or skills pile into the brief. Trim the lessons or the extra skills in Settings, or file a ticket for the largest brief.
