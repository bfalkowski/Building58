type Rates = { input: number; output: number; cacheRead: number; cacheWrite5m: number; cacheWrite1h: number };
type Price = Rates & { model: string; family: string; over?: Rates };
type Table = { version: number; checked: string; long: number; prices: Price[] };
type Kinds = { input: number; cacheWrite5m: number; cacheWrite1h: number; cacheRead: number; output: number };
type ByModel = Record<string, { std: Kinds; long: Kinds }>;
declare var Prices: {
  VERSION: number;
  CHECKED: string;
  LONG_FROM: number;
  KINDS: string[];
  PRICES: Price[];
  TABLE: Table;
  priceOf(model: any, table?: Table): Price | null;
  guessOf(model: any, table?: Table): Price | null;
  kindsOf(u: any): Kinds;
  addUsage(byModel: ByModel, model: string, u: any, table?: Table): ByModel;
  priceModels(models: any, table?: Table): { usd: number; guess: boolean; unpriced: boolean };
  costOf(model: any, u: any, table?: Table): number | null;
};
