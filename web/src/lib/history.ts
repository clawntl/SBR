// Chart history, from telemetry (10 a second). Every frame is kept for a
// minute; beyond that, 1 s buckets (min, max and mean of each value) for an
// hour, so long spans stay cheap to keep and draw. It covers the time this
// page has been open. A value that is missing (no battery reading) is NaN and
// leaves a gap.
import type { Telemetry } from "./types";
import { on } from "./robot.svelte";

export const KEYS = ["dev", "rate", "wheel", "lqr", "cl", "cr", "ml", "mr", "batt", "battL", "battR",
  "yaw", "yref", "hdg", "herr", "perr", "vref", "ycur", "pitch", "gx", "gy", "gz", "ax", "ay", "az"] as const;
export type Key = (typeof KEYS)[number];
type Values = Record<Key, number>;

export interface Point { t: number; v: Values; min: Values; max: Values; run: boolean; rec: boolean }

export const RAW_MS = 60_000;
const BUCKET_MS = 1000, BUCKETS_MS = 3_600_000;

interface Bucket { t: number; min: Values; max: Values; sum: Values; cnt: Values; n: number; runN: number; recN: number }
let raw: { t: number; v: Values; run: boolean; rec: boolean }[] = [];
let head = 0;
let buckets: Bucket[] = [];
let cur: Bucket | null = null;
let bucketCount = 0;  // goes up when a bucket closes
const listeners = new Set<() => void>();

const fill = (x: number) => Object.fromEntries(KEYS.map((k) => [k, x])) as Values;
const newBucket = (t: number): Bucket => ({ t, min: fill(Infinity), max: fill(-Infinity), sum: fill(0), cnt: fill(0), n: 0, runN: 0, recN: 0 });

function push(t: Telemetry): void {
  if (raw.length && t.t < raw[raw.length - 1].t) { raw = []; buckets = []; cur = null; head = 0; }  // the robot restarted
  const run = t.state === "balancing";
  const rec = t.cap?.state === "recording";
  const v = {} as Values;
  for (const k of KEYS) { const x = (t as unknown as Record<string, number>)[k]; v[k] = Number.isFinite(x) ? x : NaN; }
  if (!t.battKnown) v.batt = NaN;
  if (!(t.battL > 0)) v.battL = NaN;
  if (!(t.battR > 0)) v.battR = NaN;
  raw.push({ t: t.t, v, run, rec });
  while (head < raw.length && raw[head].t < t.t - RAW_MS) head++;
  if (head > 500) { raw = raw.slice(head); head = 0; }

  const bt = Math.floor(t.t / BUCKET_MS) * BUCKET_MS;
  if (!cur || cur.t !== bt) {
    if (cur) {
      buckets.push(cur);
      bucketCount++;
      if (buckets.length > BUCKETS_MS / BUCKET_MS + 60) buckets = buckets.slice(-BUCKETS_MS / BUCKET_MS);
    }
    cur = newBucket(bt);
  }
  for (const k of KEYS) {
    const x = v[k];
    if (!Number.isFinite(x)) continue;
    if (x < cur.min[k]) cur.min[k] = x;
    if (x > cur.max[k]) cur.max[k] = x;
    cur.sum[k] += x;
    cur.cnt[k]++;
  }
  cur.n++;
  if (run) cur.runN++;
  if (rec) cur.recN++;
  listeners.forEach((fn) => fn());
}

/** Points covering spanMs up to endT; bucketed beyond a minute. */
export function range(spanMs: number, endT: number): { points: Point[]; bucketed: boolean } {
  const from = endT - spanMs, out: Point[] = [];
  if (spanMs <= RAW_MS) {
    for (let i = head; i < raw.length; i++) {
      const p = raw[i];
      if (p.t >= from && p.t <= endT) out.push({ t: p.t, v: p.v, min: p.v, max: p.v, run: p.run, rec: p.rec });
    }
    return { points: out, bucketed: false };
  }
  for (const b of cur ? [...buckets, cur] : buckets) {
    if (b.t < from || b.t > endT) continue;
    const mean = {} as Values, min = {} as Values, max = {} as Values;
    for (const k of KEYS) {
      const c = b.cnt[k];
      mean[k] = c ? b.sum[k] / c : NaN;
      min[k] = c ? b.min[k] : NaN;
      max[k] = c ? b.max[k] : NaN;
    }
    out.push({ t: b.t + BUCKET_MS / 2, v: mean, min, max, run: b.runN * 2 > b.n, rec: b.recN > 0 });
  }
  return { points: out, bucketed: true };
}

export const latest = (): number => (raw.length ? raw[raw.length - 1].t : 0);
export const version = (): number => bucketCount;

export function onPush(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

on("telemetry", (m) => push(m as unknown as Telemetry));
