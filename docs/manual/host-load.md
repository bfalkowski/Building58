# Starting on a busy server

Before Autopilot starts a ticket, it reads the server:

- **Free memory** (`MemAvailable`). Under **Least free memory to start a ticket** (Settings, Autopilot; 1024 MB by default), nothing starts and the idle line says memory.
- **Load**, the 5 minute average. Over **Most server load for each core to start a ticket** times the number of cores (2 by default, so a load of 16 on 8 cores starts, and 20 does not), nothing starts and the idle line says load.

Each check is on its own, memory first. Autopilot starts again on the first look where both pass. If a refusal lasts 15 minutes, Needs you shows one item for it, which goes when a look passes. 0 turns a check off. A reading the relay cannot take never refuses. A Dev you start by hand is not checked.

The check comes before every start Autopilot makes, the ticket that fixes a red main included, so a strained server holds that one too.
