// audio.ts — audio playback for the learner. Preference order (WF05):
//   1) a prerecorded az-AZ neural-voice clip (real Azerbaijani phonemes) via an
//      <audio> element, when the exact AZ string is in the generated manifest;
//   2) Web Speech TTS wanting az-AZ, else Turkish (tr-TR/tr) as a phoneme-close
//      fallback;
//   3) silent no-op.
// The manifest path exists because browser TTS usually has no az-AZ voice and
// silently falls back to Turkish, which mispronounces ə and stress — the single
// biggest pedagogical defect. speak()/stopSpeaking() keep their signatures so no
// call site changes; the manifest is consulted first inside speak().
import { PAGES } from "../lib/config";
import { prefs } from "./prefs";
import { t } from "./i18n";
import { AUDIO_COVERAGE, audioClip, audioManifest } from "./audioManifest";
import { isNative } from "../lib/native";
let voices: SpeechSynthesisVoice[] = [];

// The committed "sample" clips are silent placeholders. The iOS app does not ship them
// and uses the system voice until the corpus is generated ("full").
const clipsUsable = () => AUDIO_COVERAGE === "full" || !(isNative() || PAGES);

// React (and any other consumer) can subscribe to voice-list changes so a
// Speaker button re-renders the instant voices load. getVoices() is empty
// synchronously on Chromium at startup and fills asynchronously, so the first
// taps race the voice list; notifying subscribers closes that window.
const listeners = new Set<() => void>();

function setVoices(v: SpeechSynthesisVoice[]): void {
  voices = v;
  listeners.forEach((l) => l());
}

// Lazily read getVoices() at call time and cache it once non-empty. On Chromium
// getVoices() is empty synchronously at startup and fills asynchronously, so a
// single early snapshot races with the first taps; re-reading on demand closes
// the window. The voiceschanged listener (armed without `once`) refreshes the
// cache for later voice-list waves too.
function currentVoices(): SpeechSynthesisVoice[] {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return voices;
  if (!voices.length) {
    const fresh = window.speechSynthesis.getVoices();
    if (fresh.length) setVoices(fresh);
  }
  return voices;
}

function refresh() {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  setVoices(window.speechSynthesis.getVoices());
  // Re-arm on every voiceschanged (no `once`) so later voice-list waves refresh
  // the cache and notify subscribers — not just the first population.
  window.speechSynthesis.addEventListener("voiceschanged", () => {
    setVoices(window.speechSynthesis.getVoices());
  });
  // iOS often starts with an empty list and never fires voiceschanged, which left every
  // speaker greyed out: ask again for a while, and on each tap until voices appear.
  let tries = 0;
  const poll = setInterval(() => {
    if (currentVoices().length || ++tries >= 40) clearInterval(poll);
  }, 250);
  const onTap = () => {
    if (currentVoices().length) window.removeEventListener("pointerdown", onTap, true);
  };
  window.addEventListener("pointerdown", onTap, true);
}
refresh();

