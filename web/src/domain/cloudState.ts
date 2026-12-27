// Small helpers shared by the blob parser, the sync hook and the merge. Kept
// apart from merge.ts so the main chunk does not pull the merge in.
import type { Content } from "./types";

// `pushes` is upload metadata (see syncEngine.ts), never part of the content.
const NOT_CONTENT = ["cloud", "tz", "theme", "settings", "hearts", "fromLang", "tutorialSeen", "pushes"];

export function toContent(s: object): Content {
  const out = Object.fromEntries(Object.entries(s).filter(([k]) => !NOT_CONTENT.includes(k)));
  return JSON.parse(JSON.stringify(out)) as Content;
}

// Deep equality that ignores key order (jsonb reorders keys) and treats an
// undefined property as absent.
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => sameValue(x[k], y[k]));
}
