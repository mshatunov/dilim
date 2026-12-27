import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  speak,
  stopSpeaking,
  audioEnabled,
  ttsAvailable,
  ttsAvailableSnapshot,
  audioPackInfo,
  audioPackSupported,
  downloadAudioPack,
  resetAudioPlayback,
} from "./audio";
import { audioManifest } from "./audioManifest";
import { prefs } from "./prefs";

// A real manifest hit (from the committed u1 sample) and a guaranteed miss.
const HIT_TEXT = Object.keys(audioManifest)[0];
const HIT_URL = audioManifest[HIT_TEXT];
const MISS_TEXT = "definitely not a course string at all";

// Minimal fake <audio> element capturing what speak() sets on the manifest path.
type FakeAudio = {
  src: string;
  playbackRate: number;
  preservesPitch?: boolean;
  paused: boolean;
  currentTime: number;
  play: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
};
let lastAudio: FakeAudio | null = null;
function installAudio(playImpl?: () => Promise<void>) {
  lastAudio = null;
  (globalThis as unknown as { Audio: unknown }).Audio = class {
    src = "";
    playbackRate = 1;
    preservesPitch: boolean | undefined;
    paused = true;
    currentTime = 0;
    play = vi.fn(playImpl ?? (() => Promise.resolve()));
    pause = vi.fn();
    constructor() {
      lastAudio = this as unknown as FakeAudio;
    }
  };
}

describe("speak() respects prefs + availability", () => {
  const realSS = (globalThis as unknown as { speechSynthesis?: unknown }).speechSynthesis;
  let spy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    spy = vi.fn();
    // jsdom has no speechSynthesis — stub a minimal one
    (window as unknown as { speechSynthesis: unknown }).speechSynthesis = {
      speak: spy,
      cancel: vi.fn(),
      getVoices: () => [],
      addEventListener: vi.fn(),
    };
    (globalThis as unknown as { SpeechSynthesisUtterance: unknown }).SpeechSynthesisUtterance =
      class {
        lang = "";
        rate = 1;
        voice = null;
        text: string;
        constructor(text: string) {
          this.text = text;
        }
      };
    prefs.soundEnabled = true;
  });
  afterEach(() => {
    (window as unknown as { speechSynthesis?: unknown }).speechSynthesis = realSS;
    prefs.soundEnabled = true;
  });

  it("speaks when sound is on", () => {
    speak("salam");
    expect(spy).toHaveBeenCalled();
  });

  it("is a no-op when sound is off", () => {
    prefs.soundEnabled = false;
    speak("salam");
    expect(spy).not.toHaveBeenCalled();
  });

  it("is a no-op for empty text", () => {
    speak("");
    expect(spy).not.toHaveBeenCalled();
  });

  it("honours a slow rate", () => {
    speak("salam", 0.6);
    expect(spy).toHaveBeenCalled();
    const u = spy.mock.calls[0][0] as { rate: number };
    expect(u.rate).toBe(0.6);
  });
});

describe("audioEnabled() reflects TTS availability AND the sound pref", () => {
  const realSS = (globalThis as unknown as { speechSynthesis?: unknown }).speechSynthesis;

  beforeEach(() => {
    (window as unknown as { speechSynthesis: unknown }).speechSynthesis = {
      speak: vi.fn(),
      cancel: vi.fn(),
      getVoices: () => [],
      addEventListener: vi.fn(),
    };
    prefs.soundEnabled = true;
  });
  afterEach(() => {
    (window as unknown as { speechSynthesis?: unknown }).speechSynthesis = realSS;
    prefs.soundEnabled = true;
  });

  it("is true when TTS exists and sound is on", () => {
    expect(ttsAvailable()).toBe(true);
    expect(audioEnabled()).toBe(true);
  });

  it("is false when sound is off, even though TTS exists", () => {
    prefs.soundEnabled = false;
    expect(ttsAvailable()).toBe(true);
    expect(audioEnabled()).toBe(false);
  });
});

