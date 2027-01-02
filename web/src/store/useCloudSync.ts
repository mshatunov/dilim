// useCloudSync — when to sync and what the UI shows. Used only when CLOUD is on;
// the client library and the sync cycle are loaded on demand.
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { flushSync } from "react-dom";
import type { ProgressState } from "../domain/types";
import { sameValue, toContent } from "../domain/cloudState";
import { t } from "../domain/i18n";
import { parseProgress, PROGRESS_KEY, readStored, saveProgress } from "./storage";
import type { CloudApi, SyncHost } from "./syncEngine";

export type CloudStatus = "signed-out" | "connecting" | "syncing" | "synced" | "offline" | "error" | "outdated";
export type CloudNotice = "signInFailed" | "deleteFailed";

export interface CloudSync {
  status: CloudStatus;
  signedIn: boolean;
  email: string;
  notice: CloudNotice | null;
  signIn(): Promise<void>;
  signOut(): Promise<void>;
  deleteAccount(): Promise<void>;
  syncNow(): Promise<void>;
  call(fn: string, args?: object): Promise<unknown>;
  dismissNotice(): void;
}

export interface CloudDeps {
  load(): Promise<CloudApi>;
  engine(): Promise<typeof import("./syncEngine")>;
  hasSession(): boolean;
  read(): ProgressState | null;
  write(s: ProgressState): boolean;
  confirmReplace(): boolean;
  confirmAdopt(): boolean;
}

const AUTH_KEY = "dilim.auth";
const DEBOUNCE_MS = 5000;
const OAUTH_PARAMS = ["code", "error", "error_code", "error_description"];

const unavailable = () => Promise.reject(new Error("built without cloud keys"));

const browserDeps: CloudDeps = {
  // The literal flag at each import() keeps both chunks out of builds without keys.
  load: __CLOUD__ ? () => import("../lib/cloud").then((m) => m.createCloud()) : unavailable,
  engine: __CLOUD__ ? () => import("./syncEngine") : unavailable,
  hasSession: () => {
    try {
      return localStorage.getItem(AUTH_KEY) !== null;
    } catch {
      return false;
    }
  },
  read: readStored,
  write: saveProgress,
  confirmReplace: () => window.confirm(t("acct_replaceConfirm")),
  confirmAdopt: () => window.confirm(t("acct_adoptConfirm")),
};

const hashParams = () => new URLSearchParams(location.hash.slice(1));

function oauthReturn(): { code: boolean; error: boolean } {
  const all = [new URLSearchParams(location.search), hashParams()];
  return { code: all.some((p) => p.has("code")), error: all.some((p) => p.has("error") || p.has("error_description")) };
}

function cleanUrl(): void {
  const url = new URL(location.href);
  for (const name of OAUTH_PARAMS) url.searchParams.delete(name);
  if (OAUTH_PARAMS.some((n) => hashParams().has(n))) url.hash = "";
  history.replaceState(history.state, "", url);
}

// One tab syncs at a time.
function withLock<T>(run: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  return locks ? (locks.request("dilim.sync", run) as Promise<T>) : run();
}

// Another tab synced (or sent a push) that this one has not seen.
function isAhead(stored: ProgressState, mine: ProgressState): boolean {
  if (!stored.cloud) return false;
  if (!mine.cloud) return true;
  if (stored.cloud.userId !== mine.cloud.userId) return true;
  const known = new Set(mine.cloud.pending?.map((p) => p.id));
  return stored.cloud.revision > mine.cloud.revision || !!stored.cloud.pending?.some((p) => !known.has(p.id));
}

