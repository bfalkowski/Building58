// The page's own globals, for the type check (tsconfig.json). The room page loads its scripts with
// script tags and no build step, so they share one global scope and talk through window. Each name here
// is one that a script in office/ or shared/ puts on window for the others. THREE comes from
// @types/three at r128, the version the page loads from the CDN. The xterm names come from the xterm
// packages, at the versions the page loads. The rest start as any: typing one is later work, one name
// at a time, and each one typed lowers the error baseline (tsc-baseline.json). getElementById and byId
// (shared/by-id.js) with an id from the pages (shared/page-ids.d.ts) give that element's own type, such as
// HTMLInputElement. PageEvents names the page's own events, each a CustomEvent with its detail.
// The page's selectors find HTML elements, so querySelector, querySelectorAll and closest give HTMLElement
// for a selector that is not a tag name. The one selector that also finds svg elements only sets their style.

interface Window {
  pollEvery: (fn: () => unknown, ms: number) => ReturnType<typeof setInterval>;
  Terminal: typeof import('@xterm/xterm').Terminal;
  FitAddon: typeof import('@xterm/addon-fit');
  BoardModel: any;
  Loading: any;
  byId: { <K extends keyof PageIds>(id: K): PageIds[K]; (id: string): HTMLElement };
  MANAGER_LINES: any;
  ClaudeUsage: any;
  MetricsDials: any;
  MetricsInfo: any;
  NavPad: any;
  OFFICE_DEMO: any;
  OFFICE_DESKS: any;
  OFFICE_ROSTER: any;
  OFFICE_SONGS: any;
  OfficeBubbles: any;
  OfficeFigures: any;
  OfficeFront: any;
  OfficeHolidays: any;
  OfficeLinks: any;
  OfficeLook: any;
  OfficePoses: any;
  OfficeReviews: any;
  OfficeSeats: any;
  OfficeWaits: any;
  createOfficeRoom: any;
  metricsLook: any;
  officeFold: any;
  officeTicketHistory: any;
  officeHeadToHead: any;
  officeView3d: any;
  pageTheme: any;
  RelayStream: any;
  relayKey: { forget(): boolean };
  roomPause?: { paused: boolean; why: string | null; text: string };
  run: any;
  settingsTabs: any;
  trailer: any;
  webkitAudioContext?: typeof AudioContext;
}

interface Document {
  getElementById<K extends keyof PageIds>(elementId: K): PageIds[K];
}

interface PageEvents {
  'metricslook': CustomEvent;
  'navpad:shown': CustomEvent;
  'office:bring-back-lead': CustomEvent;
  'office:desks': CustomEvent;
  'office:floor': CustomEvent;
  'office:needs': CustomEvent;
  'office:pause-choice': CustomEvent;
  'office:pick': CustomEvent;
  'office:selected': CustomEvent;
  'office:session': CustomEvent;
  'office:stop-desk': CustomEvent;
  'office:stream': CustomEvent;
  'office:ticket': CustomEvent;
  'office:tickets': CustomEvent;
  'office:view3d': CustomEvent;
  'room:pause': CustomEvent;
}
interface WindowEventMap extends PageEvents {}
interface DocumentEventMap extends PageEvents {}
interface HTMLElementEventMap extends PageEvents {}

interface ParentNode {
  querySelector<K extends keyof HTMLElementTagNameMap>(selectors: K): HTMLElementTagNameMap[K] | null;
  querySelector(selectors: string): HTMLElement | null;
  querySelectorAll<K extends keyof HTMLElementTagNameMap>(selectors: K): NodeListOf<HTMLElementTagNameMap[K]>;
  querySelectorAll(selectors: string): NodeListOf<HTMLElement>;
}
interface Element {
  closest<K extends keyof HTMLElementTagNameMap>(selectors: K): HTMLElementTagNameMap[K] | null;
  closest(selectors: string): HTMLElement | null;
}
