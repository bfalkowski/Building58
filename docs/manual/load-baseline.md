# What is normal for the server

The room learns what normal load looks like on the machine it runs on. It keeps this for four values, each as a share so it means the same on any machine: **memory use** (program memory, not the file cache) as a share of the memory limit, **CPU use** as a share of the CPUs the room may use, and **memory pressure** and **CPU pressure**, the share of time work waited.

For each value the baseline is the **median** (the usual level) and the **top tenth** (the level that only the busiest tenth of samples pass). Normal is the usual level; a value over its top tenth is high for this machine.

## How long it takes to learn

The baseline counts only samples taken while at least one desk was working, so a quiet room teaches nothing. It needs **3 days**, counted from the first to the last of those samples. Until then it says **still learning**, with the days so far, and gives no numbers.

## The machine key

Each sample carries a machine key: the host name, the CPU count, the memory limit in MB, and whether the room runs in a container. When any of these changes, the room starts a new baseline for the new key, says so once in #office, and keeps the old baseline apart, as it stood when the machine changed. A machine that goes back to an old key picks up its samples again.

The baseline is kept in the state folder, with the machine key's id in each room sample. It starts from the samples taken after this change, so a room that was already running learns for 3 days from then. Low-load mode (low-load.md) acts on it.

## On the Metrics page

The **Room memory** card shows, under its chart:

- **Real memory use**: program memory against the memory limit, without the file cache, with its share of the limit.
- A table of the four values, each with its latest reading (**Now**), its **Normal** (the median) and its **High** (the top tenth): memory use and CPU use as shares of their limits, and memory pressure and CPU pressure as the share of time work waited.
- Until the baseline has 3 days, the table says **still learning** in place of Normal and High, and a line gives the days so far, for example 1.5 of 3 days. Once learned, the line says how many samples and days the numbers come from.

The same baseline is in the answer of `GET /metrics` as `load.baseline`.