export function useCloudSync(
  state: ProgressState,
  setState: Dispatch<SetStateAction<ProgressState>>,
  deps: CloudDeps = browserDeps,
): CloudSync {
  const [status, setStatus] = useState<CloudStatus>(() => (deps.hasSession() ? "connecting" : "signed-out"));
  const [email, setEmail] = useState("");
  const [userId, setUserId] = useState<string | null>(null);
  const [notice, setNotice] = useState<CloudNotice | null>(null);

  const api = useRef<Promise<CloudApi> | null>(null);
  const running = useRef<Promise<void> | null>(null);
  const again = useRef(false);
  const epoch = useRef(0); // bumped on sign-out / account change: a running cycle gives up
  const paused = useRef(false); // while the account is being deleted
  const user = useRef<string | null>(null);
  const requestRef = useRef<() => Promise<void>>(() => Promise.resolve());

  const read = useCallback((): ProgressState => {
    let now!: ProgressState;
    flushSync(() => setState((prev) => (now = prev)));
    return now;
  }, [setState]);

  // Computed outside the updater (nothing can run in between), so a failure
  // here ends the cycle instead of breaking a render.
  const update = useCallback(
    (fn: (prev: ProgressState) => ProgressState) => {
      const next = fn(read());
      flushSync(() => setState(next));
      deps.write(next);
    },
    [read, setState, deps],
  );

  const forget = useCallback(() => {
    epoch.current += 1;
    user.current = null;
    setUserId(null);
    setEmail("");
    setStatus("signed-out");
  }, []);

  const connect = useCallback((): Promise<CloudApi> => {
    api.current ??= deps.load().then(
      (client) => {
        client.onUserChange((id) => {
          if (id === user.current) return;
          if (id === null) forget();
          // Deferred: the client must not be called from inside its own callback.
          else setTimeout(() => void requestRef.current(), 0);
        });
        return client;
      },
      (err) => {
        api.current = null;
        throw err;
      },
    );
    return api.current;
  }, [deps, forget]);

  const cycle = useCallback(async () => {
    const returned = oauthReturn();
    const started = epoch.current;
    try {
      const client = await connect();
      let who;
      try {
        who = await client.getUser();
      } finally {
        if (returned.code || returned.error) {
          cleanUrl();
          if (returned.error) setNotice("signInFailed");
        }
      }
      if (started !== epoch.current) return;
      if (!who) {
        if (returned.code) setNotice("signInFailed");
        forget();
        return;
      }
      const { id } = who;
      user.current = id;
      setUserId(id);
      setEmail(who.email);
      setStatus("syncing");

      const { syncOnce } = await deps.engine();
      const host: SyncHost = {
        read,
        update,
        confirmReplace: deps.confirmReplace,
        confirmAdopt: deps.confirmAdopt,
        stillCurrent: async () => started === epoch.current && (await client.getUser())?.id === id,
      };
      const outcome = await withLock(async () => {
        const stored = deps.read();
        if (stored && isAhead(stored, read())) update(() => stored);
        return syncOnce(client, id, host);
      });
      if (started !== epoch.current) return;
      if (outcome === "declined") {
        forget();
        await client.signOut();
      } else if (outcome !== "aborted") {
        setStatus(outcome);
      }
    } catch (err) {
      if (started !== epoch.current) return;
      console.warn("dilim: sync failed", err);
      if (!user.current && !deps.hasSession()) return setStatus("signed-out");
      setStatus(navigator.onLine === false ? "offline" : "error");
    }
  }, [connect, deps, forget, read, update]);

  // One cycle at a time; a request during a run schedules one more.
  const request = useCallback((): Promise<void> => {
    if (paused.current) return Promise.resolve();
    if (running.current) {
      again.current = true;
      return running.current;
    }
    running.current = (async () => {
      do {
        again.current = false;
        await cycle();
      } while (again.current && !paused.current);
    })().finally(() => {
      running.current = null;
    });
    return running.current;
  }, [cycle]);

  useEffect(() => {
    requestRef.current = request;
  }, [request]);

  // Boot, and the retry / flush triggers. Nothing is loaded without a session.
  useEffect(() => {
    const trigger = () => {
      if (user.current || deps.hasSession()) void request();
    };
    const returned = oauthReturn();
    if (returned.code || returned.error) void request();
    else trigger();
    document.addEventListener("visibilitychange", trigger);
    window.addEventListener("online", trigger);
    return () => {
      document.removeEventListener("visibilitychange", trigger);
      window.removeEventListener("online", trigger);
    };
  }, [deps, request]);

  // Once linked, tabs follow each other's writes: two tabs pushing the same
  // unsynced change from separate copies would count it twice.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== PROGRESS_KEY || !e.newValue) return;
      let value: unknown;
      try {
        value = JSON.parse(e.newValue);
      } catch {
        return;
      }
      const other = parseProgress(value);
      if (!other) return;
      setState((prev) => {
        if (!prev.cloud && !other.cloud) return prev;
        if (other.schemaVersion > prev.schemaVersion || sameValue(prev, other)) return prev;
        return other;
      });
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [setState]);

  // Upload a little after the content changes (hearts and settings do not count).
  const content = useMemo(() => (userId ? JSON.stringify(toContent(state)) : ""), [state, userId]);
  const base = state.cloud?.base;
  const dirty = useMemo(() => !!content && !(base && sameValue(JSON.parse(content), base)), [content, base]);
  useEffect(() => {
    if (!dirty) return;
    const timer = setTimeout(() => void request(), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [dirty, content, request]);

  const signIn = useCallback(async () => {
    setNotice(null);
    try {
      await (await connect()).signIn(); // leaves the page
    } catch (err) {
      console.warn("dilim: sign-in failed", err);
      setNotice("signInFailed");
    }
  }, [connect]);

  const signOut = useCallback(async () => {
    forget();
    try {
      await (await connect()).signOut();
    } catch (err) {
      console.warn("dilim: sign-out failed", err);
    }
  }, [connect, forget]);

  const deleteAccount = useCallback(async () => {
    setNotice(null);
    paused.current = true;
    epoch.current += 1;
    try {
      await running.current;
      await (await connect()).deleteAccount();
      forget();
      update((prev) => {
        const next = { ...prev };
        delete next.cloud;
        return next;
      });
    } catch (err) {
      console.warn("dilim: account deletion failed", err);
      setNotice("deleteFailed");
      setStatus(navigator.onLine === false ? "offline" : "error");
    } finally {
      paused.current = false;
    }
  }, [connect, forget, update]);

  const call = useCallback(async (fn: string, args?: object) => (await connect()).call(fn, args), [connect]);

  const dismissNotice = useCallback(() => setNotice(null), []);

  return useMemo(
    () => ({
      status,
      signedIn: status !== "signed-out",
      email,
      notice,
      signIn,
      signOut,
      deleteAccount,
      syncNow: request,
      call,
      dismissNotice,
    }),
    [status, email, notice, signIn, signOut, deleteAccount, request, call, dismissNotice],
  );
}

// Stand-in for builds without cloud keys.
export function useNoCloud(): CloudSync | null {
  return null;
}
