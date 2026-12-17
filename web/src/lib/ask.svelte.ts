// In-page replacement for confirm(): captive-portal sheets silently block
// alert() and confirm(), so a button that asked first would do nothing.

export const askState = $state({ open: false, text: "", ok: "OK", danger: false });
let resolver: ((yes: boolean) => void) | null = null;

export function ask(text: string, ok = "OK", danger = false): Promise<boolean> {
  resolver?.(false);
  Object.assign(askState, { open: true, text, ok, danger });
  return new Promise((resolve) => { resolver = resolve; });
}

export function answer(yes: boolean): void {
  askState.open = false;
  const r = resolver;
  resolver = null;
  r?.(yes);
}
