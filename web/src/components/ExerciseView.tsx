import { isNative } from "../lib/native";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Exercise } from "../domain/types";
import type { Answer } from "../domain/grade";
import { gradeTyped } from "../domain/grade";
import { speak, stopSpeaking, subscribeVoices, ttsAvailableSnapshot, audioEnabled } from "../domain/audio";
import { prefs } from "../domain/prefs";
import { makeRng, shuffle, hashSeed } from "../domain/generate";
import { t } from "../domain/i18n";

type Phase = "input" | "correct" | "wrong";

// Reactive audio-availability snapshot. Subscribes to the voice list (so the
// control flips the instant voices load on Chromium) and ANDs in audioEnabled()
// (TTS present + voices + the user's sound preference), so muting sound in
// Profile visibly disables the Speaker rather than leaving a dead click.
function useAudioAvailable(): boolean {
  return useSyncExternalStore(
    subscribeVoices,
    () => ttsAvailableSnapshot() && audioEnabled(),
    () => false,
  );
}

function Speaker({ text, big = false }: { text: string; big?: boolean }) {
  const available = useAudioAvailable();
  return (
    <button
      type="button"
      disabled={!available}
      aria-label={available ? t("ev_playAudio") : t("ev_audioNa")}
      onClick={() => available && speak(text)}
      className={`btn3d shrink-0 grid place-items-center ${big ? "w-24 h-24 text-4xl rounded-3xl" : "w-13 h-13 text-2xl rounded-2xl"}`}
      style={{ background: "var(--sky-d)", boxShadow: available ? `0 ${big ? 6 : 4}px 0 0 var(--sky-d)` : "none", width: big ? 96 : 52, height: big ? 96 : 52, opacity: available ? 1 : 0.5 }}
    >
      🔊
    </button>
  );
}

// Slow-replay (🐢) — plays the same text at a reduced rate so learners can hear
// each syllable. Disabled/dimmed in lockstep with Speaker via the same snapshot.
function SlowReplay({ text, big = false }: { text: string; big?: boolean }) {
  const available = useAudioAvailable();
  return (
    <button
      type="button"
      disabled={!available}
      aria-label={t("ex_slowReplay")}
      title={t("ex_slowReplay")}
      onClick={() => available && speak(text, 0.6)}
      className={`shrink-0 grid place-items-center rounded-2xl border-2 ${big ? "text-3xl" : "text-2xl"}`}
      style={{ borderColor: "var(--line)", borderBottomWidth: 4, background: "var(--card)", width: big ? 64 : 52, height: big ? 64 : 52, opacity: available ? 1 : 0.4 }}
    >
      🐢
    </button>
  );
}

interface Props {
  ex: Exercise;
  phase: Phase;
  // submit: the tap itself is the answer, grade it without a Check button.
  onChange: (answer: Answer, ready: boolean, submit?: boolean) => void;
  forced?: { i: number; nonce: number }; // keyboard 1-4 selection signal
  onSkip?: () => void; // "can't speak now": move on without calling it a right answer
}

export function ExerciseView({ ex, phase, onChange, forced, onSkip }: Props) {
  const disabled = phase !== "input";
  switch (ex.type) {
    case "select_image":
      return <SelectImage ex={ex} disabled={disabled} phase={phase} onChange={onChange} forced={forced} />;
    case "multiple_choice":
      return <Choices ex={ex} disabled={disabled} phase={phase} onChange={onChange} kind="mc" forced={forced} />;
    case "listen_choose":
      return <Choices ex={ex} disabled={disabled} phase={phase} onChange={onChange} kind="listen" forced={forced} />;
    case "translate":
      return <WordBank ex={ex} disabled={disabled} onChange={onChange} />;
    case "arrange":
      return <WordBank ex={ex} disabled={disabled} onChange={onChange} />;
    case "match_pairs":
      return <MatchPairs ex={ex} disabled={disabled} onChange={onChange} />;
    case "type_answer":
      return <TypeAnswer ex={ex} disabled={disabled} onChange={onChange} />;
    case "speak":
      return <SpeakExercise ex={ex} disabled={disabled} onChange={onChange} onSkip={onSkip} />;
  }
}

