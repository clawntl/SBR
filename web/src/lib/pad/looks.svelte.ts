// The controller drawings (vendor/opencontroller/pads.json), which one a
// controller gets, and what its buttons are called. About 400 KB, so they are
// fetched from the robot the first time the Controller dialog opens.

/** A hash of the drawings, from pads-plugin.mjs: the browser keeps them until they change. */
declare const __PADS_VERSION__: string;

export interface LookButton { input: string; circle?: [number, number, number]; d?: string; icon?: string; mark?: string; label?: string }
export interface Look {
  name: string;
  body: string;
  triggers?: string[];
  bumpers?: string[];
  panels?: { style: string; d: string }[];
  dots?: [number, number, number][];
  touchpad?: string;
  sticks?: { circle: [number, number, number]; well?: number; ring?: [number, number] }[];
  buttons?: LookButton[];
  glyphs?: string;
  names?: Record<string, string>;
  /** Drawn like this one, under another name. */
  same?: string;
}
interface Drawings { looks: Record<string, Look>; models: [string, string, string, string][]; byName: [string, string][] }

// The drawings never change once loaded: raw, so Svelte doesn't wrap them.
let data = $state.raw<Drawings | null>(null);
let failed = $state(false);
let loading = false;
export const drawings = {
  get data() { return data; },
  get failed() { return failed; },
};

export async function loadDrawings(): Promise<void> {
  if (data || loading) return;
  loading = true;
  failed = false;
  try {
    const r = await fetch(`/pads.json?v=${__PADS_VERSION__}`);
    if (!r.ok) throw new Error(String(r.status));
    const d = (await r.json()) as Drawings;
    for (const [k, l] of Object.entries(d.looks)) if (l.same) d.looks[k] = { ...d.looks[l.same], name: l.name };
    data = d;
  } catch {
    failed = true;
  }
  loading = false;
}

// The browser's standard numbers: 0-3 face (bottom, right, left, top), 4/5
// shoulders, 6/7 triggers, 8/9 select and start, 10/11 stick clicks, 12-15
// d-pad, 16 home, 17 touchpad or an extra button.
const INPUT: Record<string, number> = {
  south: 0, east: 1, west: 2, north: 3, lb: 4, rb: 5, lt: 6, rt: 7, back: 8, start: 9, lstick: 10, rstick: 11,
  up: 12, down: 13, left: 14, right: 15, guide: 16, touchpad: 17,
};
/** Which number a drawing's button has, if the browser reports it. */
export const inputOf = (l: Look, b: LookButton): number | null => INPUT[b.input] ?? (b.input === "misc1" && !l.touchpad ? 17 : null);
export const FACE: Record<string, string[]> = {
  ps: ["✕", "○", "□", "△"], nintendo: ["B", "A", "Y", "X"], numbers: ["3", "2", "4", "1"], xbox: ["A", "B", "X", "Y"],
};
export const AXIS_NAMES = ["Left stick ↔", "Left stick ↕", "Right stick ↔", "Right stick ↕"];
const ICON_NAMES: Record<string, string> = {
  view: "View", menu: "Menu", minus: "−", plus: "+", share: "Share", left: "Back", right: "Start", home: "Home", capture: "Capture",
  mic: "Mic", star: "Star", square: "Square", ring: "Ring", dots: "…",
};

/** Button names by number. Without a drawing: the usual ones. */
export function buttonNames(l: Look | null): string[] {
  const set = l?.glyphs ?? "xbox", n = [...(FACE[set] ?? FACE.xbox)];
  n.push(...(set === "ps" ? ["L1", "R1", "L2", "R2"] : set === "nintendo" ? ["L", "R", "ZL", "ZR"] : ["LB", "RB", "LT", "RT"]));
  n.push("Select", "Start", "L3", "R3", "Up", "Down", "Left", "Right", "Home", l?.touchpad ? "Touchpad" : "B17");
  if (!l) return n;
  if (l.names) {  // a drawing's own names win
    for (const [i, name] of Object.entries(l.names)) n[Number(i)] = name;
    return n;
  }
  if (set === "ps" && l.name.includes("DualSense")) [n[8], n[9]] = ["Create", "Options"];
  if (l.name === "DualShock 4") [n[8], n[9]] = ["Share", "Options"];
  for (const b of l.buttons ?? []) {
    const i = inputOf(l, b), name = ICON_NAMES[b.icon ?? ""];
    if (i !== null && name && (i === 8 || i === 9 || i === 17)) n[i] = name;
  }
  return n;
}

/** Keywords, for controllers not in the list of models. */
const KEYWORDS: [RegExp, string][] = [
  [/dualsense edge/i, "dualsenseEdge"], [/dualsense/i, "dualsense"], [/xbox 360/i, "xbox360"], [/xbox|xinput|045e/i, "xbox"],
  [/054c|dualshock|playstation|^wireless controller/i, "ds4"], [/joy-con/i, "joycons"], [/pro controller|057e/i, "switchPro"],
  [/steam deck/i, "steamDeck"], [/odin|anbernic|handheld/i, "handheld"], [/8bitdo/i, "ultimate2c"],
];

function modelOf(id: string, d: Drawings) {
  const m = /Vendor: ([0-9a-f]{4}) Product: ([0-9a-f]{4})/i.exec(id) ?? /^([0-9a-f]{4})-([0-9a-f]{4})-/i.exec(id);
  return m ? d.models.find((r) => r[0] === m[1].toLowerCase() && r[1] === m[2].toLowerCase()) : undefined;
}

/** The drawing for a controller, from the name the browser gives it: a
 *  handheld known by name, then its USB ids ("Vendor: 054c Product: 0ce6" in
 *  Chrome and Edge, "054c-0ce6-..." in Firefox), then a word in the name. */
export function lookFor(id: string, d: Drawings): string {
  const byName = d.byName.find(([w]) => id.toLowerCase().includes(w));
  if (byName) return byName[1];
  const model = modelOf(id, d);
  if (model) return model[2];
  return KEYWORDS.find(([re]) => re.test(id))?.[1] ?? "generic";
}

/** The name that goes with its USB ids, without how it's connected ("(BLE)"); null: not in the list. */
export function modelName(id: string, d: Drawings): string | null {
  return modelOf(id, d)?.[3].replace(/\s*\((USB|BT|BLE|Bluetooth|\d{4})\b[^)]*\)$/, "") ?? null;
}

/** The Drawing list, by maker. */
const MAKERS: [string, RegExp][] = [
  ["PlayStation", /^(dualsense|ds\d)/], ["Xbox", /^xbox|^powerAXbox/],
  ["Nintendo", /^(switch|joycon|gamecube|nintendo64|powerASwitch|horipadSwitch)/],
  ["Handhelds", /^(retroid|steamDeck|rogAlly|legionGo|handheld)/], ["8BitDo", /^(ultimate|sn30pro|bitdo|n64)/],
  ["GameSir", /^gamesir/], ["Flydigi", /^flydigi/], ["Others", /^/],
];
export function lookGroups(d: Drawings): { maker: string; looks: [string, string][] }[] {
  const groups = MAKERS.map(([maker]) => ({ maker, looks: [] as [string, string][] }));
  for (const [k, l] of Object.entries(d.looks)) if (k !== "generic") groups[MAKERS.findIndex(([, re]) => re.test(k))].looks.push([k, l.name]);
  return groups;
}
