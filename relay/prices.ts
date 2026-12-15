// The price table (shared/prices.js) as a module for the relay: import * as prices from './prices.ts'.
// shared/ files are plain scripts that set a global, so this file loads that one and hands its names on.
import '../shared/prices.js';

export const { VERSION, CHECKED, LONG_FROM, KINDS, PRICES, TABLE, priceOf, guessOf, kindsOf, addUsage, priceModels, costOf } = globalThis.Prices;
