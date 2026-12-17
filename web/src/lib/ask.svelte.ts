// In-page replacement for confirm(): captive-portal sheets silently block
// alert() and confirm(), so a button that asked first would do nothing.

export const askState = $state({ open: false, title: "", text: "", ok: "OK", danger: false });
let resolver: ((yes: boolean) => void) | null = null;

/** The title is the question; text says what will happen. */
export function ask(title: string, text: string, ok = "OK", danger = false): Promise<boolean> {
  resolver?.(false);
  Object.assign(askState, { open: true, title, text, ok, danger });
  return new Promise((resolve) => { resolver = resolve; });
}

export function answer(yes: boolean): void {
  askState.open = false;
  const r = resolver;
  resolver = null;
  r?.(yes);
}
