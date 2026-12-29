# What is normal for the server

The room learns what normal load looks like on the machine it runs on. It keeps this for four values, each as a share so it means the same on any machine: **memory use** (program memory, not the file cache) as a share of the memory limit, **CPU use** as a share of the CPUs the room may use, and **memory pressure** and **CPU pressure**, the share of time work waited.

For each value the baseline is the **median** (the usual level) and the **top tenth** (the level that only the busiest tenth of samples pass). Normal is the usual level; a value over its top tenth is high for this machine.

## How long it takes to learn

The baseline counts only samples taken while at least one desk was working, so a quiet room teaches nothing. It needs **3 days**, counted from the first to the last of those samples. Until then it says **still learning**, with the days so far, and gives no numbers.

## The machine key

Each sample carries a machine key: the host name, the CPU count, the memory limit in MB, and whether the room runs in a container. When any of these changes, the room starts a new baseline for the new key, says so once in #office, and keeps the old baseline apart, as it stood when the machine changed. A machine that goes back to an old key picks up its samples again.

The baseline is kept in `load-baseline.json` in the state folder (the machine key's id in each room sample is in `metrics.json`). It starts from the samples taken after this change, so a room that was already running learns for 3 days from then. The Metrics page does not show it yet, and nothing acts on it yet.
