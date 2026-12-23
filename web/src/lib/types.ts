// The robot's messages (firmware/src/app/WebInterface.cpp).

export interface Info {
  type: "info"; name: string; hostname: string; suffix: string; apPassword: string;
  fw: string; build: string; psram: boolean;
}

export interface DriverLive { link: string; flags: number; iq: number; id: number }

export interface Capture { state: "idle" | "armed" | "recording" | "done"; n: number; max: number; hz: number }

export interface Timing {
  cyc: number; cycMax: number; lat: number; latMax: number; gapMax: number; longGaps: number; cycles: number;
  intTimeouts: number; overruns: number; late: number; spiErrors: number; dtGlitches: number;
  sendFail: number; dropped: number;
  // Firmware 0.12.0 on: mean and max per part of the cycle since timingReset, us.
  parts?: { n: number; wake: [number, number]; spi: [number, number]; est: [number, number];
    can: [number, number]; misc: [number, number]; ctl: [number, number] };
}

export interface Telemetry {
  type: "telemetry"; t: number; state: string; paused: boolean;
  tilt: number; rate: number; sp: number; dev: number; wheel: number; wl: number; wr: number;
  yaw: number; lqr: number; cl: number; cr: number; ml: number; mr: number; perr: number; vref: number;
  hdg: number; yref: number; ycur: number;
  /** How far it has gone, m, by its wheels (0.17.1 on; a test's way back) */
  dist: number;
  /** side lean, deg, right side down */
  pitch: number;
  gx: number; gy: number; gz: number; ax: number; ay: number; az: number;
  /** Control loop rate: INT1 wake-ups per second, measured between messages */
  hz: number;
  batt: number; battL: number; battR: number; battKnown: boolean; battPct: number;
  battType: number; battCells: number; battFlags: number;
  /** The robot's battery guard (spec §7.7) */
  battLevel?: "none" | "ok" | "low" | "empty" | "critical";
  /** Safety gate reason bits now, and those of the last trip (SafetyGate.h) */
  gate?: number; trip?: number;
  drv: DriverLive[]; cap: Capture; tm: Timing;
}

export interface Notice { type: "notice"; text: string; ok: boolean }

/** One setting, from the "schema" message (firmware/src/control/BalanceParams.h). */
export interface Param {
  key: string; label: string; group: string; min: number; max: number; step: number; default: number;
  hardMin: number; hardMax: number; help: string;
}

export interface SettingsMsg {
  type: "settings"; values: Record<string, number>; limits: Record<string, [number, number]>; dirty: boolean;
  /** Tune profiles (firmware 0.9.15 on): the one in use, and all by name. */
  profile?: string; profiles?: ProfileInfo[];
  /** Firmware 0.14.0 on. */
  curve?: SpeedCurve;
}

/** The speed curve (firmware/src/control/SpeedCurve.h): t in seconds, the rest as a Curve (curve.ts) without a deadzone. */
export interface SpeedCurve { on: boolean; t: number; ex: number; adv: boolean; pts: [number, number][] }

/** A tune profile as the "settings" message lists it. def: a default profile (Normal, Safe as they come). */
export interface ProfileInfo { name: string; def: boolean }
/** Every profile's values ("profileValues", sent when the page asks: Export). */
export interface ProfileValues extends ProfileInfo { values: Record<string, number>; curve?: SpeedCurve }

export interface GyroMsg { type: "gyro"; busy: boolean; off: number[]; noise: number; saved: number[] | null }

/** What a motor driver board reports about itself ("drivers" message). Null: not known. */
export interface Driver {
  node: number; link: string; fw: string; proto: number; name: string; sn: string;
  flags: number; errs: number; err: number;
  rev: number | null; cfg: number | null; v: number | null; a: number | null; iq: number | null; w: number | null;
  cells: number | null; batt: number | null; pp: number | null; r: number | null; l: number | null;
  kv: number | null; lim: number | null; p: number | null; i: number | null; tf: number | null;
  cog: number | null; hz: number | null;
  caps: number; board: number; kb: number; bl: number; inbl: boolean;
  /** state, progress, flags, peak (4 mA), friction, coverage %, agreement %, error (0.1 mrad) */
  cog_: number[];
  /** step, progress or failure reason */
  mid: number[];
  /** count, op, status: the last command's answer */
  op: number[];
}

export interface DriverUpdate { node: number; busy: boolean; ok: boolean; pct: number; text: string }

export interface DriversMsg { type: "drivers"; drv: Driver[]; heard: number; upd: DriverUpdate }

/** Wi-Fi: its own network, the one it joins, the last scan (firmware/src/app/Wireless.h). */
export interface WifiNet { ssid: string; rssi: number; ch: number; secure: boolean }
export interface WifiMsg {
  type: "wifi";
  ap: { on: boolean; name: string; ip: string; clients: number };
  keepAp: boolean;
  sta: { state: "off" | "joining" | "connecting" | "joined"; ssid: string; ip: string; rssi: number };
  host: string; fail: string;
  scan: { busy: boolean; nets: WifiNet[] };
}
