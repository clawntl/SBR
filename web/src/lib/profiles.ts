// Named sets of settings: touch has its own (drive.svelte.ts) and so does each
// controller (pad/binds.svelte.ts). ui/ProfileRow.svelte shows them.
export const DEFAULT_PROFILE = "Default";
const NAME_MAX = 30;

export interface ProfileSet<T> {
  /** In use now (may differ from its profile until saved). */
  value: T;
  name: string;
  profiles: Record<string, T>;
}
export interface Profiles {
  readonly name: string;
  readonly names: string[];
  readonly changed: boolean;
  pick(name: string): void;
  /** False if the name can't be used. */
  save(name?: string): boolean;
  remove(name: string): void;
  /** The one after this, round again; its name. */
  next(): string;
}

export const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The set get() gives (it may change: another controller), with its default value; keep() stores it. */
export function profilesOf<T>(get: () => ProfileSet<T>, def: T, keep: () => void): Profiles {
  const saved = (name: string) => (name === DEFAULT_PROFILE ? def : get().profiles[name] ?? def);
  const all = {
    get name() { return get().name; },
    get names() { return [DEFAULT_PROFILE, ...Object.keys(get().profiles).sort()]; },
    get changed() { return !same(get().value, saved(get().name)); },
    pick(name: string) {
      const s = get();
      s.name = name in s.profiles ? name : DEFAULT_PROFILE;
      s.value = clone(saved(s.name));
      keep();
    },
    save(name = get().name) {
      const n = name.trim().slice(0, NAME_MAX), s = get();
      if (!n || n === DEFAULT_PROFILE) return false;
      s.profiles[n] = clone(s.value);
      s.name = n;
      keep();
      return true;
    },
    remove(name: string) {
      if (name === DEFAULT_PROFILE) return;
      delete get().profiles[name];
      if (get().name === name) all.pick(DEFAULT_PROFILE);
      keep();
    },
    next() {
      all.pick(all.names[(all.names.indexOf(all.name) + 1) % all.names.length]);
      return all.name;
    },
  };
  return all;
}

/** Saved profiles, each checked by clean(). */
export function cleanProfiles<T>(raw: unknown, clean: (v: unknown) => T): Record<string, T> {
  const all = raw && typeof raw === "object" ? Object.entries(raw) : [];
  return Object.fromEntries(all.filter(([k]) => k && k !== DEFAULT_PROFILE).map(([k, v]) => [k, clean(v)]));
}
