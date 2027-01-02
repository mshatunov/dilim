// useCloudSync against an in-memory backend with the same revision semantics as
// save_progress. Each "device" has its own storage; tabs can share one.
import { act, renderHook, waitFor } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCloudSync, type CloudDeps } from "./useCloudSync";
import type { CloudApi, CloudUser, SaveResult } from "./syncEngine";
import { parseProgress, resetState } from "./storage";
import { completeLesson, freshState } from "../domain/progress";
import type { ProgressState } from "../domain/types";

type Data = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

// jsonb does not keep key order.
const jsonb = (v: unknown): unknown =>
  JSON.parse(JSON.stringify(v), (_k, x) =>
    x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort().reverse()) : x,
  );

class Backend {
  rows = new Map<string, { data: Data; revision: number }>();
  writes = 0;
  row(user = "u1") {
    return this.rows.get(user);
  }
  save(user: string, data: unknown, expected: number): SaveResult {
    const cur = this.rows.get(user);
    if ((cur?.revision ?? 0) !== expected) {
      return { saved: false, revision: cur?.revision ?? 0, data: cur ? jsonb(cur.data) : null };
    }
    const next = { data: jsonb(data) as Data, revision: expected + 1 };
    this.rows.set(user, next);
    this.writes += 1;
    return { saved: true, revision: next.revision, data: jsonb(next.data) };
  }
}

class Client implements CloudApi {
  user: CloudUser | null = { id: "u1", email: "one@example.test" };
  offline = false;
  loseReply = false; // the push lands, the answer never arrives
  dropRequest = false; // the push never reaches the server
  beforePush: (() => void | Promise<void>) | null = null;
  pushes = 0;
  backend: Backend;
  private listener: (id: string | null) => void = () => {};
  constructor(backend: Backend) {
    this.backend = backend;
  }
  private net() {
    if (this.offline) throw new TypeError("Failed to fetch");
  }
  getUser = async () => this.user;
  onUserChange(cb: (id: string | null) => void) {
    this.listener = cb;
  }
  emit(id: string | null) {
    this.listener(id);
  }
  signIn = vi.fn(async () => {});
  signOut = vi.fn(async () => {
    this.user = null;
    this.listener(null);
  });
  deleteAccount = async () => {
    this.net();
    this.backend.rows.delete(this.user!.id);
    await this.signOut();
  };
  pull = async () => {
    this.net();
    const row = this.backend.row(this.user!.id);
    return row ? { data: jsonb(row.data), revision: row.revision } : null;
  };
  call = async () => null;
  push = async (data: unknown, expected: number) => {
    this.net();
    const before = this.beforePush;
    this.beforePush = null;
    await before?.();
    this.pushes += 1;
    if (this.dropRequest) {
      this.dropRequest = false;
      throw new TypeError("Failed to fetch");
    }
    const result = this.backend.save(this.user!.id, data, expected);
    if (this.loseReply) {
      this.loseReply = false;
      throw new TypeError("Failed to fetch");
    }
    return result;
  };
}

interface Disk {
  blob: string | null;
}

function device(backend: Backend, initial: ProgressState = started(), disk: Disk = { blob: null }) {
  const client = new Client(backend);
  const confirmReplace = vi.fn(() => true);
  const confirmAdopt = vi.fn(() => true);
  const load = vi.fn(async () => client as CloudApi);
  const deps: CloudDeps = {
    load,
    engine: () => import("./syncEngine"),
    hasSession: () => client.user !== null,
    read: () => (disk.blob ? parseProgress(JSON.parse(disk.blob)) : null),
    write: (s) => {
      disk.blob = JSON.stringify(s);
      return true;
    },
    confirmReplace,
    confirmAdopt,
  };
  const hook = renderHook(() => {
    const [state, setState] = useState(initial);
    useEffect(() => {
      deps.write(state);
    }, [state]);
    const cloud = useCloudSync(state, setState, deps);
    return { state, setState, cloud };
  });
  const api = {
    client,
    disk,
    load,
    confirmReplace,
    confirmAdopt,
    get state() {
      return hook.result.current.state;
    },
    get cloud() {
      return hook.result.current.cloud;
    },
    sync: () => act(() => hook.result.current.cloud.syncNow()),
    commit(fn: (s: ProgressState) => void) {
      act(() => {
        hook.result.current.setState((prev) => {
          const draft = structuredClone(prev);
          fn(draft);
          return draft;
        });
      });
    },
    play(lesson: string) {
      api.commit((s) => void completeLesson(s, lesson));
    },
    reset() {
      act(() => hook.result.current.setState((prev) => resetState(prev, hook.result.current.cloud.signedIn)));
    },
    // Wait for the sync that starts on boot.
    async ready() {
      await act(() => hook.result.current.cloud.syncNow());
      return api;
    },
  };
  return api;
}

