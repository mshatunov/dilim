// generate.ts — builds the typed Course (with pre-generated, cached exercises)
// from authored UnitDef data. Pure & deterministic (seeded), so content is
// stable across reloads and fully testable.
//
// Fixes carried from the v1 review:
//  - canonical lexeme ids (az-AZ locale) for SRS, incl. phrase constituents (#2/#8)
//  - accepted answers canonicalized with az locale (#4)
//  - stable exercise ids per lesson (not a global counter)
//  - match pairs de-duplicate by english to avoid ambiguous matches
//  - select-emoji distractors must have DISTINCT emojis from the answer
//
// Fixes carried from the 2026-06-29 audit (report 06 / CONTRACT §1):
//  - makeRng is now an exact Math.imul LCG (low bits no longer lost to float64
//    overflow). makeRng/shuffle/hashSeed are exported for the view layer so
//    MatchPairs can reuse the same seeded shuffle instead of Math.random.
//  - sample() tops up from a broader fallback pool (dev-warns) when a unit can't
//    supply 3 distinct distractors, so choice sets never silently degrade.
//  - MatchPairs columns are pre-shuffled deterministically HERE (seeded from the
//    exercise id) and stored on the built exercise, so the renderer is pure.
//  - buildLexemeIndex is cached per communication language (pure fn of the course).
//  - new exercise variety: az2en translate, dictation (arrange w/ AZ audio),
//    free-text type_answer (reps>=2 production), modest speak items.
//  - difficulty curve: seeded light shuffle of order (intro-before-production
//    soft constraint), later units drop the AZ label from select_image + add a
//    distractor, and a review item is interleaved every ~4 instead of clustered.
//  - cross-unit interleaving: prior-unit vocab threads into the spaced-review
//    step and a fraction of distractors are drawn from a global pool.
import type {
  Course,
  Exercise,
  Lesson,
  Unit,
  UnitDef,
  VocabItem,
  LexemeId,
  TranslateExercise,
  ArrangeExercise,
  TypeAnswerExercise,
  SpeakExercise,
  MatchPairsExercise,
} from "./types";
import { canonicalLexeme } from "./types";
import { pick, t, type FromLang } from "./i18n";

// Glosses carry notes and alternatives ("Да (разг.)", "Bye / See you later"). A learner who
// types the plain word is right, so accept it without the note and each alternative.
export function acceptedGlosses(gloss: string): string[] {
  const plain = gloss.replace(/\s*\([^)]*\)/g, "").trim();
  return [...new Set([gloss, plain, ...plain.split(" / ")].map(canonicalLexeme))].filter(Boolean);
}

// Production exercises carry an extra `display` form (original AZ orthography/case)
// so the reveal + ideal answer can show "Salam, necəsən?" instead of the lowercased
// canonical `accepted[0]`. `accepted` stays canonical for grading; `display` is the
// faithful spelling, matching how `arrange` already preserves case via correctOrder.
type TranslateExerciseGen = TranslateExercise & { display: string };
type ArrangeExerciseGen = ArrangeExercise & { display: string };

// MatchPairs carries pre-shuffled columns so the renderer never calls Math.random
// (CONTRACT §5 / §7-F7). `columns` is an optional field on MatchPairsExercise
// (owned by F1 in types.ts); intersect locally so this slice typechecks even if
// the type lands in a parallel run — see INTEGRATION-NOTES.
type MatchColumnTile = { key: string; text: string; side: "az" | "en" };
type MatchPairsExerciseGen = MatchPairsExercise & {
  columns: { az: MatchColumnTile[]; en: MatchColumnTile[] };
};

// Resolve a vocab/phrase gloss in the communication language being built.
const g = (item: { en: string; ru?: string }, lang: FromLang): string => pick(item.en, item.ru, lang);

const UNIT_COLORS = ["green", "sky", "gold", "crimson", "violet", "orange", "teal", "rose", "lime", "indigo"] as const;
const NEW_PER_LESSON = 4;
// Units at/after this index are treated as "later" for the difficulty curve:
// select_image drops the AZ label (emoji+audio only) and gains an extra distractor.
const HARDER_FROM_UNIT = 4;

