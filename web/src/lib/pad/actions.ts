// What a gamepad's buttons, triggers and sticks can do. One entry here is all
// a new function needs: the Controller dialog lists it, saved bindings get its
// default, and input.svelte.ts runs it.
//
//   press  acts once each time a button goes down: run()
//   hold   on while a button is held: set(1), then set(0)
//   value  how far a trigger is pulled: set(0 to 1), whenever it changes
//   axis   -1 to 1, from a stick or from two buttons (such as the triggers).
//          These are the drive schemes' inputs, bound per scheme; the id is
//          the slider it moves (drive.svelte.ts).
import { drive, setLayout, pickProfile, profileNames, feel, type Layout, type TrackName } from "../drive.svelte";
import { send } from "../robot.svelte";
import { log, toast } from "../log.svelte";
import { record } from "../record.svelte";

/** A button, by the browser's standard number (looks.ts names them). */
export interface ButtonBind { b: number }
/** A stick axis, or two buttons: p towards +1, n towards -1. */
export type AxisBind = { a: number; inv?: boolean } | { p: number; n: number; inv?: boolean };

interface Base { id: string; group: string; label: string }
interface ButtonBase extends Base {
  def: ButtonBind[];
  /** Never left without a button. */
  keepOne?: boolean;
  /** Acts while the Controller dialog is open too, and wins over the others. */
  always?: boolean;
}
export interface PressAction extends ButtonBase { kind: "press"; run: () => void }
export interface LevelAction extends ButtonBase { kind: "hold" | "value"; set: (v: number) => void }
export interface AxisAction extends Base {
  kind: "axis";
  id: TrackName;
  dir: "v" | "h";
  /** What +1 and -1 mean, for "press the button for ...". */
  ends: [string, string];
  def: Partial<Record<Layout, AxisBind>>;
}
export type ButtonAction = PressAction | LevelAction;
export type Action = ButtonAction | AxisAction;

const LAYOUTS: [Layout, string][] = [["stick", "Stick"], ["split", "Move+Turn"], ["tank", "Tank"]];

export const ACTIONS: Action[] = [
  { id: "pause", group: "Robot", label: "Pause", kind: "press", keepOne: true, always: true, def: [{ b: 0 }, { b: 1 }, { b: 2 }, { b: 3 }],
    run: () => { send({ cmd: "pause", paused: true }); log("Pause (gamepad)"); } },
  { id: "resume", group: "Robot", label: "Resume", kind: "press", def: [{ b: 9 }],
    run: () => { send({ cmd: "pause", paused: false }); log("Resume (gamepad)"); } },

  { id: "move", group: "Drive", label: "Move", kind: "axis", dir: "v", ends: ["forward", "back"], def: { stick: { a: 1 }, split: { a: 1 } } },
  { id: "turn", group: "Drive", label: "Turn", kind: "axis", dir: "h", ends: ["right", "left"], def: { stick: { a: 0 }, split: { a: 2 } } },
  { id: "left", group: "Drive", label: "Left wheel", kind: "axis", dir: "v", ends: ["forward", "back"], def: { tank: { a: 1 } } },
  { id: "right", group: "Drive", label: "Right wheel", kind: "axis", dir: "v", ends: ["forward", "back"], def: { tank: { a: 3 } } },

  { id: "scheme", group: "Shortcuts", label: "Next scheme", kind: "press", def: [],
    run: () => {
      const [next, name] = LAYOUTS[(LAYOUTS.findIndex(([k]) => k === drive.layout) + 1) % LAYOUTS.length];
      setLayout(next);
      toast(`Scheme: ${name}`);
    } },
  { id: "profile", group: "Shortcuts", label: "Next profile", kind: "press", def: [],
    run: () => {
      const names = profileNames();
      pickProfile(names[(names.indexOf(feel.name) + 1) % names.length]);
      toast(`Profile: ${feel.name}`);
    } },
  { id: "record", group: "Shortcuts", label: "Record", kind: "press", def: [], run: () => toast(record()) },
];

export const ACTION: Record<string, Action> = Object.fromEntries(ACTIONS.map((a) => [a.id, a]));
export const BUTTON_ACTIONS = ACTIONS.filter((a): a is ButtonAction => a.kind !== "axis");
export const AXIS_ACTIONS = ACTIONS.filter((a): a is AxisAction => a.kind === "axis");
