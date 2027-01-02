// config.ts — build-time contact and telemetry settings shared by the UI.
// The iOS build (`--mode ios`) has no default address: hello@dilim.app has no mailbox
// yet, and a dead contact in a store app is worse than none.
const env = import.meta.env;
const IOS = env.MODE === "ios";
// GitHub Pages build (`--mode pages`): same no-dead-contact and no-silent-clips rules.
export const PAGES: boolean = env.MODE === "pages";

export const FEEDBACK_EMAIL: string = env.VITE_FEEDBACK_EMAIL || (IOS || PAGES ? "" : "hello@dilim.app");
// Optional Google sign-in and progress sync: true only when both Supabase keys are
// set and the build is not for iOS (Google refuses OAuth inside a web view).
// A build-time literal (see vite.config.ts), so unset keys drop every cloud path.
export const CLOUD: boolean = __CLOUD__;

// The same keys carry feedback and the anonymous counters.
export const FEEDBACK_AVAILABLE: boolean = CLOUD || !!FEEDBACK_EMAIL;
export const TELEMETRY_CONFIGURED: boolean = CLOUD;
