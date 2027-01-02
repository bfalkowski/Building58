// What the executive floor (relay/goal.ts) keeps, in RELAY_GOAL_FILE (goal-loop.json in the state folder): for each channel
// and goal id, the first time the goal was seen (since), the rounds (the time of each ask to the PM and the number at that
// time), and the settled state with its time and a fingerprint of the goal as the person wrote it (measure, target, text,
// revision), so a change of the goal starts it again; and items, the lines for Needs you as of the last look (a goal met or
// stalled, and a goal refused with its reason). The file is opened on first use, so a room with the switch off neither
// reads nor writes it. readGoals() reads the goals file (RELAY_GOALS_FILE, in the state folder), the file the person writes:
// { none: true } when there is none, { error } when it is not a list of records, else { list }. It never moves or rewrites
// it (files.load would set an unreadable file aside). This file loads only the state folder and the file store, so a
// test of the loop (relay/goal-run.ts) does not load the tickets or Needs you.
import fs from 'fs';
import * as state from './state.ts';
import * as files from './store.ts';
import { claim } from './lockfile.ts';

const FILE = state.file('goal-loop.json', 'RELAY_GOAL_FILE');
const GOALS = state.file('goals.json', 'RELAY_GOALS_FILE');
let store = null, ownsFile = false;

function open() {
  if (store) return store;
  ownsFile = claim(FILE);
  const empty = () => ({ goals: {}, items: {} });
  store = ownsFile ? files.load(FILE, empty(), (v) => files.isRecord(v) && files.isRecordOfRecords(v.goals) && (v.items === undefined || files.isRecordOfLists(v.items))) : empty();
  store.items = store.items || {};
  return store;
}
const channelOf = (channel) => { const s = open(); return s.goals[channel] || (s.goals[channel] = {}); };
const goalState = (channel, id) => { const c = channelOf(channel); return c[id] || (c[id] = { since: null, rounds: [], settled: null }); };
const itemsOf = (channel) => open().items[channel] || [];
const setItems = (channel, items) => { const s = open(); if (JSON.stringify(s.items[channel] || []) === JSON.stringify(items)) return false; s.items[channel] = items; return true; };
function save() {
  open();
  if (!ownsFile) return;
  try { files.save(FILE, store); } catch (e) { console.error('Could not save the goals to ' + FILE + ': ' + e.message); }
}

function readGoals() {
  let text;
  try { text = fs.readFileSync(GOALS, 'utf8'); } catch (e) { return e.code === 'ENOENT' ? { none: true } : { error: 'the goals file cannot be read: ' + e.message }; }
  let value;
  try { value = JSON.parse(text); } catch (e) { return { error: 'the goals file is not JSON: ' + e.message }; }
  const list = Array.isArray(value) ? value : value && Array.isArray(value.goals) ? value.goals : null;
  return list ? { list } : { error: 'the goals file is not a list of goals.' };
}

export { goalState, itemsOf, setItems, save, readGoals, FILE, GOALS };
