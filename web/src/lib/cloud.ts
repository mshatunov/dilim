// The only file that imports supabase-js. Loaded with import() and only in
// builds that have the keys (see CLOUD in config.ts).
import { createClient } from "@supabase/supabase-js";
import { isNative, NATIVE_REDIRECT, nativeAuthorize } from "./native";
import type { CloudApi, SaveResult } from "../store/syncEngine";

// Always let the learner pick the account: otherwise Google silently reuses the last one.
const queryParams = { prompt: "select_account" };

export function createCloud(): CloudApi {
  const client = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_KEY, {
    auth: { flowType: "pkce", storageKey: "dilim.auth", detectSessionInUrl: true },
  });
  const signOut = async () => {
    // `local` removes the session even when the server cannot be reached.
    await client.auth.signOut({ scope: "local" });
  };
  // iOS: the page stays where it is; the system sheet does the visit to Google.
  const signInNative = async () => {
    const { data, error } = await client.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: NATIVE_REDIRECT, skipBrowserRedirect: true, queryParams },
    });
    if (error) throw error;
    const back = await nativeAuthorize(data.url);
    if (back === null) return; // closed by the learner
    const code = new URL(back).searchParams.get("code");
    if (!code) throw new Error("sign-in returned no code");
    const exchanged = await client.auth.exchangeCodeForSession(code);
    if (exchanged.error) throw exchanged.error;
  };
  return {
    async getUser() {
      const { data, error } = await client.auth.getSession();
      if (data.session) return { id: data.session.user.id, email: data.session.user.email ?? "" };
      if (error) throw error;
      return null;
    },
    onUserChange(cb) {
      client.auth.onAuthStateChange((event, session) => {
        if (event === "SIGNED_IN" || event === "SIGNED_OUT") cb(session?.user.id ?? null);
      });
    },
    async signIn() {
      if (!navigator.onLine) throw new Error("offline");
      if (isNative()) return signInNative();
      const { error } = await client.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: location.origin + import.meta.env.BASE_URL, queryParams },
      });
      if (error) throw error;
    },
    signOut,
    async deleteAccount() {
      const { error } = await client.rpc("delete_account");
      if (error) throw error;
      await signOut();
    },
    async pull() {
      const { data, error } = await client.from("progress").select("data, revision").maybeSingle();
      if (error) throw error;
      return data as { data: unknown; revision: number } | null;
    },
    async push(content, expectedRevision) {
      const { data, error } = await client.rpc("save_progress", { p_data: content, p_expected_revision: expectedRevision });
      if (error) throw error;
      const row = (Array.isArray(data) ? data[0] : data) as SaveResult | undefined;
      if (!row) throw new Error("save_progress returned no row");
      return { saved: row.saved, revision: Number(row.revision), data: row.data };
    },
    async call(fn, args) {
      const { data, error } = await client.rpc(fn, args);
      if (error) throw error;
      return data;
    },
  };
}
