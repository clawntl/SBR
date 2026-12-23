// The way back to where a test's run began (tests.svelte.ts, step "return"):
// where the robot is by its wheels and gyro, and the joystick that takes it
// back there, facing as it did. Slipping can't be seen, so a few cm remain.
//
// It lines up with its first line while it rolls: standing, the carpet's
// friction holds it up to 8 degrees off.
import type { Telemetry } from "./types";

const RAD = Math.PI / 180;
const wrap = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;
const lim = (v: number, m: number) => Math.max(-m, Math.min(m, v));

const NEAR = 0.02, SIDE = 0.04;     // m: along the line, and beside it
const AHEAD = 0.25, AHEAD_S = 1.2;  // m, s: it aims for the line this far on
const STRAIGHT = 0.12;              // m: at the end it only straightens up
const RUN_UP = 0.45;                // m: forward again, if it came back beside its start
const STEER = 2;                    // deg/s per degree
const SQUARE = 3, SPIN = 35;        // degrees
const DELAY_S = 0.25;               // from asking to seeing it in the telemetry
const SETTLE_S = 0.6;               // it still rolls on a little after the stick is let go
const TRIES = 6;

export class WayBack {
  /** From the start: x the way it faced, y to its left, m. h: degrees turned left since. */
  x = 0; y = 0; h = 0;
  private last: { dist: number; hdg: number } | null = null;
  private phase: "settle" | "drive" | "spin" | "done" = "settle";
  private goal = 0;            // m along the line
  private way = -1;
  private wait = 0;
  private tries = 0;
  private asked: { dt: number; v: number; turn: number }[] = [];

  /** Every telemetry message while it balances. */
  seen(t: Pick<Telemetry, "dist" | "hdg">): void {
    if (this.last) {
      const ds = t.dist - this.last.dist, dh = wrap(t.hdg - this.last.hdg), mid = (this.h + dh / 2) * RAD;
      this.x += ds * Math.cos(mid);
      this.y += ds * Math.sin(mid);
      this.h = wrap(this.h + dh);
    }
    this.last = { dist: t.dist, hdg: t.hdg };
  }

  get where(): string {
    return `${Math.round(Math.hypot(this.x, this.y) * 100)} cm and ${Math.round(Math.abs(this.h))}° from where it began, by its wheels`;
  }

  begin(): void { this.phase = "settle"; this.wait = 0; this.tries = 0; this.goal = 0; this.asked = []; }

  /** Speed (m/s, forward) and turn rate (deg/s, left) to ask for now, dt s after the last call; null once it is back. */
  next(top: number, dt: number): { v: number; turn: number } | null {
    const go = this.plan(top, dt);
    // What was asked in the last DELAY_S is on its way, but not in the telemetry yet.
    this.asked.push({ dt: 0.1, v: go?.v ?? 0, turn: go?.turn ?? 0 });
    while (this.asked.reduce((s, a) => s + a.dt, 0) > DELAY_S + 0.05) this.asked.shift();
    return go;
  }

  private plan(top: number, dt: number): { v: number; turn: number } | null {
    const stop = { v: 0, turn: 0 };
    const settle = () => { this.phase = "settle"; this.wait = SETTLE_S; return stop; };
    const coming = (k: "v" | "turn") => this.asked.reduce((s, a) => s + a[k] * a.dt, 0);
    if (this.phase === "settle") {
      if ((this.wait -= dt) > 0) return stop;
      const there = Math.abs(this.x) < SIDE && Math.abs(this.y) < SIDE;
      if ((this.tries++ >= TRIES && !this.goal) || (there && Math.abs(this.h) < SQUARE)) this.phase = "done";
      else if (there || Math.abs(this.h) > SPIN) this.phase = "spin";
      else {
        // Beside its start with too little way left to get onto the line: forward first.
        this.goal = Math.abs(this.y) > SIDE && Math.abs(this.x) < RUN_UP / 2 ? RUN_UP : 0;
        this.way = this.goal > this.x ? 1 : -1;
        this.phase = "drive";
      }
    }
    if (this.phase === "spin") {
      // On the spot friction holds it back at first, so never slower than 15 deg/s.
      const h = this.h;
      return Math.abs(h) < SQUARE - 1 ? settle() : { v: 0, turn: -Math.sign(h) * Math.max(15, Math.min(90, 2 * Math.abs(h))) };
    }
    if (this.phase === "drive") {
      const way = this.way, x = this.x + coming("v") * Math.cos(this.h * RAD), left = way * (this.goal - x);
      if (left < NEAR) return settle();
      const h = this.h + coming("turn"), v = Math.max(0.05, Math.min(top, 1.8 * left));
      const want = left < STRAIGHT ? 0 : lim(-way * Math.atan2(this.y, Math.max(AHEAD, AHEAD_S * v)) / RAD, 25);
      return { v: way * v, turn: lim(STEER * (want - h), 45) };
    }
    return null;
  }
}
