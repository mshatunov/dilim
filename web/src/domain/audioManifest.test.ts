import { describe, it, expect } from "vitest";
import { UNITS } from "./content";
import { audioManifest, audioClip, AUDIO_COVERAGE } from "./audioManifest";
import { clipUrl, normalizeText } from "../../tools/audio-hash.mjs";

// Every exact AZ string the learner hears (vocab + phrase text), whitespace-
// normalized and deduped, in course order. Filesystem-level checks (orphan .mp3s,
// missing files) live in `node tools/audio-gen.mjs --check` — src/ has no node
// types, and those assertions need disk access. This suite is the PURE contract:
// manifest ↔ course coverage + hash stability, which is the AC3 guarantee.
function courseAzStrings(): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const u of UNITS) {
    for (const v of u.vocab) add(v.az);
    for (const p of u.phrases) add(p.az);
  }
  function add(raw: string) {
    const s = normalizeText(raw);
    if (s && !seen.has(s)) {
      seen.add(s);
      out.push(s);
    }
  }
  return out;
}

describe("audio manifest integrity", () => {
  const azStrings = courseAzStrings();

  it("maps every string to its content-hash URL (hash stability)", () => {
    // The manifest URL for any covered string MUST equal the pure hash of that
    // string — so a filename can never drift from its text (regeneration is a
    // pure function of the corpus). This is the stability guarantee: if someone
    // hand-edits the manifest or the hash algorithm changes, this fails loudly.
    for (const [text, url] of Object.entries(audioManifest)) {
      expect(url, `manifest url for "${text}"`).toBe(clipUrl(text));
    }
  });

  it("keys are whitespace-normalized (match how speak() looks them up)", () => {
    for (const key of Object.keys(audioManifest)) {
      expect(key, `manifest key "${key}" is not normalized`).toBe(normalizeText(key));
    }
  });

  it("has no orphan manifest keys (every key is a real course string)", () => {
    const courseSet = new Set(azStrings);
    const orphans = Object.keys(audioManifest).filter((k) => !courseSet.has(k));
    expect(orphans, `manifest keys not in the course: ${orphans.join(", ")}`).toEqual([]);
  });

  it("audioClip() resolves via whitespace-normalized lookup", () => {
    const [firstKey] = Object.keys(audioManifest);
    expect(firstKey).toBeTruthy();
    // Extra surrounding/internal spaces must still resolve (mirrors speak() calls).
    expect(audioClip(`  ${firstKey}  `)).toBe(audioManifest[firstKey]);
    expect(audioClip("definitely-not-a-course-string")).toBeUndefined();
  });

  // AC3: the loud gate. In "full" coverage EVERY course string must map to a clip
  // — so a future WF04-style content addition that ships text without audio fails
  // CI here. In "sample" coverage (only u1 committed before the human Azure run)
  // we require the sample (u1) to be fully covered but tolerate the rest, keeping
  // the gate green until the generator runs. The marker is in the generated file.
  it("coverage gate: full ⇒ all course strings covered; sample ⇒ u1 fully covered", () => {
    expect(["full", "sample"]).toContain(AUDIO_COVERAGE);
    if (AUDIO_COVERAGE === "full") {
      const missing = azStrings.filter((s) => !audioClip(s));
      expect(missing, `strings with no audio: ${missing.slice(0, 20).join(", ")}`).toEqual([]);
    } else {
      const u1 = UNITS[0];
      const u1Strings = [
        ...u1.vocab.map((v) => normalizeText(v.az)),
        ...u1.phrases.map((p) => normalizeText(p.az)),
      ];
      const missing = u1Strings.filter((s) => !audioClip(s));
      expect(missing, `u1 strings missing from sample: ${missing.join(", ")}`).toEqual([]);
      expect(Object.keys(audioManifest).length).toBeGreaterThan(0);
    }
  });
});
