// localStorage on this phone or computer. Captive-portal browsers may refuse
// it, so every access is guarded. Keys are the old page's, so choices carry over.
export function storageGet(key: string): string | null {
  try { return window.localStorage.getItem(key); } catch { return null; }
}

export function storageSet(key: string, value: string): void {
  try { window.localStorage.setItem(key, value); } catch { /* not kept */ }
}
