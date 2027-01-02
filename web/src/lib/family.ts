// family.ts: the family board. People who joined with one code see each other's name,
// streak and XP of this week. The server hands over raw values; "today" is counted here.
import { addDays } from "../domain/progress";
import type { ProgressState } from "../domain/types";
import { isNative } from "./native";

export const NAME_MAX = 24;
const INVITE_KEY = "dilim.familyInvite";
const PARAM = "family";
const PUBLIC_URL = "https://mshatunov.github.io/dilim/";

interface Member {
  me: boolean;
  name: string;
  streak: number;
  lastActive: string | null;
  freeze: boolean;
  days: Record<string, number>;
}
export interface Family {
  code: string;
  members: Member[];
}
export interface Row {
  me: boolean;
  name: string;
  streak: number;
  weekXp: number;
  today: boolean;
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

// null = the learner has no family.
export function parseFamily(data: unknown): Family | null {
  const d = data as { code?: unknown; members?: unknown } | null;
  if (!d || typeof d.code !== "string" || !Array.isArray(d.members)) return null;
  return {
    code: d.code,
    members: d.members.map((m: Record<string, unknown>) => ({
      me: m.me === true,
      name: String(m.name ?? ""),
      streak: num(m.streak),
      lastActive: typeof m.lastActive === "string" ? m.lastActive : null,
      freeze: m.freeze === true,
      days: Object.fromEntries(Object.entries((m.days as object | null) ?? {}).map(([k, v]) => [k, num(v)])),
    })),
  };
}

// The week starts on Monday.
function weekStart(today: string): string {
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  return addDays(today, -((weekday + 6) % 7));
}

const sumFrom = (days: Record<string, number>, from: string, to: string) =>
  Object.entries(days).reduce((sum, [day, xp]) => (day >= from && day <= to ? sum + xp : sum), 0);

// Best week first. The learner's own row comes from this device: it may be ahead of the server.
export function familyRows(family: Family, mine: ProgressState, today: string): Row[] {
  const from = weekStart(today);
  return family.members
    .map((m): Row => {
      const days = m.me ? mine.xpByDay : m.days;
      const last = m.me ? mine.streak.lastActiveDate : m.lastActive;
      // A synced streak is not recounted while its owner is away (see reconcile in progress.ts).
      const alive = !!last && last >= addDays(today, m.freeze ? -2 : -1);
      return {
        me: m.me,
        name: m.name,
        streak: m.me ? mine.streak.current : alive ? m.streak : 0,
        weekXp: sumFrom(days, from, addDays(today, 1)), // someone further east may already be in tomorrow
        today: !!last && last >= today,
      };
    })
    .sort((a, b) => b.weekXp - a.weekXp || b.streak - a.streak || a.name.localeCompare(b.name));
}

/* ---------- invitation ---------- */
// Accepts the code alone or a whole invitation link.
export function readCode(text: string): string {
  const code = /[?&]family=([^&#\s]+)/.exec(text)?.[1] ?? text;
  return code.replace(/[^0-9a-z]/gi, "").toUpperCase().slice(0, 10);
}

export const inviteLink = (code: string): string =>
  `${isNative() ? PUBLIC_URL : location.origin + import.meta.env.BASE_URL}?${PARAM}=${code}`;

export function pendingInvite(): string {
  try {
    return localStorage.getItem(INVITE_KEY) ?? "";
  } catch {
    return "";
  }
}

export function clearInvite(): void {
  try {
    localStorage.removeItem(INVITE_KEY);
  } catch {
    /* nothing was kept */
  }
}

// Run before the first render. The code outlives onboarding and the trip to Google.
export function captureInvite(): void {
  const url = new URL(location.href);
  const code = readCode(url.searchParams.get(PARAM) ?? "");
  if (!url.searchParams.has(PARAM)) return;
  try {
    if (code) localStorage.setItem(INVITE_KEY, code);
  } catch {
    /* storage unavailable: the code can still be typed in Profile */
  }
  url.searchParams.delete(PARAM);
  history.replaceState(history.state, "", url);
}
