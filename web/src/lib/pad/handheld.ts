// A handheld's own controls. The browser gives only the name they go by:
// "Retroid Pocket Controller" on every Retroid, or "Xbox Wireless Controller"
// when the handheld is set to act as one. Which handheld it is comes from its
// graphics chip, and is remembered for when its controls go by another name.
import { storageGet, storageSet } from "../storage";

/** Keys of their drawings (looks.svelte.ts), with their names. */
export const HANDHELDS: Record<string, string> = { retroidG2: "Retroid Pocket G2", retroid5: "Retroid Pocket 5" };
const KEY = "sbr.handheld";
const android = /Android/i.test(navigator.userAgent);

let gpu: string | null = null;
/** The graphics chip ("Adreno (TM) 650"); "" if the browser won't say. Firefox gives a similar one. */
export function graphicsChip(): string {
  if (gpu !== null) return gpu;
  gpu = "";
  try {
    const gl = document.createElement("canvas").getContext("webgl");
    const info = gl?.getExtension("WEBGL_debug_renderer_info");
    gpu = String(gl?.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? "");
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch { /* none */ }
  return gpu;
}

/** The Retroid by its chip: G2 (Adreno A22) or 5 (650); null: another one (the 6 has a 740, others a Mali).
 *  An unknown chip is taken for the G2's. */
function byChip(): string | null {
  const chip = graphicsChip();
  if (/A22\b/i.test(chip) || /similar/i.test(chip)) return "retroidG2";
  if (/Adreno.*\b650\b/i.test(chip)) return "retroid5";
  return /Adreno.*\b(6\d\d|7[345]0|8\d\d)\b|Mali|PowerVR/i.test(chip) ? null : "retroidG2";
}

/** A Retroid in its Retro mode gives its buttons by letter: A, on the right, as
 *  the browser's button 0, which is the bottom one. So A and B, and X and Y,
 *  change places. In Xbox mode it gives them by place. */
export const lettersSwapped = (id: string): boolean => /retroid/i.test(id);

/** Picked by hand, for a controller on a handheld: that's what it is. */
export function rememberHandheld(look: string): void {
  if (android && look in HANDHELDS) storageSet(KEY, look);
}

/** Which handheld's own controls these are, or null. only: the one controller there is. */
export function ownControls(id: string, only: boolean): string | null {
  if (!android) return null;
  const kept = storageGet(KEY), known = kept && kept in HANDHELDS ? kept : null;
  if (/retroid/i.test(id)) {
    const key = known ?? byChip();
    if (key && !known) storageSet(KEY, key);
    return key;
  }
  // As an Xbox controller. A real one connected to the handheld looks the same: then pick its drawing.
  if (only && /xbox|045e/i.test(id)) return known ?? (/A22\b/i.test(graphicsChip()) ? "retroidG2" : null);
  return null;
}
