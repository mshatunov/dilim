import { describe, it, expect } from "vitest";
import { getCourse } from "./content";
import { checkAnswer, idealAnswer } from "./grade";
import { t, tf, pick, i18n, STRINGS, LANG_OPTIONS } from "./i18n";
import { freshState } from "./progress";
import { loadProgress, saveProgress, clearProgress } from "../store/storage";
import type { Exercise } from "./types";

// Pull every learner-facing gloss string out of an exercise (prompt/correct/
// gloss/choices/pairs) so we can assert the communication language flowed through.
function glossStrings(ex: Exercise): string[] {
  const out: string[] = [];
  if ("prompt" in ex && ex.prompt) out.push(ex.prompt);
  if (ex.type === "multiple_choice" || ex.type === "listen_choose") {
    out.push(ex.correct, ...ex.choices);
    if (ex.type === "listen_choose") out.push(ex.gloss);
  }
  if (ex.type === "match_pairs") out.push(...ex.pairs.map((p) => p.en));
  return out;
}

describe("communication language — course building", () => {
  const en = getCourse("en");
  const ru = getCourse("ru");

  it("ru course mirrors en structure (same units & lessons)", () => {
    expect(ru.units.length).toBe(en.units.length);
    for (let i = 0; i < en.units.length; i++) {
      expect(ru.units[i].lessons.length).toBe(en.units[i].lessons.length);
    }
  });

  it("ru course teaches THROUGH Russian (Cyrillic glosses), en through English", () => {
    const ruU1 = ru.units[0].lessons.flatMap((l) => l.exercises).flatMap(glossStrings);
    const enU1 = en.units[0].lessons.flatMap((l) => l.exercises).flatMap(glossStrings);
    expect(ruU1.some((s) => s === "Привет")).toBe(true); // Salam → Привет
    expect(ruU1.some((s) => /[А-Яа-яёЁ]/.test(s))).toBe(true);
    expect(enU1.some((s) => s === "Hello")).toBe(true);
    // the English gloss should NOT leak into the Russian course's prompts
    expect(ruU1).not.toContain("Hello");
  });

  it("ru exercise instructions are Russian", () => {
    const firstEx = ru.units[0].lessons[0].exercises[0];
    expect(firstEx.instruction).toBe(t("ex_whichOne", "ru"));
    expect(/[А-Яа-яёЁ]/.test(firstEx.instruction)).toBe(true);
  });

  it("grading is language-agnostic — ideal answers grade correct in ru too", () => {
    const all = ru.units.flatMap((u) => u.lessons).flatMap((l) => l.exercises);
    for (const ex of all) {
      expect(checkAnswer(ex, idealAnswer(ex)), `failed: ${ex.id} (${ex.type})`).toBe(true);
    }
  });

  it("ru match_pairs have no duplicate gloss (no ambiguous Russian pairs)", () => {
    const all = ru.units.flatMap((u) => u.lessons).flatMap((l) => l.exercises);
    for (const ex of all) {
      if (ex.type === "match_pairs") {
        const gl = ex.pairs.map((p) => p.en);
        expect(new Set(gl).size).toBe(gl.length);
      }
    }
  });
});

describe("t() and pick()", () => {
  it("t resolves per language and falls back to en", () => {
    expect(t("nav_learn", "en")).toBe("Learn");
    expect(t("nav_learn", "ru")).toBe("Учёба");
    expect(t("totally_missing_key", "ru")).toBe("totally_missing_key");
  });

  it("t defaults to the i18n.lang singleton", () => {
    i18n.lang = "ru";
    expect(t("nav_map")).toBe("Карта");
    i18n.lang = "en";
    expect(t("nav_map")).toBe("Map");
  });

  it("pick returns ru when present and lang is ru, else en", () => {
    expect(pick("Hello", "Привет", "ru")).toBe("Привет");
    expect(pick("Hello", "Привет", "en")).toBe("Hello");
    expect(pick("Hello", undefined, "ru")).toBe("Hello"); // absent ru → en fallback
  });

  it("pick uses a nullish guard — a present-but-empty ru string is respected, not replaced by en", () => {
    expect(pick("Hello", "", "ru")).toBe(""); // empty != absent (bug 01 fix)
    expect(pick("Hello", null, "ru")).toBe("Hello"); // null → en fallback
    expect(pick("Hello", "", "en")).toBe("Hello"); // en lang never reads ru
  });
});

