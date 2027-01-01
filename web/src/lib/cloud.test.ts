// The two ways to sign in: a page visit on the web, the system sheet on iOS.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ signInWithOAuth: vi.fn(), exchangeCodeForSession: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ auth }) }));

import { createCloud } from "./cloud";

const post = vi.fn();
type W = { webkit?: unknown };
const native = () => {
  (window as unknown as W).webkit = { messageHandlers: { dilim: { postMessage: post } } };
};

beforeEach(() => {
  post.mockReset();
  auth.signInWithOAuth.mockReset().mockResolvedValue({ data: { url: "https://x.supabase.co/auth/v1/authorize?a=1" }, error: null });
  auth.exchangeCodeForSession.mockReset().mockResolvedValue({ error: null });
});
afterEach(() => {
  delete (window as unknown as W).webkit;
});

describe("signIn", () => {
  it("leaves for Google on the web", async () => {
    await createCloud().signIn();
    expect(auth.signInWithOAuth).toHaveBeenCalledWith({
      provider: "google",
      options: { redirectTo: location.origin + "/", queryParams: { prompt: "select_account" } },
    });
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it("uses the system sheet on iOS and finishes with the returned code", async () => {
    native();
    post.mockResolvedValue("dilim://auth?code=abc");
    await createCloud().signIn();
    expect(auth.signInWithOAuth).toHaveBeenCalledWith({
      provider: "google",
      options: { redirectTo: "dilim://auth", skipBrowserRedirect: true, queryParams: { prompt: "select_account" } },
    });
    expect(post).toHaveBeenCalledWith({ type: "authorize", url: "https://x.supabase.co/auth/v1/authorize?a=1" });
    expect(auth.exchangeCodeForSession).toHaveBeenCalledWith("abc");
  });

  it("treats a closed sheet as a change of mind, not an error", async () => {
    native();
    post.mockResolvedValue(null);
    await expect(createCloud().signIn()).resolves.toBeUndefined();
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it("reports a refusal, a broken sheet and a failed exchange", async () => {
    native();
    post.mockResolvedValue("dilim://auth?error=access_denied");
    await expect(createCloud().signIn()).rejects.toThrow("no code");
    post.mockRejectedValue(new Error("sign-in failed"));
    await expect(createCloud().signIn()).rejects.toThrow("sign-in failed");
    post.mockResolvedValue("dilim://auth?code=abc");
    auth.exchangeCodeForSession.mockResolvedValue({ error: new Error("expired") });
    await expect(createCloud().signIn()).rejects.toThrow("expired");
  });
});
