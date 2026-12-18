// The controller in use, as the page shows it (the Controller dialog and the
// card on Drive): its drawing, its exact name and what its buttons are called.
import { BUTTON_ACTIONS } from "./actions";
import { binds, saveBinds, setup } from "./binds.svelte";
import { HANDHELDS } from "./handheld";
import { handheldOf, plainName } from "./input.svelte";
import { buttonNames, drawings, lookFor, modelName } from "./looks.svelte";

const own = $derived(handheldOf(binds.id));
const picked = $derived(drawings.data && binds.map.look in drawings.data.looks ? binds.map.look : "auto");
const look = $derived(drawings.data ? drawings.data.looks[picked === "auto" ? own ?? lookFor(binds.id, drawings.data) : picked] : null);
const name = $derived(!drawings.data ? "" : picked !== "auto" && picked !== "generic" ? look!.name
  : HANDHELDS[own ?? ""] ?? modelName(binds.id, drawings.data) ?? plainName(binds.id));
const names = $derived(buttonNames(look));

export const shown = {
  /** Which handheld's own controls these are, or null. */
  get own() { return own; },
  /** The drawing picked by hand, or "auto". */
  get picked() { return picked; },
  /** Its drawing; null until the drawings have loaded. */
  get look() { return look; },
  get name() { return name; },
  get names() { return names; },
};

/** Keeps the names with the bindings, for before the drawings have loaded. Call while setting up a component. */
export function keepNames(): void {
  $effect(() => {
    if (look && (names.join() !== binds.map.names.join() || name !== binds.map.name)) { binds.map.names = names; binds.map.name = name; saveBinds(); }
  });
}

/** What the buttons do: each action that has any, with their names on this controller. */
export function padKeys(): { label: string; keys: string[] }[] {
  const n = look || !binds.map.names.length ? names : binds.map.names;
  const letter = (k: string) => /^[A-Z]$/.test(k);
  return BUTTON_ACTIONS.flatMap((a) => {
    const keys = setup().press[a.id].map((d) => n[d.b] ?? `B${d.b}`);
    return keys.length ? [{ label: a.label, keys: [...keys.filter(letter).sort(), ...keys.filter((k) => !letter(k))] }] : [];
  });
}