describe("tf() interpolation", () => {
  it("substitutes a single placeholder", () => {
    expect(tf("hud_streakAria", { n: 5 }, "en")).toBe("Streak: 5 days");
    expect(tf("hud_streakAria", { n: 5 }, "ru")).toBe("Дней подряд: 5");
  });

  it("substitutes multiple placeholders", () => {
    expect(tf("hud_xpAria", { a: 30, b: 50 }, "en")).toBe("Daily XP: 30 of 50");
    expect(tf("hud_xpAria", { a: 30, b: 50 }, "ru")).toBe("Дневной XP: 30 из 50");
  });

  it("replaces every occurrence and coerces numbers to strings", () => {
    expect(tf("home_reviewCta", { n: 12 }, "en")).toBe("🔁 Due for review: 12");
    expect(tf("cp_crown", { n: 3 }, "en")).toBe("Crown 3 on this lesson");
  });

  it("honors the i18n.lang singleton when no lang is passed", () => {
    i18n.lang = "ru";
    expect(tf("hud_gemsAria", { n: 7 })).toBe("Кристаллов: 7");
    i18n.lang = "en";
    expect(tf("hud_gemsAria", { n: 7 })).toBe("Gems: 7");
  });

  it("leaves an unknown placeholder untouched rather than throwing", () => {
    // key has {n} but we pass {x} — {n} stays visible, no crash
    expect(tf("home_reviewCta", { x: 1 }, "en")).toBe("🔁 Due for review: {n}");
  });
});

describe("EN/RU key parity (every UI string is bilingual)", () => {
  it("EN and RU expose an identical set of keys", () => {
    const enKeys = Object.keys(STRINGS.en).sort();
    const ruKeys = Object.keys(STRINGS.ru).sort();
    const missingInRu = enKeys.filter((k) => !(k in STRINGS.ru));
    const missingInEn = ruKeys.filter((k) => !(k in STRINGS.en));
    expect(missingInRu, `keys missing a RU translation: ${missingInRu.join(", ")}`).toEqual([]);
    expect(missingInEn, `keys missing an EN translation: ${missingInEn.join(", ")}`).toEqual([]);
    expect(ruKeys).toEqual(enKeys);
  });

  it("no value is blank in either language", () => {
    for (const [k, v] of Object.entries(STRINGS.en)) expect(v.length, `EN ${k} is blank`).toBeGreaterThan(0);
    for (const [k, v] of Object.entries(STRINGS.ru)) expect(v.length, `RU ${k} is blank`).toBeGreaterThan(0);
  });

  it("RU genuinely reads as Russian (Cyrillic) for representative keys", () => {
    for (const k of ["nav_words", "hearts_outTitle", "teach_title", "words_title", "pr_langReassure"]) {
      expect(/[А-Яа-яёЁ]/.test(STRINGS.ru[k]), `RU ${k} has no Cyrillic`).toBe(true);
    }
  });
});

describe("LANG_OPTIONS", () => {
  it("is a readonly const exposing en + ru with flags", () => {
    expect(LANG_OPTIONS.map((o) => o.id)).toEqual(["en", "ru"]);
    expect(LANG_OPTIONS.every((o) => o.flag.length > 0 && o.label.length > 0)).toBe(true);
  });
});

describe("fromLang state + migration", () => {
  it("fresh state defaults to English", () => {
    expect(freshState().fromLang).toBe("en");
  });

  it("an old blob without fromLang migrates to en (existing users keep English)", () => {
    clearProgress();
    const old = freshState();
    // simulate a pre-v3 blob
    (old as { fromLang?: string }).fromLang = undefined;
    old.schemaVersion = 2;
    saveProgress(old);
    expect(loadProgress().fromLang).toBe("en");
    clearProgress();
  });
});
