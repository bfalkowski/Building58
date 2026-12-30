// The score of each plan module for the Metrics card "Mutation score" on the Health floor (ticket 1503). The numbers
// are not measured here: relay/mutation.ts measures them and keeps them in mutation-baseline.json, and this file
// only reads that file and works out the share. A missing or unreadable file gives no rows, so the card says so.
//   view(file)  { modules: [{ module, made, caught, percent }] } sorted with the lowest score first, then by name
import fs from 'fs';
import path from 'path';
import { percent } from './mutation.ts';

export const BASELINE = path.join(import.meta.dirname, '..', 'mutation-baseline.json');

export function view(file: string = process.env.RELAY_MUTATION_BASELINE || BASELINE) {
  let found: Record<string, { made: number; caught: number }> = {};
  try { found = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return { modules: [] }; }
  const modules = Object.entries(found)
    .filter(([, s]) => s && Number.isFinite(s.made) && Number.isFinite(s.caught))
    .map(([module, s]) => ({ module, made: s.made, caught: s.caught, percent: percent(s) }));
  modules.sort((a, b) => a.percent - b.percent || a.module.localeCompare(b.module));
  return { modules };
}
