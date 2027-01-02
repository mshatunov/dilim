// One sync cycle: pull -> merge -> push -> fold the result back into the live
// state. No React, no supabase; loaded lazily by useCloudSync.
import type { CloudLink, Content, ProgressState } from "../domain/types";
import { freshState, reconcile } from "../domain/progress";
import { merge, type RemoteContent } from "../domain/merge";
import { sameValue, toContent } from "../domain/cloudState";
import { parseContent } from "./storage";

export interface CloudUser {
  id: string;
  email: string;
}
export interface CloudRow {
  data: unknown;
  revision: number;
}
export interface SaveResult {
  saved: boolean;
  revision: number;
  data: unknown;
}
export interface CloudApi {
  getUser(): Promise<CloudUser | null>; // throws when it cannot tell (offline)
  onUserChange(cb: (userId: string | null) => void): void;
  signIn(): Promise<void>;
  signOut(): Promise<void>;
  deleteAccount(): Promise<void>;
  pull(): Promise<CloudRow | null>;
  push(data: unknown, expectedRevision: number): Promise<SaveResult>;
  call(fn: string, args?: object): Promise<unknown>; // any other database function
}

export interface SyncHost {
  read(): ProgressState;
  update(fn: (prev: ProgressState) => ProgressState): void; // applied and persisted synchronously
  confirmReplace(): boolean; // drop this device's progress for the account's?
  confirmAdopt(): boolean; // upload it to an account that has none?
  stillCurrent(): Promise<boolean>; // false after sign-out or an account change
}

export type SyncOutcome = "synced" | "outdated" | "error" | "declined" | "aborted";

const TRIES = 3;
const PUSH_IDS = 20;
const PENDING = 3;

// Every upload carries the ids of recent pushes (`pushes`), so a device that
// never got a reply can tell whether its push is part of what it now reads.
type Remote = { content: RemoteContent; pushes: string[] };

function readRemote(data: unknown): Remote | "outdated" | "error" {
  const d = data as { schemaVersion?: unknown; fromLang?: unknown; pushes?: unknown } | null;
  if (typeof d?.schemaVersion === "number" && d.schemaVersion > freshState().schemaVersion) return "outdated";
  const content: RemoteContent | null = parseContent(data);
  if (!content) return "error";
  if (d!.fromLang === "en" || d!.fromLang === "ru") content.fromLang = d!.fromLang;
  const pushes = Array.isArray(d!.pushes) ? d!.pushes.filter((p): p is string => typeof p === "string") : [];
  return { content, pushes };
}

const newId = (): string => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;

// Fold `result` (computed from `from`) into the live state, keeping whatever
// changed there since, and record `link.base` as agreed.
function apply(host: SyncHost, result: RemoteContent, from: ProgressState | Content, link: CloudLink): void {
  host.update((prev) => {
    const { fromLang, ...content } = result;
    const next = merge(prev, content, toContent(from));
    // Only a new device takes the language from the account.
    if (fromLang && "fromLang" in from && fromLang !== from.fromLang && prev.fromLang === from.fromLang) {
      next.fromLang = fromLang;
    }
    const out = reconcile(structuredClone(next));
    out.cloud = link;
    return out;
  });
}

function setPending(host: SyncHost, change: (pending: NonNullable<CloudLink["pending"]>) => CloudLink["pending"]): void {
  host.update((prev) => {
    if (!prev.cloud) return prev;
    const { pending, ...link } = prev.cloud;
    const next = change(pending ?? []);
    return { ...prev, cloud: { ...link, ...(next?.length && { pending: next }) } };
  });
}

export async function syncOnce(api: CloudApi, userId: string, host: SyncHost): Promise<SyncOutcome> {
  const owner = host.read().cloud?.userId;
  let switching = owner !== undefined && owner !== userId;
  let row = await api.pull();
  if (switching) {
    if (!(await host.stillCurrent())) return "aborted";
    if (!(row ? host.confirmReplace() : host.confirmAdopt())) return "declined";
    if (!row) {
      // An empty account must not wipe the device: treat it as a first link.
      switching = false;
      host.update((prev) => {
        const next = { ...prev };
        delete next.cloud;
        return next;
      });
    }
  }
  for (let attempt = 0; attempt < TRIES; attempt++) {
    if (!(await host.stillCurrent())) return "aborted";
    const remote = row ? readRemote(row.data) : null;
    if (typeof remote === "string") return remote;

    // A push that got no reply did land: finish applying it first, so that it
    // is not counted again below.
    const link = host.read().cloud;
    const landed = remote && link?.userId === userId && link.pending?.find((p) => remote.pushes.includes(p.id));
    if (landed) apply(host, landed.sent, landed.from, { userId, revision: row!.revision, base: landed.sent });

    const snapshot = host.read();
    let merged: ProgressState;
    if (switching) {
      // Another account was here: its progress is replaced, not mixed in.
      const { tz, theme, settings, hearts, fromLang, tutorialSeen } = snapshot;
      merged = { ...freshState(), ...(remote && toContent(remote.content)), tz, theme, settings, hearts, fromLang, tutorialSeen };
    } else {
      const base = snapshot.cloud?.base ?? null;
      merged = remote ? merge(snapshot, remote.content, base) : snapshot;
    }
    const content = toContent(merged);
    const result: RemoteContent = { ...content, fromLang: merged.fromLang };

    if (remote && sameValue(content, toContent(remote.content))) {
      apply(host, result, snapshot, { userId, revision: row!.revision, base: content });
      return "synced";
    }

    const id = newId();
    if (snapshot.cloud && !switching) {
      setPending(host, (p) => [...p, { id, sent: content, from: toContent(snapshot) }].slice(-PENDING));
    }
    const pushes = [...(remote?.pushes ?? []), id].slice(-PUSH_IDS);
    const saved = await api.push({ ...result, pushes }, row?.revision ?? 0);
    if (!(await host.stillCurrent())) return "aborted";
    if (saved.saved) {
      apply(host, result, snapshot, { userId, revision: saved.revision, base: content });
      return "synced";
    }
    // Refused for certain, so nothing is pending for this id.
    setPending(host, (p) => p.filter((x) => x.id !== id));
    row = saved.data ? { data: saved.data, revision: saved.revision } : null;
  }
  return "error";
}