// ---- seeded RNG (deterministic) ----
// Exact 32-bit LCG (Numerical Recipes constants) via Math.imul so the low bits
// stay precise — the old `s * 1103515245` overflowed float64 integer precision
// and was not the LCG it claimed to be (report 06).
function makeRng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}
function shuffle<T>(arr: T[], rng: () => number): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
// Stable surface key for de-duplication / exclusion. Strings are compared by
// their canonical lexeme (case/whitespace-insensitive) so a string pool built by
// flattening multi-word vocab can't yield the same token twice, nor leak a
// case/whitespace variant of the answer in as a distractor. Non-strings fall back
// to reference identity (distinct VocabItem objects are never collapsed).
function surfaceKey<T>(x: T): unknown {
  return typeof x === "string" ? canonicalLexeme(x) : x;
}
// Pick up to n items, excluding `exclude` and de-duplicating by surface form so
// choice/tile sets never contain a repeated surface (e.g. "nə" twice). When the
// primary pool can't yield n distinct items, top up from `fallback` (a broader
// pool, e.g. whole-course vocab) so choice sets never silently under-fill. A dev
// warning fires if even the fallback can't reach n, surfacing authoring gaps.
function sample<T>(arr: T[], n: number, rng: () => number, exclude: T[] = [], fallback: T[] = []): T[] {
  const excluded = new Set(exclude.map(surfaceKey));
  const seen = new Set<unknown>();
  const out: T[] = [];
  const take = (source: T[]) => {
    for (const x of shuffle(source, rng)) {
      if (out.length === n) break;
      const k = surfaceKey(x);
      if (excluded.has(k) || seen.has(k)) continue;
      seen.add(k);
      out.push(x);
    }
  };
  take(arr);
  if (out.length < n && fallback.length) take(fallback);
  // Dev-warn only when there WAS material to draw from but it still fell short —
  // a real authoring gap. An empty primary pool (e.g. building the prior-unit
  // global/review pool for unit 0) is expected, not a defect, so it stays quiet.
  if (import.meta.env?.DEV && out.length < n && arr.length > 0) {
    // eslint-disable-next-line no-console
    console.warn(`[generate] sample under-filled: wanted ${n}, got ${out.length} (pool ${arr.length}, fallback ${fallback.length})`);
  }
  return out;
}
function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function lexOf(s: string): LexemeId {
  return canonicalLexeme(s);
}
// SRS key for a vocab item — honours the optional `lex` homonym override.
function itemLex(v: VocabItem): LexemeId {
  return canonicalLexeme(v.lex ?? v.az);
}
// Keep the first vocab item for each effective lexeme, dropping later collisions —
// so a choice set built from these can never carry two cards with the same id.
function dedupeByLex(items: VocabItem[]): VocabItem[] {
  const seen = new Set<LexemeId>();
  const out: VocabItem[] = [];
  for (const v of items) {
    const k = itemLex(v);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(v);
  }
  return out;
}
// Strip leading/trailing sentence punctuation so a phrase constituent collapses to
// the same SRS key as the standalone word ("necəsən?" → "necəsən", "var." → "var").
// Anchored to real sentence punctuation — NOT all \p{P} — so a "#verb" homonym
// override would survive (phrase tokens never carry it, but keep the strip narrow).
const stripPunct = (s: string): string => s.replace(/^[?.!,;:…«»"'()]+|[?.!,;:…«»"'()]+$/g, "");
function phraseLexemes(az: string): LexemeId[] {
  return az
    .split(/\s+/)
    .map((w) => lexOf(stripPunct(w)))
    .filter(Boolean);
}

// Build the two pre-shuffled MatchPairs columns from a seed (the exercise id), so
// the view renders directly without any render-time randomness.
function buildMatchColumns(
  pairs: { id: string; az: string; en: string }[],
  seed: string,
): { az: MatchColumnTile[]; en: MatchColumnTile[] } {
  const az = shuffle(
    pairs.map((p) => ({ key: p.id, text: p.az, side: "az" as const })),
    makeRng(hashSeed(seed + ":az")),
  );
  const en = shuffle(
    pairs.map((p) => ({ key: p.id, text: p.en, side: "en" as const })),
    makeRng(hashSeed(seed + ":en")),
  );
  return { az, en };
}

// ---- exercise factories ----
// `globalPool` is a small slice of whole-course vocab used to (a) top up tiny
// units to a full distractor set and (b) inject cross-unit distractors so
// recognition isn't trivially topic-cued (report 06: cross-unit interleaving).
// `reviewPool` is prior-unit vocab threaded into the spaced-review step.
function makeVocabLesson(
  lessonId: string,
  chunk: VocabItem[],
  seen: VocabItem[],
  allVocab: VocabItem[],
  fromLang: FromLang,
  unitIndex: number,
  globalPool: VocabItem[],
  reviewPool: VocabItem[],
): Exercise[] {
  const rng = makeRng(hashSeed(lessonId));
  const ex: Exercise[] = [];
  let n = 0;
  const id = () => `${lessonId}-ex${n++}`;
  const pool = allVocab;
  const later = unitIndex >= HARDER_FROM_UNIT;
  const globalAz = globalPool.map((x) => x.az);
  const poolAz = pool.map((x) => x.az);
  // The very first lesson is short: two recognition questions and no production. Its match
  // still covers all four words, and later lessons review them.
  const first = lessonId === "u1-l1";

  // 1) introduce — select the word (emoji + label) for each new word (recognition).
  // Prefer distractors with a different emoji, but fall back to any distinct item
  // so dense closed sets (numbers, weekdays) still get a full set of choices.
  // Later units make this harder: drop the AZ label (emoji+audio only) and add a
  // 4th distractor (5 choices) so recognition leans on meaning, not the printed word.
  for (const w of chunk) {
    const nDistract = later ? 4 : 3;
    // Distractors must have a DIFFERENT effective lexeme than the answer (not just
    // a different object) — otherwise a homonym / repeated surface could yield a
    // second card whose id === correctId and grade as correct when tapped.
    const wLex = itemLex(w);
    const distinctPool = pool.filter((d) => itemLex(d) !== wLex);
    const globalDistinct = globalPool.filter((d) => itemLex(d) !== wLex);
    const candidates = dedupeByLex(sample(distinctPool, nDistract + 4, rng, [], globalDistinct));
    const distinctEmoji = candidates.filter((d) => d.emoji !== w.emoji);
    const distract = (distinctEmoji.length >= nDistract ? distinctEmoji : candidates).slice(0, nDistract);
    const choices = shuffle([w, ...distract], rng).map((c) => ({
      id: itemLex(c),
      emoji: c.emoji || "✨",
      // Later units hide the printed AZ label so the choice rests on emoji+audio.
      label: later ? "" : c.az,
    }));
    ex.push({
      id: id(),
      type: "select_image",
      instruction: t("ex_whichOne", fromLang),
      lexemes: [itemLex(w)],
      prompt: g(w, fromLang),
      promptAz: w.az,
      audio: w.az,
      choices,
      correctId: itemLex(w),
    });
  }

  // 2) recognition MC az -> gloss (a fraction of distractors come from the global
  // pool so the wrong options aren't always same-topic).
  for (const w of first ? chunk.slice(2) : chunk) {
    const distract = sample(pool, 3, rng, [w], globalPool);
    ex.push({
      id: id(),
      type: "multiple_choice",
      instruction: t("ex_whatMeans", fromLang),
      lexemes: [itemLex(w)],
      prompt: w.az,
      audio: w.az,
      choices: shuffle([w, ...distract], rng).map((x) => g(x, fromLang)),
      correct: g(w, fromLang),
    });
  }

  // 2b) az -> meaning production (type_answer, az2en) for already-strong words —
  // only lexemes the learner has met before in this unit (reps>=2 proxy: `seen`),
  // so we never ask free recall of a word introduced in this very lesson.
  for (const w of sample(seen, Math.min(1, seen.length), rng)) {
    const gloss = g(w, fromLang);
    const ta: TypeAnswerExercise = {
      id: id(),
      type: "type_answer",
      direction: "az2en",
      instruction: t("ex_translateToMeaning", fromLang),
      lexemes: [itemLex(w)],
      prompt: w.az,
      audio: w.az,
      answerLang: fromLang,
      accepted: [...new Set([...acceptedGlosses(gloss), ...(w.alt ?? []).map(canonicalLexeme)])],
      display: gloss,
    };
    ex.push(ta);
  }

  // 3) match pairs across the new chunk (dedupe by gloss, so RU pairs aren't ambiguous)
  const matchSet: VocabItem[] = [];
  const seenGloss = new Set<string>();
  for (const w of chunk) {
    const gl = g(w, fromLang);
    if (!seenGloss.has(gl)) {
      seenGloss.add(gl);
      matchSet.push(w);
    }
  }
  if (matchSet.length >= 3) {
    const mid = id();
    const pairs = matchSet.slice(0, 5).map((w, i) => ({ id: `p${i}`, az: w.az, en: g(w, fromLang) }));
    const mp: MatchPairsExerciseGen = {
      id: mid,
      type: "match_pairs",
      instruction: t("ex_tapPairs", fromLang),
      lexemes: matchSet.map((w) => itemLex(w)),
      pairs,
      columns: buildMatchColumns(pairs, mid),
    };
    ex.push(mp);
  }

  // 4) listening on one new word (4-option recognition) — kept to a single item
  // to make room for the typed-production step while staying bite-sized. The
  // dictation variant (hear AZ → assemble AZ tiles) is authored in the phrase
  // lesson, where multi-token AZ makes tile-assembly meaningful; single vocab
  // words would be too granular to dictate.
  for (const w of sample(chunk, Math.min(1, chunk.length), rng)) {
    const distract = sample(pool, 3, rng, [w], globalPool);
    ex.push({
      id: id(),
      type: "listen_choose",
      instruction: t("ex_tapHear", fromLang),
      lexemes: [itemLex(w)],
      audio: w.az,
      choices: shuffle([w, ...distract], rng).map((x) => x.az),
      correct: w.az,
      gloss: g(w, fromLang),
    });
  }

  // 5) production — translate gloss -> az (word bank) for two new words. A fraction
  // of the word-bank distractors come from the global pool.
  for (const w of sample(chunk, first ? 0 : Math.min(2, chunk.length), rng)) {
    const distract = sample(poolAz, 3, rng, [w.az], globalAz);
    const tr: TranslateExerciseGen = {
      id: id(),
      type: "translate",
      direction: "en2az",
      instruction: t("ex_translateToAz", fromLang),
      lexemes: [itemLex(w)],
      prompt: g(w, fromLang),
      audio: null,
      answerLang: "az",
      wordBank: shuffle([w.az, ...distract], rng),
      accepted: [canonicalLexeme(w.az)],
      display: w.az,
    };
    ex.push(tr);
  }

  // 6) spaced review — capped at 2 items total to keep the lesson ~4 min: when a
  // prior-unit pool exists, take 1 from THIS unit + 1 from a PRIOR unit
  // (cross-unit interleaving); otherwise 2 from this unit. Distractors draw from
  // the global pool so older vocab is genuinely re-tested, not topic-cued.
  // Collected separately so they interleave through the lesson, not clustered.
  const review: Exercise[] = [];
  const wantCross = reviewPool.length > 0 ? 1 : 0;
  const intraReview = sample(seen, Math.min(2 - wantCross, seen.length), rng);
  const crossReview = sample(reviewPool, Math.min(wantCross, reviewPool.length), rng, intraReview);
  for (const w of [...intraReview, ...crossReview]) {
    const distract = sample(pool, 3, rng, [w], globalPool);
    review.push({
      id: id(),
      type: "multiple_choice",
      instruction: t("ex_chooseTranslation", fromLang),
      lexemes: [itemLex(w)],
      prompt: g(w, fromLang),
      audio: null,
      choices: shuffle([w, ...distract], rng).map((x) => x.az),
      correct: w.az,
    });
  }

  return orderExercises(ex, review, makeRng(hashSeed(lessonId + ":order")));
}

function makePhraseLesson(
  lessonId: string,
  def: UnitDef,
  fromLang: FromLang,
  globalPhraseTokens: string[],
): Exercise[] {
  const rng = makeRng(hashSeed(lessonId));
  const ex: Exercise[] = [];
  let n = 0;
  const id = () => `${lessonId}-ex${n++}`;
  const phrases = def.phrases;
  const vocabAz = def.vocab.map((v) => v.az);
  const localTokens = vocabAz.flatMap((a) => a.split(/\s+/));

  // recognition: meaning of phrase
  for (const p of phrases.slice(0, 3)) {
    const distract = sample(phrases.map((x) => g(x, fromLang)), 2, rng, [g(p, fromLang)]);
    ex.push({
      id: id(),
      type: "multiple_choice",
      instruction: t("ex_whatMeans", fromLang),
      lexemes: phraseLexemes(p.az),
      prompt: p.az,
      audio: p.az,
      choices: shuffle([g(p, fromLang), ...distract], rng),
      correct: g(p, fromLang),
    });
  }

  // listening to a phrase
  for (const p of phrases.slice(0, 2)) {
    const distract = sample(phrases.map((x) => x.az), 2, rng, [p.az]);
    ex.push({
      id: id(),
      type: "listen_choose",
      instruction: t("ex_tapHear", fromLang),
      lexemes: phraseLexemes(p.az),
      audio: p.az,
      choices: shuffle([p.az, ...distract], rng),
      correct: p.az,
      gloss: g(p, fromLang),
    });
  }

  // dictation: one MULTI-token phrase — hear AZ, assemble the AZ tiles (arrange
  // grader). Single-word phrases (e.g. "Olar?") have nothing to arrange, so pick
  // the first phrase with >=2 tokens.
  const dictPhrase = phrases.find((p) => p.az.trim().split(/\s+/).length >= 2);
  if (dictPhrase) {
    const p = dictPhrase;
    const words = p.az.split(/\s+/);
    const distract = sample(localTokens, 2, rng, words, globalPhraseTokens);
    const dict: ArrangeExerciseGen = {
      id: id(),
      type: "arrange",
      instruction: t("ex_dictation", fromLang),
      lexemes: phraseLexemes(p.az),
      prompt: g(p, fromLang),
      audio: p.az,
      tiles: shuffle([...words, ...distract], rng),
      correctOrder: words,
      accepted: [canonicalLexeme(p.az)],
      display: p.az,
      dictation: true,
    };
    ex.push(dict);
  }

  // production: arrange + translate phrases (lexemes = constituent words for SRS #8)
  phrases.forEach((p, i) => {
    const words = p.az.split(/\s+/);
    const distract = sample(localTokens, 2, rng, words, globalPhraseTokens);
    if (i % 2 === 0) {
      const arr: ArrangeExerciseGen = {
        id: id(),
        type: "arrange",
        instruction: t("ex_build", fromLang),
        lexemes: phraseLexemes(p.az),
        prompt: g(p, fromLang),
        audio: p.az,
        tiles: shuffle([...words, ...distract], rng),
        correctOrder: words,
        accepted: [canonicalLexeme(p.az)],
        display: p.az,
      };
      ex.push(arr);
    } else {
      const d3 = sample(localTokens, 3, rng, words, globalPhraseTokens);
      const tr: TranslateExerciseGen = {
        id: id(),
        type: "translate",
        direction: "en2az",
        instruction: t("ex_translateToAz", fromLang),
        lexemes: phraseLexemes(p.az),
        prompt: g(p, fromLang),
        audio: null,
        answerLang: "az",
        wordBank: shuffle([...words, ...d3], rng),
        accepted: [canonicalLexeme(p.az)],
        display: p.az,
      };
      ex.push(tr);
    }
  });

  // spoken production — one modest speak item per phrase lesson (say the first
  // phrase). Degrades gracefully in the UI where SpeechRecognition is missing.
  if (phrases.length > 0) {
    const p = phrases[0];
    const sp: SpeakExercise = {
      id: id(),
      type: "speak",
      instruction: t("ex_speakPrompt", fromLang),
      lexemes: phraseLexemes(p.az),
      prompt: p.az,
      audio: p.az,
      accepted: [canonicalLexeme(p.az)],
      display: p.az,
    };
    ex.push(sp);
  }

  return ex;
}

// Seeded light shuffle of exercise order within a lesson, honouring one soft
// constraint: a word's introduction (select_image) must precede its production
// (translate/type_answer/arrange/speak). We bucket the main items by "phase"
// (intro → recognition → production), shuffle WITHIN each bucket, then
// concatenate — so order varies run-to-run by seed without ever testing a word
// before it was introduced. The `review` items (passed separately, not detected
// by string) are interleaved every ~4 main exercises instead of clustered at the
// end.
function orderExercises(main: Exercise[], review: Exercise[], rng: () => number): Exercise[] {
  const phaseOf = (e: Exercise): number => {
    if (e.type === "select_image") return 0; // introduction
    if (e.type === "type_answer" || e.type === "translate" || e.type === "arrange" || e.type === "speak") return 2; // production
    return 1; // recognition / listening / match
  };

  const buckets: Exercise[][] = [[], [], []];
  for (const e of main) buckets[phaseOf(e)].push(e);
  const ordered = buckets.flatMap((b) => shuffle(b, rng));

  // Interleave review items every ~4 main exercises instead of clustering.
  if (review.length === 0) return ordered;
  const out: Exercise[] = [];
  let r = 0;
  ordered.forEach((e, i) => {
    out.push(e);
    if (r < review.length && (i + 1) % 4 === 0) out.push(review[r++]);
  });
  while (r < review.length) out.push(review[r++]);
  return out;
}

export function buildUnit(
  def: UnitDef,
  index: number,
  fromLang: FromLang = "en",
  priorVocab: VocabItem[] = [],
): Unit {
  const vocab = def.vocab;
  const lessons: Lesson[] = [];
  const chunks: VocabItem[][] = [];
  for (let i = 0; i < vocab.length; i += NEW_PER_LESSON) {
    chunks.push(vocab.slice(i, i + NEW_PER_LESSON));
  }
  // Avoid a thin trailing 1-word lesson — rebalance 4+1 into 3+2.
  if (chunks.length > 1 && chunks[chunks.length - 1].length === 1) {
    const prev = chunks[chunks.length - 2];
    const last = chunks[chunks.length - 1];
    last.unshift(prev.pop()!); // prev: 4->3, last: 1->2
  }

  // Cross-unit pools: a small, seeded slice of prior-unit vocab for both review
  // (threaded into step 6) and global distractors. Deduped by lexeme and kept
  // small so lessons stay ~4 min.
  const priorDedup = dedupeByLex(priorVocab.filter((v) => !vocab.some((w) => itemLex(w) === itemLex(v))));
  const globalPool = sample(priorDedup, 12, makeRng(hashSeed(def.id + ":global")));

  chunks.forEach((chunk, ci) => {
    const lessonId = `${def.id}-l${ci + 1}`;
    const seen = vocab.slice(0, ci * NEW_PER_LESSON);
    const reviewPool = sample(priorDedup, 4, makeRng(hashSeed(lessonId + ":review")));
    lessons.push({
      id: lessonId,
      unitId: def.id,
      index: ci,
      title: `${t("lesson_word", fromLang)} ${ci + 1}`,
      kind: "vocab",
      estimatedMinutes: lessonId === "u1-l1" ? 2 : 4,
      newWords: chunk,
      exercises: makeVocabLesson(lessonId, chunk, seen, vocab, fromLang, index, globalPool, reviewPool),
    });
  });

  const phraseId = `${def.id}-l${chunks.length + 1}`;
  const globalPhraseTokens = globalPool.flatMap((v) => v.az.split(/\s+/));
  lessons.push({
    id: phraseId,
    unitId: def.id,
    index: chunks.length,
    title: t("lesson_phrases", fromLang),
    kind: "phrases",
    estimatedMinutes: 4,
    newWords: [],
    exercises: makePhraseLesson(phraseId, def, fromLang, globalPhraseTokens),
  });

  return {
    ...def,
    index,
    color: UNIT_COLORS[index % UNIT_COLORS.length],
    lessons,
    wordCount: vocab.length + def.phrases.length,
  };
}

export function buildCourse(
  units: UnitDef[],
  meta: Omit<Course, "units">,
  fromLang: FromLang = "en",
): Course {
  // Thread prior-unit vocab forward so unit N (>0) can interleave earlier words.
  const built: Unit[] = [];
  const priorVocab: VocabItem[] = [];
  units.forEach((u, i) => {
    built.push(buildUnit(u, i, fromLang, priorVocab.slice()));
    priorVocab.push(...u.vocab);
  });
  return { ...meta, units: built };
}

// Index lexeme -> exercises that train it, for the Practice (SRS) picker (#7).
// Cached per communication language: the index is a pure function of the
// immutable cached course, so a repeat fromLang flip returns the prebuilt map
// instead of re-walking every unit/lesson/exercise (report 06).
const lexemeIndexCache = new Map<FromLang, Map<LexemeId, Exercise[]>>();
export function buildLexemeIndex(course: Course): Map<LexemeId, Exercise[]> {
  const key = course.fromLang as FromLang;
  const cached = lexemeIndexCache.get(key);
  if (cached) return cached;
  const idx = new Map<LexemeId, Exercise[]>();
  for (const u of course.units) {
    for (const l of u.lessons) {
      for (const e of l.exercises) {
        for (const lx of e.lexemes) {
          const list = idx.get(lx) || [];
          list.push(e);
          idx.set(lx, list);
        }
      }
    }
  }
  lexemeIndexCache.set(key, idx);
  return idx;
}

export { makeRng, shuffle, hashSeed };
