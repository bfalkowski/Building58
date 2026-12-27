// Who works in the room. Edit this file to rename people or change looks.
// Keep `height` between 0.8 and 1.1: outside that range a seated person's hands miss the keyboard.
//
// The relay picks the desk each Claude Code session sits at (relay/seats.ts): the first free person,
// leaving `lead` for the session that is the Lead, and keeps them until it ends. There are as many
// desks as the room's ROOM_DESKS sets (nine by default), so that many sessions at a time. The 3D room draws only the people here, so with ROOM_DESKS over the number of people the extra sessions get no figure: the page shows a line under the room's name that counts them (OfficeSeats.noDesk in office/seats.js), and the Floor lists them. A desk is a look. The name a session shows comes from `names`:
// the least recently used name of the desk's `kind`, so it fits the look. Keep every name one word,
// so @mentions find it, and apart from the desks' own names. A desk's own name shows only while no
// session of the relay's sits there, and the Lead at the Lead's desk is always called by that desk's
// name, Paul, after Paul in Building 58. The role is still called the Lead. When the relay starts, it
// brings back the saved Lead or starts a new one, unless RELAY_LEAD=0. `skills` is only used by the "work" action, which sends a free
// person to work from outside a session. `startWith` people are always in the room. The rest come
// in for a session and leave when it ends. The relay reads this file when it starts, so restart it
// after you add, remove or rename someone.
//
// `edition` is the way the room looks: 'people', or the name of one of the `editions` below. In an
// edition with `figure: 'robot'` each person at a desk is drawn as a robot, its lights in that
// person's `color`, and the manager stays a person (office/figures.js). `designs` gives each desk's
// robot by the desk's id: 'tin', 'tty', 'visor', 'ilium' or 'pebble'. An edition's `manager` is his
// look in that edition: in the robot edition, a 1950s suit and fedora. In the christmas edition
// (`figure: 'elf'`) each person at a desk is an elf in that person's `color`, the manager is Santa,
// and `decorations: 'christmas'` keeps the Christmas decorations up whatever the date.
// ?edition=<name> in the
// address shows that edition on that page only, and ?edition=people shows people.
(function () {
  const roster = {
    company: 'Building58',
    neon: '#ff5fa2',
    edition: 'people',
    editions: {
      robots: {
        figure: 'robot',
        designs: { lead: 'tty', priya: 'pebble', marcus: 'tin', june: 'visor', theo: 'visor', ines: 'ilium', sam: 'ilium', kai: 'pebble', noor: 'tty' },
        manager: { skin: '#d9b08c', hair: '#9a958d', hairStyle: 'short', shirt: '#5f6163', top: 'suit', lapel: '#56585a', dress: '#ebe5d8', tie: '#5b3a37', pants: '#5f6163', shoes: '#3a2a1e',
          height: 1.05, extra: 'browline', rims: '#3b2a20', hat: '#4a443d', band: '#2a2622', clip: '#b8a26a', square: '#ebe5d8' }
      },
      christmas: {
        figure: 'elf',
        decorations: 'christmas',
        manager: { skin: '#e8b394', hair: '#f6f4ee', hairStyle: 'short', shirt: '#c8102e', top: 'santa', pants: '#b30f26', shoes: '#17120f',
          height: 1.1, extra: 'santabeard', santaHat: '#c8102e' }
      }
    },
    startWith: 3,

    names: {
      woman: ['Anita', 'Katherine', 'Wanda', 'Delores', 'Janice', 'Barbara', 'Martha'],
      man: ['Ed', 'James', 'George', 'Lawson', 'Fred', 'Francis', 'Lou', 'Bud', 'Edmund', 'Rudy', 'Edgar', 'Homer',
        'Luke', 'Khashdrahr', 'Ewing', 'Ned', 'Jonathan', 'Buck', 'Harold', 'Charley']
    },

    manager: {
      title: 'Manager',
      everyMinutes: [6, 15],
      look: { skin: '#d9b08c', hair: '#8d8d8d', hairStyle: 'short', shirt: '#262a33', top: 'suit', lapel: '#1c1f27', dress: '#e8e4dc', tie: '#8c2f39', pants: '#262a33', shoes: '#15120f', height: 1.05 }
    },

    lead: {
      id: 'lead', name: 'Paul', kind: 'man', role: 'Coding agent',
      color: '#e3b26a',
      look: { skin: '#c58c64', hair: '#2b211c', hairStyle: 'short', shirt: '#3a3f47', top: 'hoodie', pants: '#2c3440', shoes: '#e8e4dc', mug: '#e3b26a', height: 1.0, extra: 'headphones' }
    },

    workers: [
      { id: 'priya', name: 'Priya', kind: 'woman', role: 'Debugging', color: '#f08c7e',
        skills: ['diagnose'],
        look: { skin: '#a8714f', hair: '#1a1412', hairStyle: 'bun', shirt: '#b5523b', pants: '#2f3542', shoes: '#1f1f1f', mug: '#f08c7e', height: 0.95, extra: 'glasses' } },
      { id: 'marcus', name: 'Marcus', kind: 'man', role: 'Tests', color: '#8fd19e',
        skills: ['tdd', 'migrate-to-shoehorn'],
        look: { skin: '#6b4430', hair: '#16110e', hairStyle: 'buzz', shirt: '#2f6b4f', pants: '#c9b79a', shoes: '#f2f2f2', mug: '#8fd19e', height: 1.04, extra: 'beard' } },
      { id: 'june', name: 'June', kind: 'woman', role: 'Product', color: '#c79be0',
        skills: ['to-prd', 'write-a-prd', 'grill-me', 'grill-with-docs'],
        look: { skin: '#f1c9a5', hair: '#d9a066', hairStyle: 'long', shirt: '#e9e2d0', pants: '#384b6b', shoes: '#8a5a3c', mug: '#c79be0', height: 0.93 } },
      { id: 'theo', name: 'Theo', kind: 'man', role: 'Issues', color: '#8fb0e3',
        skills: ['to-issues', 'prd-to-issues', 'triage'],
        look: { skin: '#e0b08a', hair: '#7a4a2a', hairStyle: 'curly', shirt: '#4d6fa8', pants: '#3b3b3b', shoes: '#d9d4c7', mug: '#8fb0e3', height: 1.0 } },
      { id: 'ines', name: 'Ines', kind: 'woman', role: 'Architecture', color: '#7fd8d0',
        skills: ['improve-codebase-architecture', 'zoom-out'],
        look: { skin: '#d6a27c', hair: '#2a1d17', hairStyle: 'bob', shirt: '#1f2a33', pants: '#6b5b4b', shoes: '#1f1f1f', mug: '#7fd8d0', height: 0.97, extra: 'glasses' } },
      { id: 'sam', name: 'Sam', kind: 'man', role: 'Tooling', color: '#f0c25e',
        skills: ['setup-pre-commit', 'git-guardrails-claude-code', 'setup-matt-pocock-skills', 'scaffold-exercises'],
        look: { skin: '#f3d2b5', hair: '#b8461f', hairStyle: 'beanie', beanie: '#d9822b', shirt: '#5b5f66', pants: '#2d3a4f', shoes: '#c43d3d', mug: '#f0c25e', height: 1.02, extra: 'beard' } },
      { id: 'kai', name: 'Kai', kind: 'man', role: 'Hot desk', color: '#9fd3ff', floater: true,
        skills: [],
        look: { skin: '#e8b98f', hair: '#111111', hairStyle: 'short', shirt: '#d8d2c4', pants: '#4a4a52', shoes: '#2a2a2a', mug: '#9fd3ff', height: 0.99 } },
      { id: 'noor', name: 'Noor', kind: 'woman', role: 'Hot desk', color: '#ffa8c5', floater: true,
        skills: ['write-a-skill', 'caveman'],
        look: { skin: '#9a6648', hair: '#140f0c', hairStyle: 'long', shirt: '#7a3b5c', pants: '#1f2430', shoes: '#e8e4dc', mug: '#ffa8c5', height: 0.95 } }
    ]
  };
  const name = typeof location === 'undefined' ? '' : String(new URLSearchParams(location.search).get('name') || '').trim().slice(0, 40);
  if (name) roster.company = name;
  window.OFFICE_ROSTER = roster;
})();