function started(): ProgressState {
  const s = freshState();
  s.onboarded = true;
  return s;
}

const lessons = (s: { completedLessons?: unknown }) => s.completedLessons;

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  history.replaceState(null, "", "/");
});

describe("useCloudSync", () => {
  it("loads nothing without a session", async () => {
    const load = vi.fn();
    renderHook(() => useCloudSync(started(), () => {}, { ...({} as CloudDeps), load, hasSession: () => false }));
    act(() => void window.dispatchEvent(new Event("online")));
    expect(load).not.toHaveBeenCalled();
  });

  it("uploads content without device-local fields", async () => {
    const backend = new Backend();
    const d = device(backend);
    d.play("a");
    await d.ready();
    expect(d.cloud.status).toBe("synced");
    expect(d.cloud.email).toBe("one@example.test");
    const data = backend.row()!.data;
    expect(data.completedLessons).toEqual({ a: 1 });
    expect(data.fromLang).toBe(d.state.fromLang);
    for (const k of ["cloud", "tz", "theme", "settings", "hearts", "tutorialSeen"]) expect(data).not.toHaveProperty(k);
    expect(d.state.cloud).toMatchObject({ userId: "u1", revision: backend.row()!.revision });
    expect(d.state.cloud!.pending).toBeUndefined();
    expect(JSON.parse(d.disk.blob!).cloud.userId).toBe("u1");
  });

  it("does not write when nothing changed", async () => {
    const backend = new Backend();
    const a = await device(backend).ready();
    const writes = backend.writes;
    await a.sync();
    await a.sync();
    expect(backend.writes).toBe(writes);
  });

  it("gives a new device the account", async () => {
    const backend = new Backend();
    const first = device(backend, { ...started(), fromLang: "ru" });
    first.play("a");
    await first.ready();
    const second = await device(backend, { ...freshState(), fromLang: "en", theme: "dark" }).ready();
    expect(lessons(second.state)).toEqual({ a: 1 });
    expect(second.state.onboarded).toBe(true);
    expect(second.state.fromLang).toBe("ru");
    expect(second.state.theme).toBe("dark");
  });

  it("ends with both lessons and XP counted once on two devices", async () => {
    const backend = new Backend();
    const a = await device(backend).ready();
    const b = await device(backend, freshState()).ready();
    a.client.offline = b.client.offline = true;
    a.play("a");
    b.play("b");
    await a.sync();
    expect(a.cloud.status).toBe("error");
    a.client.offline = b.client.offline = false;
    await a.sync();
    await b.sync();
    await a.sync();
    await b.sync();
    for (const s of [a.state, b.state, backend.row()!.data as ProgressState]) {
      expect(lessons(s)).toEqual({ a: 1, b: 1 });
      expect(s.xp.total).toBe(20);
    }
  });

  it("stays local offline and catches up on the next trigger", async () => {
    const backend = new Backend();
    const d = await device(backend).ready();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    d.client.offline = true;
    d.play("a");
    await d.sync();
    expect(d.cloud.status).toBe("offline");
    expect(lessons(d.state)).toEqual({ a: 1 });
    vi.restoreAllMocks();
    d.client.offline = false;
    act(() => void window.dispatchEvent(new Event("online")));
    await waitFor(() => expect(lessons(backend.row()!.data)).toEqual({ a: 1 }));
  });

  it("merges again when someone else wrote first", async () => {
    const backend = new Backend();
    const a = await device(backend).ready();
    const b = await device(backend, freshState()).ready();
    b.play("b");
    a.play("a");
    a.client.beforePush = () => b.sync();
    await a.sync();
    expect(a.cloud.status).toBe("synced");
    expect(lessons(backend.row()!.data)).toEqual({ a: 1, b: 1 });
    expect(lessons(a.state)).toEqual({ a: 1, b: 1 });
    expect(a.state.xp.total).toBe(20);
  });

  it("keeps a change made while the request was in flight", async () => {
    const backend = new Backend();
    const a = await device(backend).ready();
    const b = await device(backend, freshState()).ready();
    b.play("b");
    await b.sync();
    a.play("a");
    a.client.beforePush = () => a.play("during");
    await a.sync();
    expect(lessons(a.state)).toEqual({ a: 1, b: 1, during: 1 });
    await a.sync();
    expect(lessons(backend.row()!.data)).toEqual({ a: 1, b: 1, during: 1 });
    expect(backend.row()!.data.xp.total).toBe(30);
    expect(a.state.xp.total).toBe(30);
  });

  it.each([
    ["nothing else happens", false, false],
    ["the device plays on", true, false],
    ["another device writes on top", true, true],
  ])("counts a push once when its reply is lost and %s", async (_name, playOn, other) => {
    const backend = new Backend();
    const a = await device(backend).ready();
    const b = await device(backend, freshState()).ready();
    b.play("b");
    await b.sync();
    a.play("a");
    a.client.loseReply = true;
    await a.sync();
    expect(a.cloud.status).toBe("error");
    expect(a.state.cloud!.pending).toHaveLength(1);
    const expected: Record<string, number> = { a: 1, b: 1 };
    if (playOn) {
      a.play("later");
      expected.later = 1;
    }
    if (other) {
      await b.sync();
      b.play("top");
      await b.sync();
      expected.top = 1;
    }
    await a.sync();
    await a.sync();
    expect(lessons(a.state)).toEqual(expected);
    expect(lessons(backend.row()!.data)).toEqual(expected);
    expect(a.state.xp.total).toBe(10 * Object.keys(expected).length);
    expect(backend.row()!.data.xp.total).toBe(a.state.xp.total);
    expect(a.state.cloud!.pending).toBeUndefined();
  });

  it("recovers a lost reply after a reload", async () => {
    const backend = new Backend();
    const a = await device(backend).ready();
    a.play("a");
    a.client.loseReply = true;
    await a.sync();
    a.play("later");
    const again = await device(backend, parseProgress(JSON.parse(a.disk.blob!))!, a.disk).ready();
    expect(lessons(again.state)).toEqual({ a: 1, later: 1 });
    expect(again.state.xp.total).toBe(20);
  });

  it("loses nothing when the push never arrived", async () => {
    const backend = new Backend();
    const a = await device(backend).ready();
    a.play("a");
    a.client.dropRequest = true;
    await a.sync();
    await a.sync();
    expect(lessons(backend.row()!.data)).toEqual({ a: 1 });
    expect(backend.row()!.data.xp.total).toBe(10);
    expect(a.state.cloud!.pending).toBeUndefined();
  });

  it("counts a change two tabs share only once", async () => {
    const backend = new Backend();
    const disk: Disk = { blob: null };
    const a = await device(backend, started(), disk).ready();
    a.client.offline = true;
    a.play("a");
    // A second tab opens now and reads the same unsynced blob.
    const b = device(backend, parseProgress(JSON.parse(disk.blob!))!, disk);
    b.client.offline = true;
    a.client.offline = false;
    await a.sync();
    b.client.offline = false;
    await b.sync();
    expect(b.state.xp.total).toBe(10);
    expect(backend.row()!.data.xp.total).toBe(10);
  });

  it("follows another tab's write once linked", async () => {
    const backend = new Backend();
    const a = await device(backend).ready();
    const b = await device(backend, freshState()).ready();
    a.play("a");
    await a.sync();
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key: "dilim.progress.v1", newValue: a.disk.blob })));
    expect(lessons(b.state)).toEqual({ a: 1 });
  });

  it("carries a reset to the account and the other device", async () => {
    const backend = new Backend();
    const a = await device(backend).ready();
    a.play("a");
    await a.sync();
    const b = await device(backend, freshState()).ready();
    a.reset();
    expect(a.state.cloud).toBeDefined();
    await a.sync();
    expect(lessons(backend.row()!.data)).toEqual({});
    expect(backend.row()!.data.xp.total).toBe(0);
    await b.sync();
    expect(lessons(b.state)).toEqual({});
    expect(b.state.xp.total).toBe(0);
  });

  it.each([
    ["at once", false],
    ["after a new lesson", true],
  ])("gives the account back when a reset was made signed out (sign-in %s)", async (_name, playOn) => {
    const backend = new Backend();
    const d = await device(backend).ready();
    d.play("a");
    await d.sync();
    await act(() => d.cloud.signOut());
    d.reset();
    expect(lessons(d.state)).toEqual({});
    const expected: Record<string, number> = { a: 1 };
    if (playOn) {
      d.commit((s) => void (s.onboarded = true));
      d.play("b");
      expected.b = 1;
    }
    d.client.user = { id: "u1", email: "one@example.test" };
    await d.sync();
    expect(d.cloud.status).toBe("synced");
    expect(lessons(backend.row()!.data)).toEqual(expected);
    expect(lessons(d.state)).toEqual(expected);
  });

  it("deletes the account, keeps local progress and writes nothing after", async () => {
    const backend = new Backend();
    const d = await device(backend).ready();
    d.play("a");
    await act(() => d.cloud.deleteAccount());
    expect(backend.row()).toBeUndefined();
    expect(d.state).not.toHaveProperty("cloud");
    expect(lessons(d.state)).toEqual({ a: 1 });
    expect(d.cloud.signedIn).toBe(false);
    await d.sync();
    expect(backend.row()).toBeUndefined();
  });

  it("waits for a running sync before deleting", async () => {
    const backend = new Backend();
    const d = await device(backend).ready();
    d.play("a");
    let release!: () => void;
    d.client.beforePush = () => new Promise<void>((r) => (release = r));
    let running!: Promise<void>;
    act(() => void (running = d.cloud.syncNow()));
    await waitFor(() => expect(release).toBeDefined());
    let deleted!: Promise<void>;
    act(() => void (deleted = d.cloud.deleteAccount()));
    await act(async () => {
      release();
      await Promise.all([running, deleted]);
    });
    expect(backend.row()).toBeUndefined();
    expect(d.state).not.toHaveProperty("cloud");
  });

  it("keeps the account when deletion fails", async () => {
    const backend = new Backend();
    const d = await device(backend).ready();
    d.client.offline = true;
    await act(() => d.cloud.deleteAccount());
    expect(d.cloud.notice).toBe("deleteFailed");
    expect(d.cloud.signedIn).toBe(true);
    expect(d.state.cloud).toBeDefined();
    expect(backend.row()).toBeDefined();
  });

  it("keeps progress and link on sign-out", async () => {
    const backend = new Backend();
    const d = await device(backend).ready();
    d.play("a");
    await act(() => d.cloud.signOut());
    expect(d.cloud.status).toBe("signed-out");
    expect(lessons(d.state)).toEqual({ a: 1 });
    expect(d.state.cloud!.userId).toBe("u1");
  });

  it("stops when the session ends elsewhere", async () => {
    const d = await device(new Backend()).ready();
    d.client.user = null;
    act(() => d.client.emit(null));
    expect(d.cloud.signedIn).toBe(false);
  });

  describe("another account on the same device", () => {
    async function setup(answer: boolean) {
      const backend = new Backend();
      const other = device(backend);
      other.client.user = { id: "u2", email: "two@example.test" };
      other.play("theirs");
      await other.ready();
      const d = await device(backend).ready();
      d.play("mine");
      await d.sync();
      d.confirmReplace.mockReturnValue(answer);
      d.client.user = { id: "u2", email: "two@example.test" };
      await d.sync();
      return { backend, d };
    }

    it("signs out and changes nothing when declined", async () => {
      const { backend, d } = await setup(false);
      expect(d.confirmReplace).toHaveBeenCalledOnce();
      expect(d.client.signOut).toHaveBeenCalled();
      expect(d.cloud.signedIn).toBe(false);
      expect(lessons(d.state)).toEqual({ mine: 1 });
      expect(d.state.cloud!.userId).toBe("u1");
      expect(lessons(backend.row("u2")!.data)).toEqual({ theirs: 1 });
    });

    it("replaces the device's progress when accepted", async () => {
      const { backend, d } = await setup(true);
      expect(lessons(d.state)).toEqual({ theirs: 1 });
      expect(d.state.cloud!.userId).toBe("u2");
      expect(d.state.xp.total).toBe(10);
      expect(lessons(backend.row("u2")!.data)).toEqual({ theirs: 1 });
      expect(lessons(backend.row("u1")!.data)).toEqual({ mine: 1 });
    });

    it.each([true, false])("never wipes the device for an empty account (add: %s)", async (add) => {
      const backend = new Backend();
      const d = await device(backend).ready();
      d.play("mine");
      await d.sync();
      d.confirmAdopt.mockReturnValue(add);
      d.client.user = { id: "u3", email: "" };
      await d.sync();
      expect(d.confirmReplace).not.toHaveBeenCalled();
      expect(lessons(d.state)).toEqual({ mine: 1 });
      expect(d.state.xp.total).toBe(10);
      expect(d.state.cloud!.userId).toBe(add ? "u3" : "u1");
      expect(d.cloud.signedIn).toBe(add);
      if (add) expect(lessons(backend.row("u3")!.data)).toEqual({ mine: 1 });
      else expect(backend.row("u3")).toBeFalsy();
    });
  });

  it("does not write over data from a newer version", async () => {
    const backend = new Backend();
    backend.rows.set("u1", { data: { ...started(), schemaVersion: 99 }, revision: 4 });
    const d = await device(backend).ready();
    d.play("a");
    await d.sync();
    expect(d.cloud.status).toBe("outdated");
    expect(d.client.pushes).toBe(0);
    expect(lessons(d.state)).toEqual({ a: 1 });
  });

  it("does not write over data it cannot read", async () => {
    const backend = new Backend();
    backend.rows.set("u1", { data: { hello: 1 }, revision: 1 });
    const d = await device(backend).ready();
    expect(d.cloud.status).toBe("error");
    expect(d.client.pushes).toBe(0);
  });

  it("uploads a little after the content changes, not after hearts", async () => {
    vi.useFakeTimers();
    const backend = new Backend();
    const d = await device(backend).ready();
    const writes = backend.writes;
    d.commit((s) => void (s.hearts.current = 1));
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(d.client.pushes).toBe(1);
    d.play("a");
    await act(() => vi.advanceTimersByTimeAsync(4_000));
    expect(backend.writes).toBe(writes);
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(backend.writes).toBe(writes + 1);
  });

  it.each([
    ["?error=access_denied&error_description=no", null],
    ["#error=access_denied", null],
    ["?code=abc&keep=1", "?keep=1"],
  ])("reports a failed OAuth return (%s) and cleans the address", async (query, rest) => {
    history.replaceState(null, "", "/" + query);
    const backend = new Backend();
    const client = new Client(backend);
    client.user = null;
    const hook = renderHook(() =>
      useCloudSync(started(), () => {}, {
        load: async () => client,
        engine: () => import("./syncEngine"),
        hasSession: () => false,
        read: () => null,
        write: () => true,
        confirmReplace: () => true,
        confirmAdopt: () => true,
      }),
    );
    await waitFor(() => expect(hook.result.current.notice).toBe("signInFailed"));
    expect(hook.result.current.status).toBe("signed-out");
    expect(location.search).toBe(rest ?? "");
    expect(location.hash).toBe("");
  });
});