describe("stopSpeaking() cancels in-flight speech when available", () => {
  const realSS = (globalThis as unknown as { speechSynthesis?: unknown }).speechSynthesis;
  let cancel: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    cancel = vi.fn();
    (window as unknown as { speechSynthesis: unknown }).speechSynthesis = {
      speak: vi.fn(),
      cancel,
      getVoices: () => [],
      addEventListener: vi.fn(),
    };
  });
  afterEach(() => {
    (window as unknown as { speechSynthesis?: unknown }).speechSynthesis = realSS;
  });

  it("calls speechSynthesis.cancel()", () => {
    stopSpeaking();
    expect(cancel).toHaveBeenCalled();
  });

  it("does not throw when speechSynthesis is absent", () => {
    (window as unknown as { speechSynthesis?: unknown }).speechSynthesis = undefined;
    expect(() => stopSpeaking()).not.toThrow();
  });
});

describe("voice snapshot reflects the loaded voice list", () => {
  const realSS = (globalThis as unknown as { speechSynthesis?: unknown }).speechSynthesis;

  beforeEach(() => {
    (globalThis as unknown as { SpeechSynthesisUtterance: unknown }).SpeechSynthesisUtterance =
      class {
        lang = "";
        rate = 1;
        voice = null;
        text: string;
        constructor(text: string) {
          this.text = text;
        }
      };
    prefs.soundEnabled = true;
  });
  afterEach(() => {
    (window as unknown as { speechSynthesis?: unknown }).speechSynthesis = realSS;
    prefs.soundEnabled = true;
  });

  it("becomes true once getVoices() reports a voice (lazy cache fill)", () => {
    // Stub a synth whose getVoices() returns a voice; the lazy currentVoices()
    // path (triggered by speak) caches it and ttsAvailableSnapshot flips true.
    (window as unknown as { speechSynthesis: unknown }).speechSynthesis = {
      speak: vi.fn(),
      cancel: vi.fn(),
      getVoices: () => [{ lang: "az-AZ", name: "Test AZ", voice: null }],
      addEventListener: vi.fn(),
    };
    speak("salam");
    expect(ttsAvailableSnapshot()).toBe(true);
  });
});

describe("speak() prefers a prerecorded manifest clip over TTS", () => {
  const realSS = (globalThis as unknown as { speechSynthesis?: unknown }).speechSynthesis;
  const realAudio = (globalThis as unknown as { Audio?: unknown }).Audio;
  let ttsSpeak: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    ttsSpeak = vi.fn();
    (window as unknown as { speechSynthesis: unknown }).speechSynthesis = {
      speak: ttsSpeak,
      cancel: vi.fn(),
      getVoices: () => [{ lang: "az-AZ", name: "AZ", voice: null }],
      addEventListener: vi.fn(),
    };
    (globalThis as unknown as { SpeechSynthesisUtterance: unknown }).SpeechSynthesisUtterance =
      class {
        lang = "";
        rate = 1;
        volume = 1;
        voice = null;
        text: string;
        constructor(text: string) {
          this.text = text;
        }
      };
    prefs.soundEnabled = true;
    installAudio();
    resetAudioPlayback(); // isolate the module's <audio> singleton per test
  });
  afterEach(() => {
    (window as unknown as { speechSynthesis?: unknown }).speechSynthesis = realSS;
    (globalThis as unknown as { Audio?: unknown }).Audio = realAudio;
    resetAudioPlayback();
    prefs.soundEnabled = true;
  });

  it("on a manifest HIT plays the <audio> clip; any TTS enqueued is muted (inaudible)", () => {
    speak(HIT_TEXT);
    expect(lastAudio).not.toBeNull();
    expect(lastAudio!.src).toBe(HIT_URL);
    expect(lastAudio!.play).toHaveBeenCalled();
    // A muted (volume 0) utterance is enqueued as a scheduler nudge for the
    // keyboard select→Enter flow (see audio.ts). It MUST be inaudible — the learner
    // hears only the native clip, never TTS, for a covered word. If TTS is present
    // the utterance is enqueued at volume 0; the clip is always the audible source.
    expect(ttsSpeak).toHaveBeenCalledTimes(1);
    const u = ttsSpeak.mock.calls[0][0] as { volume: number };
    expect(u.volume).toBe(0);
  });

  it("maps the slow rate onto playbackRate 0.65 (pitch preserved), normal onto 1", () => {
    speak(HIT_TEXT, 0.6);
    expect(lastAudio!.playbackRate).toBe(0.65);
    expect(lastAudio!.preservesPitch).toBe(true);
    // The <audio> element is reused across taps, so a subsequent normal-rate play
    // simply updates playbackRate on the same element back to 1.
    speak(HIT_TEXT, 0.9);
    expect(lastAudio!.playbackRate).toBe(1);
  });

  it("on a manifest MISS falls back to the TTS chain (no <audio> created)", () => {
    speak(MISS_TEXT);
    expect(lastAudio).toBeNull();
    expect(ttsSpeak).toHaveBeenCalled();
  });

  it("respects sound-off on BOTH paths (no clip, no TTS)", () => {
    prefs.soundEnabled = false;
    speak(HIT_TEXT);
    speak(MISS_TEXT);
    expect(lastAudio).toBeNull();
    expect(ttsSpeak).not.toHaveBeenCalled();
  });

  it("never produces AUDIBLE double audio when clip play() rejects (autoplay/decoder)", () => {
    installAudio(() => Promise.reject(new Error("NotAllowedError")));
    speak(HIT_TEXT);
    expect(lastAudio!.play).toHaveBeenCalled();
    // The clip path committed (haveClip true), so any enqueued utterance is muted:
    // even if the clip's play() rejects, we don't fall back to audible TTS — the
    // nudge utterance stays at volume 0, so there's never audible double audio.
    if (ttsSpeak.mock.calls.length > 0) {
      const u = ttsSpeak.mock.calls[0][0] as { volume: number };
      expect(u.volume).toBe(0);
    }
  });

  it("falls back to TTS when the clip path is unavailable (no Audio ctor)", () => {
    (globalThis as unknown as { Audio?: unknown }).Audio = undefined;
    speak(HIT_TEXT);
    expect(ttsSpeak).toHaveBeenCalled();
  });
});