function Instruction({ children }: { children: React.ReactNode }) {
  return <h2 className="text-base font-bold mb-2 [overflow-wrap:anywhere]" style={{ color: "var(--muted)" }}>{children}</h2>;
}

// The word or phrase being asked about: the largest text on the screen. The instruction
// above it repeats from question to question, so it stays quiet.
function Prompt({ az = false, children }: { az?: boolean; children: string }) {
  return (
    <div lang={az ? "az" : undefined} className={`min-w-0 font-display font-extrabold leading-tight [overflow-wrap:anywhere] ${children.length > 28 ? "text-2xl" : "text-[32px]"}`}>
      {children}
    </div>
  );
}

/* ---------- single-choice hook (shared by SelectImage + Choices) ---------- */
// Dedupes the selection state, the reset-on-exercise-change effect, and the
// keyboard 1-4 ("forced") bridge that SelectImage and Choices both need.
//
// The forced effect must fire ONLY on a genuinely new nonce, never on mount:
// `forced` lives above the per-exercise remount boundary in LessonPlayer, so on
// a fresh exercise it still holds the previous keypress's value. Tracking the
// last-consumed nonce in a ref (initialized to the current nonce) makes the
// mount run a no-op and prevents phantom auto-selection of later exercises.
function useSingleChoice<T>(
  exId: string,
  disabled: boolean,
  forced: { i: number; nonce: number } | undefined,
  choices: T[],
  onPick: (choice: T) => void,
) {
  const [sel, setSel] = useState<string | null>(null);
  useEffect(() => setSel(null), [exId]);
  const lastNonce = useRef(forced?.nonce);
  useEffect(() => {
    if (disabled || !forced || forced.nonce === lastNonce.current) return;
    lastNonce.current = forced.nonce;
    const c = choices[forced.i];
    if (c !== undefined) onPick(c);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [forced?.nonce]);
  return { sel, setSel };
}

/* ---------- graded tile styling (shared by SelectImage + Choices) ---------- */
// At the CHECK moment a choice tile must read its grade, not its selection: the
// chosen tile goes GREEN when it was correct / RED when wrong (fixes the old
// sky-blue-on-correct), and the actual correct tile is revealed in green so a
// wrong picker sees the right answer highlighted. Before check (phase "input")
// it's the plain sky "selected" accent. `shake` is true only for the tile that
// should oscillate a wrong-answer cue (degrades to a static outline via the
// global .anim-shake reduced-motion rule).
type TileState = { border: string; bg: string; color: string; shake: boolean };
function gradedTileState(phase: Phase, selected: boolean, isCorrectTile: boolean, inkColor: string): TileState {
  if (phase === "input") {
    return {
      border: selected ? "var(--sky)" : "var(--line)",
      bg: selected ? "var(--sky-soft)" : "var(--card)",
      color: selected ? "var(--sky-text)" : inkColor,
      shake: false,
    };
  }
  // graded: reveal the correct tile green; a selected-but-wrong tile goes red.
  if (isCorrectTile) {
    return { border: "var(--green)", bg: "var(--green-soft)", color: "var(--green-text)", shake: false };
  }
  if (selected) {
    return { border: "var(--danger)", bg: "var(--danger-soft)", color: "var(--danger-text)", shake: true };
  }
  return { border: "var(--line)", bg: "var(--card)", color: inkColor, shake: false };
}

/* ---------- select image ---------- */
function SelectImage({ ex, disabled, phase, onChange, forced }: { ex: Extract<Exercise, { type: "select_image" }>; disabled: boolean; phase: Phase; onChange: Props["onChange"]; forced?: { i: number; nonce: number } }) {
  const choose = (c: { id: string; label: string }) => {
    setSel(c.id);
    onChange(c.id, true, true); // before the sound: a stuck voice must not hold the answer
    speak(c.label);
  };
  const { sel, setSel } = useSingleChoice(ex.id, disabled, forced, ex.choices, choose);
  return (
    <div>
      <Instruction>{ex.instruction}</Instruction>
      <div className="flex items-center gap-3 mb-6 min-h-[52px]">
        <Prompt>{ex.prompt}</Prompt>
        {/* The sound names the right tile, so while labels are printed it waits for the answer. */}
        {(phase !== "input" || ex.choices.every((c) => !c.label)) && <Speaker text={ex.audio} />}
      </div>
      <div className="grid grid-cols-2 auto-rows-fr gap-3 min-h-[min(46dvh,400px)] [@media(max-height:620px)]:min-h-0">
        {ex.choices.map((c) => {
          const active = sel === c.id;
          const ts = gradedTileState(phase, active, c.id === ex.correctId, "var(--ink)");
          return (
            <button
              key={c.id}
              disabled={disabled}
              aria-pressed={active}
              onClick={() => choose(c)}
              className={`rounded-2xl border-2 p-4 [@media(max-height:620px)]:p-2 flex flex-col items-center justify-center gap-3 [@media(max-height:620px)]:gap-1 tap anim-pop ${ts.shake ? "anim-shake" : ""}`}
              style={{
                borderColor: ts.border,
                borderBottomWidth: 4,
                background: ts.bg,
              }}
            >
              <span className="text-6xl [@media(max-height:620px)]:text-4xl leading-none" aria-hidden>{c.emoji}</span>
              {/* Later units blank the AZ label (emoji+audio only) — render nothing
                  rather than an empty box so the tile collapses cleanly. */}
              {c.label && <span lang="az" className="text-lg leading-tight font-extrabold max-w-full [overflow-wrap:anywhere]" style={{ color: ts.color }}>{c.label}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- multiple choice / listen ---------- */
function Choices({ ex, disabled, phase, onChange, kind, forced }: { ex: Extract<Exercise, { type: "multiple_choice" | "listen_choose" }>; disabled: boolean; phase: Phase; onChange: Props["onChange"]; kind: "mc" | "listen"; forced?: { i: number; nonce: number } }) {
  const listenAudio = ex.type === "listen_choose" ? ex.audio : null;
  const mcAudio = ex.type === "multiple_choice" ? ex.audio : null;
  const prompt = ex.type === "multiple_choice" ? ex.prompt : "";
  const choose = (c: string) => {
    setSel(c);
    onChange(c, true, true);
    if (kind === "listen" && !readInstead) speak(c);
  };
  const { sel, setSel } = useSingleChoice(ex.id, disabled, forced, ex.choices, choose);
  // Without sound a listening task is a guess that costs a heart: ask for the meaning instead.
  const soundOn = useAudioAvailable();
  const [cantListen, setCantListen] = useState(false);
  const readInstead = kind === "listen" && ex.type === "listen_choose" && (!soundOn || cantListen);
  useEffect(() => {
    if (listenAudio) {
      const tm = setTimeout(() => speak(listenAudio), 300);
      return () => clearTimeout(tm);
    }
  }, [listenAudio]);

  return (
    <div>
      <Instruction>{readInstead ? t("ex_chooseTranslation") : ex.instruction}</Instruction>
      {readInstead && ex.type === "listen_choose" ? (
        <div className="mb-6"><Prompt>{ex.gloss}</Prompt></div>
      ) : kind === "listen" && listenAudio ? (
        <div className="my-6">
          <div className="flex items-center justify-center gap-3">
            <Speaker text={listenAudio} big />
            <SlowReplay text={listenAudio} big />
          </div>
          <button type="button" disabled={disabled} onClick={() => { stopSpeaking(); setCantListen(true); }} className="block mx-auto mt-2 px-4 min-h-[44px] text-sm font-extrabold" style={{ color: "var(--muted)" }}>
            {t("ex_cantListen")}
          </button>
        </div>
      ) : mcAudio ? (
        <div className="flex items-center gap-3 mb-6">
          <Speaker text={mcAudio} />
          <Prompt az>{prompt}</Prompt>
        </div>
      ) : (
        <div className="mb-6"><Prompt>{prompt}</Prompt></div>
      )}
      <div className="flex flex-col gap-3">
        {ex.choices.map((c, i) => {
          const active = sel === c;
          const ts = gradedTileState(phase, active, c === ex.correct, "var(--ink)");
          return (
            <button
              key={c + i}
              lang={mcAudio ? undefined : "az"}
              disabled={disabled}
              aria-pressed={active}
              onClick={() => choose(c)}
              className={`text-left text-lg leading-snug rounded-2xl border-2 px-4 py-4 [@media(max-height:620px)]:py-3 font-bold tap ${ts.shake ? "anim-shake" : ""}`}
              style={{
                borderColor: ts.border,
                borderBottomWidth: 4,
                background: ts.bg,
                color: ts.color,
              }}
            >
              {c}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- translate / arrange (word bank) ---------- */
function WordBank({ ex, disabled, onChange }: { ex: Extract<Exercise, { type: "translate" | "arrange" }>; disabled: boolean; onChange: Props["onChange"] }) {
  const tiles = useMemo(() => (ex.type === "arrange" ? ex.tiles : ex.wordBank), [ex]);
  const answerLangAz = ex.type === "arrange" || ex.answerLang === "az";
  const [chosen, setChosen] = useState<number[]>([]); // indices into tiles
  useEffect(() => setChosen([]), [ex.id]);
  const used = new Set(chosen);

  const update = (next: number[]) => {
    setChosen(next);
    onChange(next.map((i) => tiles[i]), next.length > 0);
  };
  const prompt = ex.prompt;
  const audio = "audio" in ex ? ex.audio : null;

  return (
    <div>
      <Instruction>{ex.instruction}</Instruction>
      {audio && <div className="flex items-center gap-3 mb-3">
        <Speaker text={audio} />
        {/* Slow-replay alongside the prompt audio (helps dictation: hear the AZ
            phrase syllable-by-syllable before assembling tiles). */}
        <SlowReplay text={audio} />
      </div>}
      <div className="mb-5"><Prompt>{prompt}</Prompt></div>
      <div className="min-h-14 border-b-2 flex flex-wrap gap-2 pb-2 mb-5 content-start" style={{ borderColor: "var(--line)" }}>
        {chosen.map((ti, pos) => (
          <button
            key={`${ti}-${pos}`}
            lang={answerLangAz ? "az" : undefined}
            disabled={disabled}
            // Tap a placed AZ tile to (a) remove it AND (b) replay that single
            // word — per-word audio so the learner can probe pronunciation.
            onClick={() => {
              if (answerLangAz) speak(tiles[ti]);
              update(chosen.filter((_, p) => p !== pos));
            }}
            className="rounded-xl border-2 px-3.5 py-3 min-h-[44px] min-w-[44px] font-extrabold max-w-full [overflow-wrap:anywhere] anim-pop"
            style={{ borderColor: "var(--line)", borderBottomWidth: 4, background: "var(--card)", color: "var(--ink)" }}
          >
            {tiles[ti]}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        {tiles.map((tile, i) => (
          <button
            key={i}
            lang={answerLangAz ? "az" : undefined}
            disabled={disabled || used.has(i)}
            onClick={() => {
              if (answerLangAz) speak(tile);
              update([...chosen, i]);
            }}
            className="rounded-xl border-2 px-3.5 py-3 min-h-[44px] min-w-[44px] font-extrabold max-w-full [overflow-wrap:anywhere] tap"
            style={{
              borderColor: "var(--line)",
              borderBottomWidth: 4,
              background: "var(--card)",
              color: "var(--ink)",
              opacity: used.has(i) ? 0.25 : 1,
              visibility: used.has(i) ? "hidden" : "visible",
            }}
          >
            {tile}
          </button>
        ))}
      </div>
    </div>
  );
}

/* ---------- type_answer (free-text production + AZ diacritic row) ---------- */
const AZ_DIACRITICS = ["ə", "ı", "ğ", "ş", "ç", "ö", "ü"] as const;

function TypeAnswer({ ex, disabled, onChange }: { ex: Extract<Exercise, { type: "type_answer" }>; disabled: boolean; onChange: Props["onChange"] }) {
  const [text, setText] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => setText(""), [ex.id]);

  const emit = (next: string) => {
    setText(next);
    onChange(next, next.trim() !== "");
  };
  // Insert a diacritic at the caret (or append) and keep focus in the field.
  const insert = (ch: string) => {
    const el = inputRef.current;
    if (!el) {
      emit(text + ch);
      return;
    }
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? text.length;
    const next = text.slice(0, start) + ch + text.slice(end);
    emit(next);
    requestAnimationFrame(() => {
      el.focus();
      const caret = start + ch.length;
      el.setSelectionRange(caret, caret);
    });
  };
  // Surface the forgiving-grader accent hint once the answer is a near-miss.
  const accentHint = !disabled && text.trim() !== "" && gradeTyped(ex, text).accentWarning;
  const azPrompt = ex.audio; // the AZ word being translated; play it if present

  return (
    <div>
      <Instruction>{ex.instruction}</Instruction>
      <div className="flex items-center gap-3 mb-5">
        {azPrompt && <Speaker text={azPrompt} />}
        <Prompt az={ex.direction === "az2en"}>{ex.prompt}</Prompt>
      </div>
      <input
        ref={inputRef}
        lang={ex.answerLang === "az" ? "az" : undefined}
        type="text"
        inputMode="text"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        disabled={disabled}
        value={text}
        onChange={(e) => emit(e.target.value)}
        placeholder={t("ex_typeHere")}
        aria-label={ex.instruction}
        className="w-full rounded-2xl border-2 px-4 py-3.5 text-xl font-bold outline-none"
        style={{ borderColor: "var(--line)", borderBottomWidth: 4, background: "var(--card)", color: "var(--ink)" }}
      />
      {/* AZ-only letters a non-AZ keyboard lacks, when the answer is Azerbaijani. */}
      {ex.answerLang === "az" && <div className="flex flex-wrap gap-2 mt-3">
        {AZ_DIACRITICS.map((ch) => (
          <button
            key={ch}
            type="button"
            disabled={disabled}
            aria-label={`${t("ex_typeHere")} ${ch}`}
            onClick={() => insert(ch)}
            className="rounded-xl border-2 min-h-[44px] min-w-[44px] px-3 font-extrabold transition"
            style={{ borderColor: "var(--line)", borderBottomWidth: 4, background: "var(--card)", color: "var(--ink)" }}
          >
            {ch}
          </button>
        ))}
      </div>}
      {accentHint && (
        <div className="mt-3 text-sm font-bold" style={{ color: "var(--gold-text)" }} role="status">
          {t("ex_watchAccent")}
        </div>
      )}
    </div>
  );
}

/* ---------- speak (spoken production) ---------- */
// Web Speech / MediaRecorder are progressive enhancements: where present the
// learner speaks and we grade the transcript; where absent (iOS Safari /
// Firefox) we degrade to record-playback + a 1-5 self-rating. The lesson is
// NEVER blocked — the fallback always emits a ready answer so CHECK enables.
type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: { results: { 0: { 0: { transcript: string } } } }) => void) | null;
  onerror: ((e?: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

function getSpeechRecognition(): (new () => SpeechRecognitionLike) | null {
  // iOS has no Azerbaijani recognizer: a failed recognition would leave the exercise
  // without an answer, so the app always uses record + self-rate.
  if (typeof window === "undefined" || isNative()) return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function SpeakExercise({ ex, disabled, onChange, onSkip }: { ex: Extract<Exercise, { type: "speak" }>; disabled: boolean; onChange: Props["onChange"]; onSkip?: () => void }) {
  const Recognition = useMemo(() => getSpeechRecognition(), []);
  const hasRecognition = Recognition !== null;
  const [listening, setListening] = useState(false);
  const [transcript, setTranscript] = useState<string | null>(null);
  const [skipped, setSkipped] = useState(false);
  const [micBlocked, setMicBlocked] = useState(false);
  const recRef = useRef<SpeechRecognitionLike | null>(null);

  // --- record-playback fallback state ---
  const [recording, setRecording] = useState(false);
  const [clipUrl, setClipUrl] = useState<string | null>(null);
  const [selfRate, setSelfRate] = useState<number | null>(null);
  const mediaRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);

  // Reset everything when the exercise changes; tear down any live mic/recorder.
  useEffect(() => {
    setListening(false);
    setTranscript(null);
    setSkipped(false);
    setRecording(false);
    setSelfRate(null);
    setClipUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    try {
      recRef.current?.stop();
    } catch {
      /* ignore */
    }
    return () => {
      try {
        recRef.current?.stop();
      } catch {
        /* ignore */
      }
    };
  }, [ex.id]);

  // Some browsers accept the request and never answer. Do not leave the learner waiting.
  useEffect(() => {
    if (!listening) return;
    const id = setTimeout(() => {
      try {
        recRef.current?.stop();
      } catch {
        /* ignore */
      }
      setListening(false);
    }, 8000);
    return () => clearTimeout(id);
  }, [listening]);

  const skip = () => {
    setListening(false);
    setSkipped(true);
    try {
      recRef.current?.stop();
    } catch {
      /* ignore */
    }
    if (onSkip) onSkip();
    else onChange(ex.accepted[0] ?? ex.prompt, true, true);
  };

  const startListening = () => {
    setSkipped(false);
    setMicBlocked(false);
    const R = Recognition;
    if (!R) return;
    try {
      const rec = new R();
      recRef.current = rec;
      // tr-TR is the documented fallback locale for az-AZ recognition.
      rec.lang = "az-AZ";
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = (e) => {
        const said = e.results?.[0]?.[0]?.transcript ?? "";
        setTranscript(said);
        onChange(said, true);
      };
      rec.onerror = (e) => {
        if (e?.error === "not-allowed" || e?.error === "service-not-allowed") {
          setMicBlocked(true);
          setListening(false);
          return;
        }
        // az-AZ may be unsupported on some engines — retry once in tr-TR.
        if (rec.lang === "az-AZ") {
          try {
            rec.lang = "tr-TR";
            rec.start();
            return;
          } catch {
            /* fall through */
          }
        }
        setListening(false);
      };
      rec.onend = () => setListening(false);
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
    }
  };

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      mediaRef.current = mr;
      chunksRef.current = [];
      mr.ondataavailable = (e) => e.data.size > 0 && chunksRef.current.push(e.data);
      mr.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: mr.mimeType || "audio/webm" });
        setClipUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return URL.createObjectURL(blob);
        });
        stream.getTracks().forEach((tr) => tr.stop());
      };
      mr.start();
      setMicBlocked(false);
      setRecording(true);
    } catch {
      setMicBlocked(true);
      setRecording(false);
    }
  };
  const stopRecording = () => {
    try {
      mediaRef.current?.stop();
    } catch {
      /* ignore */
    }
    setRecording(false);
  };

  const rate = (n: number) => {
    setSelfRate(n);
    // A self-rating always produces a READY answer so the lesson never blocks
    // where SpeechRecognition is missing. We map it onto the EXISTING speak
    // grader (transcript vs `accepted`) without touching grade.ts: a self-rated
    // 3+ ("I said it acceptably") emits the canonical phrase → graded correct;
    // 1-2 emits a non-matching marker → graded a miss (normal heart/re-queue
    // flow). A future F8 graded-quality hook could consume the raw 1-5 instead.
    const accepted = n >= 3 ? (ex.accepted[0] ?? ex.prompt) : `selfrate:${n}`;
    onChange(accepted, true, true);
  };

  // Playback of the learner's OWN recording is gated on the global sound pref
  // only — NOT audioEnabled(), which also requires TTS/speechSynthesis (absent
  // in exactly the environments this MediaRecorder fallback exists to serve).
  const playbackEnabled = prefs.soundEnabled;
  const hasMediaRecorder = typeof window !== "undefined" && "MediaRecorder" in window && !!navigator.mediaDevices;

  return (
    <div>
      <Instruction>{ex.instruction}</Instruction>
      <div className="flex items-center justify-center gap-3 my-6">
        <Speaker text={ex.audio} big />
        <SlowReplay text={ex.audio} big />
      </div>
      <div className="text-center text-3xl font-display font-extrabold mb-6" lang="az">{ex.prompt}</div>

      <button type="button" disabled={disabled} onClick={skip} className="block mx-auto mb-2 px-4 min-h-[44px] text-sm font-extrabold" style={{ color: "var(--muted)" }}>
        {t(skipped ? "ex_speakSkipped" : "ex_cantSpeak")}
      </button>
      {micBlocked && (
        <p role="status" className="mt-0 mb-3 text-sm font-bold text-center" style={{ color: "var(--danger-text)" }}>{t("ex_micBlocked")}</p>
      )}

      {hasRecognition ? (
        <div className="flex flex-col items-center gap-3">
          <button
            type="button"
            disabled={disabled || listening}
            onClick={startListening}
            aria-label={t("ex_tapToSpeak")}
            className="btn3d grid place-items-center rounded-full text-4xl"
            style={{ background: "var(--green)", boxShadow: "0 5px 0 0 var(--green-d)", width: 88, height: 88, opacity: disabled ? 0.5 : 1 }}
          >
            🎤
          </button>
          <div className="text-sm font-bold" style={{ color: "var(--muted)" }} role="status">
            {listening ? t("ex_listening") : transcript !== null ? transcript : t("ex_tapToSpeak")}
          </div>
        </div>
      ) : (
        // Graceful degradation: record + play back + self-rate. If even
        // MediaRecorder is missing, the self-rate row alone still unblocks.
        <div className="flex flex-col items-center gap-3">
          <div className="text-sm font-bold text-center" style={{ color: "var(--muted)" }}>{t("ex_speakNa")}</div>
          {hasMediaRecorder && (
            <div className="flex items-center gap-3">
              <button
                type="button"
                disabled={disabled}
                onClick={recording ? stopRecording : startRecording}
                aria-label={t("ex_tapToSpeak")}
                className="btn3d grid place-items-center rounded-full text-3xl"
                style={{ background: recording ? "var(--danger)" : "var(--green)", boxShadow: `0 5px 0 0 ${recording ? "var(--danger-d)" : "var(--green-d)"}`, width: 72, height: 72, opacity: disabled ? 0.5 : 1 }}
              >
                {recording ? "⏹" : "🎤"}
              </button>
              {clipUrl && (
                <button
                  type="button"
                  disabled={disabled || !playbackEnabled}
                  onClick={() => {
                    const a = new Audio(clipUrl);
                    a.play().catch(() => {});
                  }}
                  aria-label={t("ev_playAudio")}
                  className="grid place-items-center rounded-2xl border-2 text-2xl"
                  style={{ borderColor: "var(--line)", borderBottomWidth: 4, background: "var(--card)", width: 56, height: 56, opacity: playbackEnabled ? 1 : 0.5 }}
                >
                  ▶️
                </button>
              )}
            </div>
          )}
          <div className="text-sm font-bold mt-1" style={{ color: "var(--ink)" }}>{t("ex_selfRate")}</div>
          <div className="flex gap-2" role="group" aria-label={t("ex_selfRate")}>
            {[1, 2, 3, 4, 5].map((n) => {
              const active = selfRate === n;
              return (
                <button
                  key={n}
                  type="button"
                  disabled={disabled}
                  aria-pressed={active}
                  onClick={() => rate(n)}
                  className="rounded-xl border-2 min-h-[44px] min-w-[44px] font-extrabold transition"
                  style={{
                    borderColor: active ? "var(--green)" : "var(--line)",
                    borderBottomWidth: 4,
                    background: active ? "var(--green-soft)" : "var(--card)",
                    color: active ? "var(--green-text)" : "var(--ink)",
                  }}
                >
                  {n}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- match pairs ---------- */
type MatchTile = { key: string; text: string; side: "az" | "en" };

function MatchPairs({ ex, disabled, onChange }: { ex: Extract<Exercise, { type: "match_pairs" }>; disabled: boolean; onChange: Props["onChange"] }) {
  // Prefer the deterministic columns precomputed in generate.ts (seeded from the
  // exercise id) so the layout is stable across reloads and test-snapshot-able.
  // Fall back to a SEEDED shuffle of pairs (never Math.random) for older cached
  // courses that predate the `columns` field.
  const cols = useMemo(() => {
    const precomputed = (ex as { columns?: { az: MatchTile[]; en: MatchTile[] } }).columns;
    if (precomputed) return precomputed;
    const rng = makeRng(hashSeed(ex.id));
    return {
      az: shuffle(ex.pairs.map((p) => ({ key: p.id, text: p.az, side: "az" as const })), rng),
      en: shuffle(ex.pairs.map((p) => ({ key: p.id, text: p.en, side: "en" as const })), rng),
    };
  }, [ex]);
  const [pick, setPick] = useState<{ key: string; side: string } | null>(null);
  const [done, setDone] = useState<Set<string>>(new Set());
  // The two mismatched tiles, identified by side+key (their composite id) so the
  // shake/red border lands on exactly the two tapped tiles — not every tile whose
  // pair id is a substring of a concatenated string.
  const [bad, setBad] = useState<{ a: string; b: string } | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const first = useRef(true);
  useEffect(() => {
    // Don't report an empty answer on mount before any interaction.
    if (first.current) {
      first.current = false;
      return;
    }
    onChangeRef.current(
      [...done],
      done.size === ex.pairs.length,
      done.size === ex.pairs.length,
    );
  }, [done, ex.pairs.length]);

  const tap = (tile: MatchTile) => {
    if (disabled || done.has(tile.key)) return;
    if (tile.side === "az") speak(tile.text);
    setPick((cur) => {
      if (!cur) return { key: tile.key, side: tile.side };
      if (cur.key === tile.key && cur.side !== tile.side) {
        setDone((d) => new Set(d).add(tile.key));
        return null;
      }
      if (cur.side === tile.side) return { key: tile.key, side: tile.side };
      setBad({ a: tile.side + tile.key, b: cur.side + cur.key });
      setTimeout(() => setBad(null), 400);
      return null;
    });
  };

  const renderTile = (tile: MatchTile) => {
    const picked = pick?.key === tile.key && pick.side === tile.side;
    const isDone = done.has(tile.key);
    const id = tile.side + tile.key;
    const isBad = !!bad && (bad.a === id || bad.b === id);
    return (
      <button
        key={id}
        lang={tile.side === "az" ? "az" : undefined}
        disabled={disabled || isDone}
        aria-pressed={picked}
        onClick={() => tap(tile)}
        className={`rounded-2xl border-2 px-3 py-4 min-h-[60px] [@media(max-height:620px)]:min-h-[44px] [@media(max-height:620px)]:py-2 text-lg leading-tight font-extrabold max-w-full [overflow-wrap:anywhere] tap ${isBad ? "anim-shake" : ""}`}
        style={{
          borderColor: picked ? "var(--sky)" : isBad ? "var(--danger)" : "var(--line)",
          borderBottomWidth: 4,
          background: picked ? "var(--sky-soft)" : "var(--card)",
          color: picked ? "var(--sky-text)" : "var(--ink)",
          opacity: isDone ? 0.2 : 1,
        }}
      >
        {tile.text}
      </button>
    );
  };

  return (
    <div>
      <Instruction>{ex.instruction}</Instruction>
      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-2.5">{cols.az.map(renderTile)}</div>
        <div className="flex flex-col gap-2.5">{cols.en.map(renderTile)}</div>
      </div>
    </div>
  );
}
