// The robot's messages (firmware/src/app/WebInterface.cpp).

export interface Info {
  type: "info"; name: string; hostname: string; suffix: string; apPassword: string;
  fw: string; build: string; psram: boolean;
}

export interface DriverLive { link: string; flags: number; tries: number; iq: number; id: number }

export interface Capture { state: "idle" | "armed" | "recording" | "done"; n: number; max: number; hz: number }

export interface Timing {
  cyc: number; cycMax: number; lat: number; latMax: number; gapMax: number; longGaps: number; cycles: number;
  intTimeouts: number; overruns: number; late: number; spiErrors: number; dtGlitches: number;
  sendFail: number; dropped: number;
}

export interface Telemetry {
  type: "telemetry"; t: number; state: string; paused: boolean;
  tilt: number; rate: number; sp: number; dev: number; phi: number; wheel: number; wl: number; wr: number;
  yaw: number; lqr: number; cl: number; cr: number; ml: number; mr: number; perr: number; vref: number;
  hdg: number; herr: number; yref: number; ycur: number; pitch: number;
  gx: number; gy: number; gz: number; ax: number; ay: number; az: number; hz: number; jx: number; jy: number;
  src: string; batt: number; battL: number; battR: number; battKnown: boolean; battPct: number;
  battMins: number; battLow: boolean; battType: number; battCells: number; battFlags: number;
  drv: DriverLive[]; cap: Capture; tm: Timing;
}

export interface Notice { type: "notice"; text: string; ok: boolean }