describe("offline audio pack", () => {
  const realCaches = (globalThis as unknown as { caches?: unknown }).caches;
  const realFetch = globalThis.fetch;
  afterEach(() => {
    (globalThis as unknown as { caches?: unknown }).caches = realCaches;
    globalThis.fetch = realFetch;
  });

  it("audioPackInfo reports the unique clip count and a positive byte estimate", () => {
    const info = audioPackInfo();
    const uniqueClips = new Set(Object.values(audioManifest)).size;
    expect(info.count).toBe(uniqueClips);
    expect(info.approxBytes).toBeGreaterThan(0);
  });

  it("audioPackSupported is true only when caches + fetch + a manifest exist", () => {
    (globalThis as unknown as { caches?: unknown }).caches = {};
    globalThis.fetch = vi.fn() as unknown as typeof fetch;
    expect(audioPackSupported()).toBe(true);
    (globalThis as unknown as { caches?: unknown }).caches = undefined;
    expect(audioPackSupported()).toBe(false);
  });

  it("downloadAudioPack fetches every clip and reports terminal progress", async () => {
    (globalThis as unknown as { caches?: unknown }).caches = {};
    const fetchMock = vi.fn(() => Promise.resolve({ ok: true } as Response));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const seen: Array<[number, number]> = [];
    const res = await downloadAudioPack((done, total) => seen.push([done, total]));
    const uniqueClips = new Set(Object.values(audioManifest)).size;
    expect(res.total).toBe(uniqueClips);
    expect(res.ok).toBe(uniqueClips);
    expect(res.failed).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(uniqueClips);
    // Final progress callback reports done === total.
    expect(seen[seen.length - 1]).toEqual([uniqueClips, uniqueClips]);
  });

  it("is error-tolerant: a rejected/non-ok fetch is counted, never thrown", async () => {
    (globalThis as unknown as { caches?: unknown }).caches = {};
    let n = 0;
    globalThis.fetch = vi.fn(() => {
      n++;
      if (n % 2 === 0) return Promise.reject(new Error("offline"));
      return Promise.resolve({ ok: false, status: 404 } as Response);
    }) as unknown as typeof fetch;
    const res = await downloadAudioPack();
    expect(res.ok).toBe(0);
    expect(res.failed).toBe(res.total);
  });
});
