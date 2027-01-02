// rpc.ts: calls to the anonymous database functions. Plain fetch, so a learner without
// an account never downloads the Supabase client.
import { CLOUD } from "./config";

export interface RpcTarget {
  url: string;
  key: string;
}
export const RPC: RpcTarget | undefined = CLOUD
  ? { url: import.meta.env.VITE_SUPABASE_URL, key: import.meta.env.VITE_SUPABASE_KEY }
  : undefined;

export function rpcRequest(target: RpcTarget, fn: string, args: object): [string, RequestInit] {
  return [
    `${target.url}/rest/v1/rpc/${fn}`,
    {
      method: "POST",
      headers: { apikey: target.key, "Content-Type": "application/json" },
      body: JSON.stringify(args),
      keepalive: true, // survives closing the app
    },
  ];
}
