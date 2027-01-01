// storage.ts — single versioned localStorage blob with safe load/save.
import type { CloudLink, Content, LexemeRecord, PendingPush, ProgressState } from "../domain/types";
import { toContent } from "../domain/cloudState";
import { freshState, reconcile } from "../domain/progress";
import { mirrorProgress } from "../lib/native";
import { clearLesson } from "../lib/lessonSave";

export const PROGRESS_KEY = "dilim.progress.v1";
const KEY = PROGRESS_KEY;

export function loadProgress(): ProgressState {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return freshState();
    const parsed = JSON.parse(raw);
    const migrated = parseProgress(parsed);
    if (!migrated) return freshState(); // truly unrecoverable input
    const beforeV = (parsed as { schemaVersion?: number })?.schemaVersion ?? 1;
    const state = reconcile(migrated);
    // Persist the migrated/reconciled blob ONCE when the schemaVersion advanced
    // so the bump (and any backfilled fields) stick — otherwise migration
    // re-runs on every cold load, and a read-only session never upgrades disk.
    if ((state.schemaVersion ?? 1) !== beforeV) saveProgress(state);
    return state;
  } catch {
    return freshState();
  }
}

// The stored blob as it is now (another tab may have written it), not reconciled.
export function readStored(): ProgressState | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? parseProgress(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

// Validate and migrate an untrusted value (a stored blob). Null = unrecoverable.
export function parseProgress(value: unknown): ProgressState | null {
  try {
    const merged = mergeOntoFresh(value);
    if (!merged) return null;
    const s = migrate(merged);
    const cloud = parseLink(s.cloud);
    if (cloud) s.cloud = cloud;
    else delete s.cloud;
    return s;
  } catch {
    return null;
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

// Uploaded or last-synced content. Stricter than a local blob: a half-empty
// value must not be backfilled into something that looks like a reset.
export function parseContent(value: unknown): Content | null {
  if (!isObject(value) || typeof value.schemaVersion !== "number") return null;
  if (!isObject(value.xp) || !isObject(value.completedLessons)) return null;
  const copy = structuredClone(value);
  delete copy.cloud;
  const s = parseProgress(copy);
  return s ? toContent(s) : null;
}

// A malformed account link is dropped: the next sync then merges without a base.
function parseLink(v: unknown): CloudLink | undefined {
  if (!isObject(v) || typeof v.userId !== "string" || !v.userId) return undefined;
  if (!Number.isInteger(v.revision) || (v.revision as number) < 0) return undefined;
  const base = parseContent(v.base);
  if (!base) return undefined;
  const pending: PendingPush[] = [];
  for (const p of Array.isArray(v.pending) ? v.pending : []) {
    if (!isObject(p) || typeof p.id !== "string") continue;
    const sent = parseContent(p.sent);
    const from = parseContent(p.from);
    if (sent && from) pending.push({ id: p.id, sent, from });
  }
  return { userId: v.userId, revision: v.revision as number, base, ...(pending.length > 0 && { pending }) };
}

// "Reset all progress" while signed in keeps the account link: that is how erasing
// reaches the account. Signed out it drops the link, or the next sign-in would take the
// empty state for a change made since the last sync and erase the account's copy.
export function resetState(prev: ProgressState, signedIn: boolean): ProgressState {
  return signedIn && prev.cloud ? { ...freshState(), cloud: prev.cloud } : freshState();
}

// Deep-merge a parsed blob onto a fresh state so a single missing/corrupt
// backfillable scalar never wipes the whole save. Returns null only for truly
// unrecoverable input: a non-object, or completedLessons/lexemeStrength that are
// present but not objects (their shape can't be salvaged).
function mergeOntoFresh(parsed: unknown): ProgressState | null {
  if (!parsed || typeof parsed !== "object") return null;
  const p = parsed as Record<string, unknown>;
  if (p.completedLessons !== undefined && (typeof p.completedLessons !== "object" || p.completedLessons === null)) return null;
  if (p.lexemeStrength !== undefined && (typeof p.lexemeStrength !== "object" || p.lexemeStrength === null)) return null;
  const base = freshState();
  return {
    ...base,
    ...(p as Partial<ProgressState>),
    xp: { ...base.xp, ...(p.xp as object) },
    streak: { ...base.streak, ...(p.streak as object) },
    hearts: { ...base.hearts, ...(p.hearts as object) },
    settings: { ...base.settings, ...(p.settings as object) },
  };
}

// Safe additive migrations. Only ever backfills missing fields; never rejects an
// old blob (mergeOntoFresh already salvaged it onto a fresh base before this).
function migrate(s: ProgressState): ProgressState {
  if ((s.schemaVersion ?? 1) < 2) {
    s.settings ??= { soundEnabled: true, reduceMotion: false };
    s.achievements ??= {};
    s.schemaVersion = 2;
  }
  if ((s.schemaVersion ?? 1) < 3) {
    // existing learners keep English; new users choose at onboarding
    s.fromLang ??= "en";
    s.schemaVersion = 3;
  }
  if ((s.schemaVersion ?? 1) < 4) {
    // v4: XP heatmap, first-run coachmark flag, one-time streak-milestone payouts
    s.xpByDay ??= {};
    s.tutorialSeen ??= false;
    s.milestonesPaid ??= {};
    s.schemaVersion = 4;
  }
  if ((s.schemaVersion ?? 1) < 5) {
    // v5: placement / section test-out bookkeeping. Both fields are OPTIONAL — an
    // old save simply never took placement, so absent === true-beginner. Nothing
    // to backfill (the domain reads them defensively via ?? []/?? 0); we only bump
    // the version so the blob is stamped current and old crowns keep loading.
    s.schemaVersion = 5;
  }
  if ((s.schemaVersion ?? 1) < 6) {
    // v6: daily quests + streak-repair bookkeeping. All new fields are OPTIONAL —
    // `quests` is materialized on the first reconcile of the session (so an old
    // save simply starts today's quests fresh), and the streak repair fields
    // (`lastStreak`/`brokenAt`) default to absent = no repairable break. Nothing to
    // backfill; bump so the blob is stamped current and old crowns keep loading.
    s.schemaVersion = 6;
  }
  // defensive: a blob with a field somehow stripped (intermediate field missing
  // despite a high schemaVersion, e.g. a hand-edited/external writer)
  s.settings ??= { soundEnabled: true, reduceMotion: false };
  s.achievements ??= {};
  s.fromLang ??= "en";
  s.theme ??= "system";
  s.xpByDay ??= {};
  s.tutorialSeen ??= false;
  s.milestonesPaid ??= {};
  // Coerce enums that ??= can't fix (a present-but-out-of-union value): keep
  // i18n/getCourse/applyTheme always receiving a real union member.
  if (s.fromLang !== "en" && s.fromLang !== "ru") s.fromLang = "en";
  if (s.theme !== "light" && s.theme !== "dark" && s.theme !== "system") s.theme = "system";
  // Sanitize SRS records: default lapses, and DROP malformed entries that would
  // poison dueLexemes/lexemeStats (a null/garbage `due` yields NaN overdue and
  // corrupts the Practice queue; a non-object record has no salvageable shape).
  if (s.lexemeStrength && typeof s.lexemeStrength === "object") {
    for (const id of Object.keys(s.lexemeStrength)) {
      const lex = s.lexemeStrength[id] as Partial<LexemeRecord> | null | undefined;
      if (!lex || typeof lex !== "object" || typeof lex.due !== "string") {
        delete s.lexemeStrength[id];
        continue;
      }
      lex.lapses ??= 0;
    }
  }
  return s;
}

// Returns false when the write was dropped (private mode / quota) so callers can
// observe the loss instead of it failing silently. A visible banner is a
// follow-up; for now we at least warn.
export function saveProgress(s: ProgressState): boolean {
  try {
    const json = JSON.stringify(s);
    localStorage.setItem(KEY, json);
    mirrorProgress(json);
    return true;
  } catch (err) {
    console.warn("dilim: failed to persist progress (private mode / quota?)", err);
    return false;
  }
}

export function clearProgress(): void {
  mirrorProgress(null);
  clearLesson();
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
