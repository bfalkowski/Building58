# Editions and decorations

The room page has three editions, ways the room looks. Pick one with `?edition=<name>` in the address (that page only), or set `edition` in `office/roster.js` for every page. An unknown name shows people.

| Edition | Each person at a desk | The manager |
| --- | --- | --- |
| `people` (the default) | The person in the roster. | A person in a suit. |
| `robots` | A robot, its lights in that person's color. | A person in a 1950s suit and fedora. |
| `christmas` | An elf: pointed hat with a bell or a pompom, pointed ears, a tunic and hat in that person's color, striped stockings and curled shoes. | Santa: red suit with white trim, black belt with a gold buckle, white beard, red hat, black boots, a bit taller and rounder. |

An elf keeps its person's color, so people stay told apart, and keeps its name tag. Walking, sitting, typing and every other animation work for elves and Santa as for people. An edition's `figure`, `designs` and `manager` are set in `office/roster.js`; the drawing is in `office/figures.js` and `office/office.js`.

## Decorations

The room decorates for a holiday from 14 days before it (New Year's from 26 December to 1 January). The **Decorations** button in the room's toolbar turns them off, and this browser keeps the choice. The **Holiday** list previews any holiday on any day.

- In the `christmas` edition the Christmas decorations are up all the time, whatever the date. **Decorations** off still turns them off, and a **Holiday** preview still shows that holiday.
- In the other editions the Christmas decorations show from 11 to 25 December, as before.
- The Christmas decorations are two trees, each with its own lights and a star, presents, and strings of twinkling lights along the back and left walls, around the windows, the board and the lift doorway, and along the two desk rows. No tree or light covers a desk, a name tag or the board.
