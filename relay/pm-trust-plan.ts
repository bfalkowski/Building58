// What a saved PM trust setting reads as, decided from data (relay/config.ts calls it). Plain functions with no side
// effects, so the tests give each decision a saved file and a rung with no relay.
//
//   sortHoursDefault(trust) -> 6 at rung 3 (Order) or above, else 0: the PM sorts the Board only once it may set the order.
//     A sort interval the person saved wins over it, 0 included (relay/config.ts keeps that).
//   migratePmOrder(saved) -> the saved settings without the old pmOrder switch. A room that had it on and no pmTrust
//     of its own reads as rung 3; a saved pmTrust, or the switch off, leaves the rung to its default.
const sortHoursDefault = (trust) => (trust >= 3 ? 6 : 0);

function migratePmOrder(saved) {
  if (!Object.prototype.hasOwnProperty.call(saved, 'pmOrder')) return saved;
  const out = { ...saved };
  if (saved.pmOrder === true && !Object.prototype.hasOwnProperty.call(saved, 'pmTrust')) out.pmTrust = 3;
  delete out.pmOrder;
  return out;
}

export { sortHoursDefault, migratePmOrder };
