// Pure three-way merge of two copies of the progress: `local`, `remote` and the
// content both last agreed on (`base`, null when there is none).
// For any value: local untouched -> remote; remote untouched -> local; else the
// field's own rule. A missing map key is a value too, so a reset propagates.
import type { Content, DailyQuest, DailyQuests, LexemeRecord, ProgressState } from "./types";
import type { FromLang } from "./i18n";
import { addDays, CONFIG, daysBetween } from "./progress";
import { sameValue, toContent } from "./cloudState";

export type RemoteContent = Content & { fromLang?: FromLang };

type Obj = Record<string, unknown>;
type Resolve<T> = (local: T, remote: T, base: T | undefined) => T;
type Three = <T>(local: T, remote: T, base: T | undefined, resolve: Resolve<T>) => T;

const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const keys = (a: Obj, b: Obj) => [...new Set([...Object.keys(a), ...Object.keys(b)])];
const present = <T>(l: T, r: T): T => (l === undefined ? r : l);

export function merge(local: ProgressState, remote: RemoteContent, base: Content | null): ProgressState {
  const { fromLang, ...rest } = remote;
  const theirs = toContent(rest);
  const device = {
    tz: local.tz,
    theme: local.theme,
    settings: local.settings,
    hearts: local.hearts,
    fromLang: local.fromLang,
    tutorialSeen: local.tutorialSeen,
    ...(local.cloud && { cloud: local.cloud }),
  };
  // A device that has not started yet takes the account as it is.
  if (!base && !local.onboarded) return { ...theirs, ...device, fromLang: fromLang ?? local.fromLang };
  return { ...mergeContent(toContent(local), theirs, base), ...device };
}