export function ttsAvailable(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

// Voice-aware snapshot for useSyncExternalStore: true only once at least one
// voice can actually speak (the API existing is not enough — some environments
// expose speechSynthesis with a permanently empty getVoices()).
export function ttsAvailableSnapshot(): boolean {
  return voices.length > 0 || (isIos() && ttsAvailable());
}

// An installed web app on iPhone can keep the voice list empty for good although the
// system still speaks when given a language, so an empty list there proves nothing.
function isIos(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

// Subscribe to voice-list changes. Returns an unsubscribe fn. Pair with
// ttsAvailableSnapshot() in useSyncExternalStore so the Speaker button flips
// correct the instant voices load.
export function subscribeVoices(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

// True only when TTS exists AND the user has sound enabled — the affordance a
// Speaker button should reflect (muting sound must visibly disable it, not just
// silently no-op speak()).
export function audioEnabled(): boolean {
  return ttsAvailable() && prefs.soundEnabled;
}

const WANT = "az-AZ";
const FALLBACKS = ["tr-TR", "tr"] as const;

// The single <audio> element the manifest path reuses, so a new tap replaces the
// previous clip instead of overlapping (mirrors the TTS cancel-then-speak model).
// Lazily created on first use; absent in SSR/tests without an Audio constructor.
let clipEl: HTMLAudioElement | null = null;

// Drop the cached <audio> element so the next play constructs a fresh one. Used
// by tests to isolate the module singleton between cases; harmless in prod.
export function resetAudioPlayback(): void {
  stopClip();
  clipEl = null;
}

function stopClip(): void {
  if (!clipEl) return;
  try {
    clipEl.pause();
    clipEl.currentTime = 0;
  } catch {
    /* ignore */
  }
}

// Play a prerecorded clip. Returns true when the clip path was taken (a valid
// <audio> element exists and play() was invoked), false to fall through to audible
// Web Speech. The rate arg is the same TTS rate the app already passes: the normal
// teaching pace (~0.9) maps to natural playbackRate 1, and the turtle's slow rate
// (<0.9) maps to 0.65 with pitch preserved so the vowels stay recognizable. A true
// return means speak() treats the clip as the audible source (any TTS it still
// enqueues is muted); play() may reject async (autoplay/decode) but the clip
// usually plays on a real user tap, so we don't fall back to audible TTS.
function playClip(url: string, rate: number): boolean {
  if (typeof Audio === "undefined") return false;
  try {
    if (!clipEl) clipEl = new Audio();
    const el = clipEl as HTMLAudioElement & { preservesPitch?: boolean };
    stopClip();
    el.src = url;
    el.playbackRate = rate < 0.9 ? 0.65 : 1;
    // Keep pitch natural when slowed (Chromium/Safari spellings both set).
    el.preservesPitch = true;
    (el as unknown as { mozPreservesPitch?: boolean }).mozPreservesPitch = true;
    (el as unknown as { webkitPreservesPitch?: boolean }).webkitPreservesPitch = true;
    // play() returns a Promise on modern engines but `undefined` on older Safari/
    // WebViews (and jsdom) — guard the .catch so a void return doesn't throw and
    // wrongly fall through to TTS. Rejections (autoplay/decoder) are swallowed.
    const p = el.play() as Promise<void> | undefined;
    if (p && typeof p.catch === "function") p.catch(() => {});
    return true;
  } catch {
    return false;
  }
}

export function speak(text: string, rate = 0.9): void {
  if (!text || !prefs.soundEnabled) return;
  // Prefer a real az-AZ recording when one exists for this exact string.
  const clip = clipsUsable() ? audioClip(text) : undefined;
  const haveClip = !!clip && playClip(clip, rate);
  // Otherwise fall back to Web Speech (az → tr → silent). When a clip DID play we
  // still enter this block, but the utterance is muted (volume 0) — see the note
  // on `u.volume` below for why we enqueue an inaudible utterance rather than
  // returning early.
  if (!ttsAvailable()) return;
  try {
    const ss = window.speechSynthesis;
    const fire = () => {
      const v =
        voices.find((x) => x.lang === WANT) ||
        voices.find((x) => x.lang?.toLowerCase().startsWith("az")) ||
        voices.find((x) => (FALLBACKS as readonly string[]).includes(x.lang)) ||
        voices.find((x) => x.lang?.toLowerCase().startsWith("tr")) ||
        null;
      const u = new SpeechSynthesisUtterance(text);
      // No list to choose from on iOS: ask for Turkish, which it has, not Azerbaijani.
      u.lang = v ? v.lang : isIos() && !voices.length ? FALLBACKS[0] : WANT;
      if (v) u.voice = v;
      u.rate = rate;
      // When a native recording is already playing, keep this utterance SILENT
      // (volume 0) so ONLY the clip is audible — the learner never hears TTS for a
      // covered word. We still enqueue it because Chromium's synchronous
      // speechSynthesis.speak() is a scheduler nudge the keyboard flow relies on:
      // the choice-select handlers report the answer "ready" and an immediately
      // following Enter reads that flag; without the nudge the flag's React commit
      // can lose the race and the Enter is dropped. The proper fix is in the
      // (non-owned) LessonPlayer/ExerciseView select→Enter path; this keeps audio
      // correct without regressing that flow. See reports/WF05 follow-ups.
      u.volume = haveClip ? 0 : 1;
      ss.speak(u);
    };
    // Resolve voices as late as possible to dodge the empty-getVoices() race.
    currentVoices();
    // Chromium can drop an utterance if cancel() and speak() run in the same
    // tick. Only cancel when something is actually playing/queued, and when we
    // do, defer the new utterance to the next macrotask.
    if (ss.speaking || ss.pending) {
      ss.cancel();
      setTimeout(fire, 0);
    } else {
      fire();
    }
  } catch {
    /* ignore */
  }
}

export function stopSpeaking(): void {
  stopClip();
  if (!ttsAvailable()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    /* ignore */
  }
}

export function describeVoice(): string {
  // Prefer to report the real recordings when the manifest ships clips — that's
  // the audio the learner actually hears for covered strings, regardless of
  // whether the browser also has a TTS voice.
  if (clipsUsable() && Object.keys(audioManifest).length > 0) return t("av_nativeAudio");
  if (!ttsAvailable()) return t("av_notSupported");
  const v =
    currentVoices().find((x) => x.lang?.toLowerCase().startsWith("az")) ||
    currentVoices().find((x) => x.lang?.toLowerCase().startsWith("tr"));
  if (!v) return t("av_noVoice");
  return `${t("av_browserTts")} ${v.name} (${v.lang})`;
}

/* ---------- offline audio pack (Settings "Download all audio") ---------- */
// Warm the runtime cache with every manifest clip so covered lessons have real
// audio offline. The service worker's CacheFirst /audio/ route (vite.config.ts)
// populates its cache transparently when we fetch each URL, so this stays
// decoupled from the exact cache name and works even without a SW (the browser
// HTTP cache still benefits). Fully feature-detected and error-tolerant.

// Average committed clip is ~5–12 kB; 10 kB is a safe, honest-ish estimate for
// the "~X MB" label without shipping per-file sizes. Kept deliberately coarse.
const APPROX_BYTES_PER_CLIP = 10 * 1024;

// The unique set of clip URLs (the manifest can map several strings to one clip
// only if they normalize identically; dedupe defensively regardless).
function packUrls(): string[] {
  return [...new Set(Object.values(audioManifest))];
}

export function audioPackInfo(): { count: number; approxBytes: number } {
  const count = packUrls().length;
  return { count, approxBytes: count * APPROX_BYTES_PER_CLIP };
}

// True only where we can actually cache for offline: the Cache Storage API plus
// fetch. When false the caller hides the button (the app stays fully functional;
// audio just streams on demand instead of being pre-warmed).
export function audioPackSupported(): boolean {
  if (isNative() || !clipsUsable()) return false; // clips ship inside the app, or are not shipped
  return (
    typeof caches !== "undefined" &&
    typeof fetch === "function" &&
    Object.keys(audioManifest).length > 0
  );
}

export interface AudioPackResult {
  total: number;
  ok: number;
  failed: number;
}

// Fetch every clip so the SW/browser caches it. Reports progress as each request
// settles. Individual failures (offline, 404 for a not-yet-generated clip) are
// counted, never thrown — a partial warm is still useful. Concurrency is capped
// so we don't open hundreds of parallel requests on mobile.
export async function downloadAudioPack(
  onProgress?: (done: number, total: number) => void,
): Promise<AudioPackResult> {
  const urls = packUrls();
  const total = urls.length;
  let done = 0;
  let ok = 0;
  let failed = 0;
  onProgress?.(0, total);
  if (typeof fetch !== "function") return { total, ok: 0, failed: total };

  const CONCURRENCY = 6;
  let cursor = 0;
  async function worker(): Promise<void> {
    while (cursor < urls.length) {
      const url = urls[cursor++];
      try {
        // cache:"force-cache" lets the browser reuse an already-cached response;
        // the SW route still intercepts and stores it in the /audio/ cache.
        const res = await fetch(url, { cache: "force-cache" });
        if (res.ok) ok++;
        else failed++;
      } catch {
        failed++;
      }
      done++;
      onProgress?.(done, total);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, total) }, () => worker()),
  );
  return { total, ok, failed };
}
