# The Ready line on Merged per day

The Metrics card "Merged per day" draws a line under its bars: how many tickets were in Ready each day. Ready holds the tickets that are approved and wait for a Dev, so the line next to the merges shows when approved work grows faster than the room finishes it.

- The relay keeps one sample a day for each channel: the count of tickets in Ready the first time it looked on that UTC day. Later looks the same day change nothing.
- A day with no sample, because the relay did not run or the sample is older than 90 days, has no point on the line and an empty cell in the table.
- The samples start the day this card shipped: earlier days have none.
- A line that climbs while the bars stay flat is the sign to look at Tickets at once and Merges a day in Settings. Needs you also raises an item when Ready is too full (ticket 1154).
- The CSV has the rows as `ready_tickets`.
