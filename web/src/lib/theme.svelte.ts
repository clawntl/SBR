// The page's look on this phone or computer: dark (default), light or OLED
// black, and the accent colour. Set on <html> (app.css has the colours).
import { storageGet, storageSet } from "./storage";

export type Theme = "dark" | "light" | "oled";
export type Accent = "blue" | "teal" | "green" | "orange" | "pink" | "purple";

export const THEMES: { value: Theme; label: string }[] = [
  { value: "dark", label: "Dark" }, { value: "light", label: "Light" }, { value: "oled", label: "OLED" },
];
/** Dark and light shades, for the swatches. */
export const ACCENTS: { value: Accent; label: string; dark: string; light: string }[] = [
  { value: "blue", label: "Blue", dark: "#4fa3ff", light: "#1f6fd1" },
  { value: "teal", label: "Teal", dark: "#2dd4bf", light: "#0f8a7e" },
  { value: "green", label: "Green", dark: "#4ade80", light: "#18914a" },
  { value: "orange", label: "Orange", dark: "#ff9f43", light: "#c25e00" },
  { value: "pink", label: "Pink", dark: "#f472b6", light: "#c2255c" },
  { value: "purple", label: "Purple", dark: "#a78bfa", light: "#7048e8" },
];

const THEME_KEY = "sbr.theme", ACCENT_KEY = "sbr.accent";
const t0 = storageGet(THEME_KEY), a0 = storageGet(ACCENT_KEY);

export const look = $state({
  theme: (THEMES.some((t) => t.value === t0) ? t0 : "dark") as Theme,
  accent: (ACCENTS.some((a) => a.value === a0) ? a0 : "blue") as Accent,
  /** Goes up on every change: canvases redraw with the new colours. */
  version: 0,
});

function apply(): void {
  const r = document.documentElement;
  r.dataset.theme = look.theme;
  r.dataset.accent = look.accent;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content",
    getComputedStyle(r).getPropertyValue("--bg").trim());
  look.version++;
}

export function setTheme(t: Theme): void {
  look.theme = t;
  storageSet(THEME_KEY, t);
  apply();
}

export function setAccent(a: Accent): void {
  look.accent = a;
  storageSet(ACCENT_KEY, a);
  apply();
}

/** A CSS colour by variable name ("--c1"), as it is now (for canvases). */
export function cssColour(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "#888";
}

// Another tab of this page on the same device changed it.
window.addEventListener("storage", (e) => {
  if (e.key === THEME_KEY && e.newValue) { look.theme = e.newValue as Theme; apply(); }
  if (e.key === ACCENT_KEY && e.newValue) { look.accent = e.newValue as Accent; apply(); }
});

apply();
