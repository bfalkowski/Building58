// The page's own globals, for the type check (tsconfig.json). The room page loads its scripts with
// script tags and no build step, so they share one global scope and talk through window. Each name here
// is one that a script in office/ or shared/ puts on window for the others. THREE comes from
// @types/three at r128, the version the page loads from the CDN. The xterm names come from the xterm
// packages, at the versions the page loads. The rest start as any: typing one is later work, one name
// at a time, and each one typed lowers the error baseline (tsc-baseline.json).

interface Window {
  Terminal: typeof import('@xterm/xterm').Terminal;
  FitAddon: typeof import('@xterm/addon-fit');
  BoardModel: any;
  MANAGER_LINES: any;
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
  createOfficeRoom: any;
  metricsLook: any;
  officeFold: any;
  officeTicketHistory: any;
  officeView3d: any;
  pageTheme: any;
  run: any;
  settingsTabs: any;
  trailer: any;
}