function mergeContent(local: Content, remote: Content, base: Content | null): Content {
  const three: Three = (l, r, b, resolve) => {
    if (base && sameValue(l, b)) return r;
    if (base && sameValue(r, b)) return l;
    return resolve(l, r, b);
  };

  const counter: Resolve<unknown> = (l, r, b) =>
    base ? Math.max(0, num(r) + num(l) - num(b)) : Math.max(num(l), num(r));

  const mapOf = <T>(resolve: Resolve<T>, dropZero = false): Resolve<unknown> => (l, r, b) =>
    Object.fromEntries(
      keys(obj(l), obj(r))
        .map((k) => [k, three(obj(l)[k] as T, obj(r)[k] as T, obj(b)[k] as T | undefined, resolve)] as const)
        .filter(([, v]) => v !== undefined && !(dropZero && v === 0)),
    );

  const xp: Resolve<unknown> = (l, r, b) => {
    const [x, y, z] = [obj(l), obj(r), b === undefined ? undefined : obj(b)];
    const today = (o: Obj) => ({ today: o.today, todayDate: o.todayDate });
    return {
      ...y,
      ...x,
      total: three(x.total, y.total, z?.total, counter),
      ...three(today(x), today(y), z && today(z), (a, c, d) => {
        if (a.todayDate !== c.todayDate) return str(a.todayDate) > str(c.todayDate) ? a : c;
        // The base counts only if it is from the same day.
        const was = d && d.todayDate === a.todayDate ? d.today : 0;
        return { today: counter(a.today, c.today, was), todayDate: a.todayDate };
      }),
    };
  };

  const streak: Resolve<unknown> = (l, r, b) => {
    const [x, y, z] = [obj(l), obj(r), b === undefined ? undefined : obj(b)];
    const later = (a: Obj, c: Obj) =>
      str(c.lastActiveDate) > str(a.lastActiveDate) ||
      (str(c.lastActiveDate) === str(a.lastActiveDate) && num(c.current) > num(a.current))
        ? c
        : a;
    const freezes: Resolve<unknown> = (a, c, d) => Math.min(CONFIG.maxFreezes, num(counter(a, c, d)));
    const played = (o: Obj) => !!z && !sameValue(o.lastActiveDate, z.lastActiveDate);

    let win = later(x, y);
    let current = num(win.current);
    let broken: Obj = { brokenAt: win.brokenAt, lastStreak: win.lastStreak };
    if (played(x) !== played(y)) {
      // Only one side practised (or reset) since the base: its run stands.
      win = played(x) ? x : y;
      current = num(win.current);
      broken = { brokenAt: win.brokenAt, lastStreak: win.lastStreak };
    } else {
      const other = win === x ? y : x;
      const end = str(win.lastActiveDate);
      const otherEnd = str(other.lastActiveDate);
      // The other device practised inside (or right before) the winner's run:
      // the two runs are one.
      if (current > 0 && end && otherEnd && otherEnd >= addDays(end, -current)) {
        current = Math.max(current, num(other.current) + daysBetween(otherEnd, end));
      }
      if (end === otherEnd && num(x.current) === num(y.current)) {
        broken = {
          brokenAt: three(x.brokenAt, y.brokenAt, z?.brokenAt, present),
          lastStreak: three(x.lastStreak, y.lastStreak, z?.lastStreak, present),
        };
      }
    }
    const longest = three(x.longest, y.longest, z?.longest, (a, c) => Math.max(num(a), num(c)));
    const out: Obj = {
      ...y,
      ...x,
      current,
      longest: Math.max(num(longest), current),
      lastActiveDate: win.lastActiveDate,
      freezesAvailable: three(x.freezesAvailable, y.freezesAvailable, z?.freezesAvailable, freezes),
      freezeEquipped: three(x.freezeEquipped, y.freezeEquipped, z?.freezeEquipped, present),
      ...broken,
    };
    return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined));
  };

  const rules: Record<string, Resolve<unknown>> = {
    schemaVersion: (l, r) => Math.max(num(l), num(r)),
    onboarded: (l, r) => !!(l || r),
    gems: counter,
    xp,
    streak,
    xpByDay: mapOf(counter, true),
    completedLessons: mapOf(counter, true),
    lexemeStrength: mapOf<LexemeRecord | undefined>((l, r) => {
      if (!l || !r) return present(l, r);
      return r.lastReview > l.lastReview ? r : l;
    }),
    achievements: mapOf<{ unlockedAt: string; seen: boolean } | undefined>((l, r) => {
      if (!l || !r) return present(l, r);
      return { unlockedAt: l.unlockedAt < r.unlockedAt ? l.unlockedAt : r.unlockedAt, seen: l.seen || r.seen };
    }),
    milestonesPaid: mapOf(present),
    testedOutSections: (l, r) =>
      [...new Set([...((l as number[]) ?? []), ...((r as number[]) ?? [])])].sort((a, b) => a - b),
    placement: (l, r) => (num(obj(r).placedSection) > num(obj(l).placedSection) ? r : present(l, r)),
    quests: (l, r) => mergeQuests(l as DailyQuests | undefined, r as DailyQuests | undefined),
  };

  const [x, y, z] = [local as unknown as Obj, remote as unknown as Obj, base as unknown as Obj | null];
  return Object.fromEntries(
    keys(x, y)
      .map((k) => [k, three(x[k], y[k], z?.[k], rules[k] ?? present)] as const)
      .filter(([, v]) => v !== undefined),
  ) as unknown as Content;
}

// One quest per kind survives. The system quest can differ between devices (it
// depends on whether there are words to review), so pair by kind, not by id.
function mergeQuests(l: DailyQuests | undefined, r: DailyQuests | undefined): DailyQuests | undefined {
  if (!l || !r) return present(l, r);
  if (l.date !== r.date) return l.date > r.date ? l : r;
  const pair = (a: DailyQuest, b: DailyQuest): DailyQuest => {
    if (a.id === b.id) return { ...a, progress: Math.max(a.progress, b.progress), claimed: a.claimed || b.claimed };
    if (a.claimed !== b.claimed) return a.claimed ? a : b;
    return b.progress > a.progress ? b : a;
  };
  return {
    ...l,
    quests: l.quests.map((q) => {
      const other = r.quests.find((o) => o.kind === q.kind);
      return other ? pair(q, other) : q;
    }),
    bonusClaimed: l.bonusClaimed || r.bonusClaimed,
  };
}
