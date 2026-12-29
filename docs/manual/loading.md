# Loading, and a first read that fails

Every panel on the room page, and the Metrics page, shows a small spinner and the word "Loading" until it has its first data. When the first data arrives, the spinner goes and the data takes its place. The piece is `shared/loading.js` with the `.loading` class in `office/tokens.css` (tickets 1390 and 1497). A panel never stays blank without a word.

- **Board, Tasks, Chat, Needs you, the Workers row, Games:** Loading shows from the moment the page starts until the panel's first answer from the relay. The Board is ticket 1390.
- **Activity:** Loading shows until the feed has its first line. The room's own first line, "The room is open", comes as soon as the room has started.
- **Metrics:** Loading shows above the charts until the first read of the numbers ends. It shows again when you pick another range.

If the first read fails, the panel says so in red, in plain words, with what to do. For example: "Tasks could not be read: the relay did not answer. Start the relay with bun run office if it is stopped. This panel tries again every 2 seconds." The panel keeps reading, and the first good answer clears the words. A later failure keeps what is on screen. Metrics puts its words in the line under its title and does not read again until you pick a range. Games stays hidden when the relay has Games off, once the relay has said so.

The test is `relay/test/browser/loading-panels.test.ts`: it holds each panel's first answer, then lets it go or fails it.
