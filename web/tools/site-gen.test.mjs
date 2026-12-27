// site-gen.test.mjs — smoke + drift guard for the WF07 marketing/SEO generator.
//
// Runs the SAME generator the CLI runs (imports UNITS from content.ts, the single
// source of truth) and asserts the structural guarantees the contract requires:
// page count, hreflang pairing, no missing glosses, unique meta, valid audio wiring,
// and NO "Duolingo" anywhere (brand hygiene). The drift test then proves the
// committed output under public/ is exactly what the generator produces now — so a
// content.ts change without re-running site-gen fails CI (AC1).
//
// Pure JS (.mjs) so it needs no tsconfig-for-tools plumbing; vitest transforms the
// TS `content.ts` import for us. It never calls loadUnits() (which spins up Vite) —
// it imports UNITS directly, exactly what loadUnits() would return.
import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve, join } from "node:path";
import { UNITS } from "../src/domain/content.ts";
import { generateSite, buildTopics, loadAudio, ORIGIN } from "./site-gen.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const PUBLIC = resolve(HERE, "..", "public");

const audio = loadAudio();
const { files, pages, topics } = generateSite({ units: UNITS, audio });

const html = (p) => files.get(p);
const topicPages = pages.filter((p) => p.kind === "topic");
const enTopics = topicPages.filter((p) => p.lang === "en");
const ruTopics = topicPages.filter((p) => p.lang === "ru");

describe("site-gen: structure", () => {
  it("emits one topic per course unit, in both languages (>= 20/lang)", () => {
    expect(topics.length).toBe(UNITS.length);
    expect(enTopics.length).toBe(UNITS.length);
    expect(ruTopics.length).toBe(UNITS.length);
    // Contract AC3 floor.
    expect(enTopics.length).toBeGreaterThanOrEqual(20);
  });

  it("emits both landings, both phrasebook indexes, both about pages, and a sitemap", () => {
    expect(html("start/index.html")).toBeTruthy();
    expect(html("ru/index.html")).toBeTruthy();
    expect(html("phrases/index.html")).toBeTruthy();
    expect(html("ru/phrases/index.html")).toBeTruthy();
    expect(html("about/index.html")).toBeTruthy();
    expect(html("ru/about/index.html")).toBeTruthy();
    expect(html("sitemap.xml")).toBeTruthy();
    // 25×2 topics + 2 landings + 2 indexes + 2 about = 56 HTML pages.
    expect(pages.length).toBe(UNITS.length * 2 + 6);
  });

  it("every generated file is well-formed enough (doctype/xml + closing tag)", () => {
    for (const [path, content] of files) {
      if (path.endsWith(".xml")) {
        expect(content.startsWith("<?xml")).toBe(true);
        expect(content).toContain("</urlset>");
      } else {
        expect(content.startsWith("<!doctype html>")).toBe(true);
        expect(content.trimEnd().endsWith("</html>")).toBe(true);
        expect(content).toContain("<title>");
        expect(content).toContain('rel="canonical"');
        expect(content).toContain('<link rel="stylesheet" href="/site.css"/>');
      }
    }
  });
});

describe("site-gen: hreflang pairing (en <-> ru)", () => {
  it("every topic page declares an en, ru, and x-default alternate, and its partner exists", () => {
    for (const t of topics) {
      const en = html(`phrases/${t.slug}/index.html`);
      const ru = html(`ru/phrases/${t.slug}/index.html`);
      expect(en, `EN ${t.slug}`).toBeTruthy();
      expect(ru, `RU ${t.slug}`).toBeTruthy();
      for (const doc of [en, ru]) {
        expect(doc).toContain(`hreflang="en" href="${ORIGIN}/phrases/${t.slug}/"`);
        expect(doc).toContain(`hreflang="ru" href="${ORIGIN}/ru/phrases/${t.slug}/"`);
        expect(doc).toContain(`hreflang="x-default"`);
      }
    }
  });

  it("landing + phrasebook-index hreflang pairs resolve both ways", () => {
    expect(html("start/index.html")).toContain(`hreflang="ru" href="${ORIGIN}/ru/"`);
    expect(html("ru/index.html")).toContain(`hreflang="en" href="${ORIGIN}/start/"`);
    expect(html("phrases/index.html")).toContain(`hreflang="ru" href="${ORIGIN}/ru/phrases/"`);
    expect(html("ru/phrases/index.html")).toContain(`hreflang="en" href="${ORIGIN}/phrases/"`);
  });

  it("sitemap lists the app root + every page with xhtml:link alternates", () => {
    const sm = html("sitemap.xml");
    expect(sm).toContain(`<loc>${ORIGIN}/</loc>`);
    for (const t of topics) {
      expect(sm).toContain(`<loc>${ORIGIN}/phrases/${t.slug}/</loc>`);
      expect(sm).toContain(`<loc>${ORIGIN}/ru/phrases/${t.slug}/</loc>`);
    }
    expect(sm).toContain('xmlns:xhtml="http://www.w3.org/1999/xhtml"');
    expect(sm).toContain(`<xhtml:link rel="alternate" hreflang="ru"`);
    // Every non-root page carries a full en/ru/x-default triple. Non-root pages =
    // 2 landings + 2 phrasebook indexes + 2 about + topics×2 (the app root "/" has
    // no x-default alternate).
    const pairs = (sm.match(/hreflang="x-default"/g) || []).length;
    expect(pairs).toBe(UNITS.length * 2 + 6);
  });
});

describe("site-gen: no missing glosses", () => {
  it("every phrase row on every topic (both langs) has a non-empty AZ + gloss", () => {
    const built = buildTopics(UNITS);
    for (const t of built) {
      expect(t.rows.length).toBeGreaterThanOrEqual(8); // "8–15 phrases" floor
      for (const r of t.rows) {
        expect(r.az.trim().length, `${t.slug} az`).toBeGreaterThan(0);
        expect(r.en.trim().length, `${t.slug} en gloss for ${r.az}`).toBeGreaterThan(0);
        expect(r.ru.trim().length, `${t.slug} ru gloss for ${r.az}`).toBeGreaterThan(0);
      }
      // Each topic has at least one usage note in both languages.
      expect(t.notesEn.length, `${t.slug} EN notes`).toBeGreaterThan(0);
      expect(t.notesRu.length, `${t.slug} RU notes`).toBeGreaterThan(0);
    }
  });

  it("rendered topic tables print every gloss (no empty gloss cell)", () => {
    for (const t of topics) {
      const doc = html(`phrases/${t.slug}/index.html`);
      expect(doc).not.toContain('<td class="gloss"></td>');
    }
  });
});

describe("site-gen: unique per-page meta", () => {
  it("every topic page has a distinct title and description", () => {
    const titles = new Set();
    const descs = new Set();
    for (const p of enTopics) {
      const doc = html(p.path);
      const title = doc.match(/<title>([^<]+)<\/title>/)[1];
      const desc = doc.match(/name="description" content="([^"]+)"/)[1];
      expect(titles.has(title), `dup title ${title}`).toBe(false);
      expect(descs.has(desc), `dup desc`).toBe(false);
      titles.add(title);
      descs.add(desc);
    }
    expect(titles.size).toBe(enTopics.length);
  });

  it("landing carries WebSite + Course + FAQPage JSON-LD; topics carry BreadcrumbList", () => {
    const landing = html("start/index.html");
    expect(landing).toContain('"@type":"WebSite"');
    expect(landing).toContain('"@type":"Course"');
    expect(landing).toContain('"@type":"FAQPage"');
    for (const t of topics) {
      expect(html(`phrases/${t.slug}/index.html`)).toContain('"@type":"BreadcrumbList"');
    }
  });
});

describe("site-gen: audio wiring (sample-mode safe)", () => {
  it("a phrase with a present clip renders a play button pointing at a real file", () => {
    // Build the reverse map of what audio the generator knows about.
    let checked = 0;
    for (const t of buildTopics(UNITS)) {
      const doc = html(`phrases/${t.slug}/index.html`);
      for (const r of t.rows) {
        const norm = r.az.replace(/\s+/g, " ").trim();
        const url = audio.get(norm);
        if (url) {
          expect(doc, `${t.slug} btn for ${r.az}`).toContain(`data-audio="${url}"`);
          expect(existsSync(join(PUBLIC, url)), `file ${url}`).toBe(true);
          checked++;
        }
      }
    }
    // The committed u1 sample set means at least a handful must be wired.
    expect(checked).toBeGreaterThan(0);
  });

  it("a topic with zero present clips shows no audio column or button", () => {
    // numbers (u4) has no committed audio in sample-mode.
    const numbers = topics.find((t) => t.slug === "numbers");
    expect(numbers).toBeTruthy();
    const doc = html(`phrases/${numbers.slug}/index.html`);
    expect(doc).not.toContain("audio-btn");
    expect(doc).not.toContain('<td class="audio">');
  });
});

describe("site-gen: brand/legal hygiene", () => {
  it("NO output file contains the word Duolingo (case-insensitive)", () => {
    for (const [path, content] of files) {
      expect(content.toLowerCase().includes("duolingo"), `Duolingo in ${path}`).toBe(false);
    }
  });
});

describe("site-gen: committed output is up to date (drift guard, AC1)", () => {
  it("every generated file matches the committed file under public/", () => {
    const drifted = [];
    for (const [rel, content] of files) {
      const abs = join(PUBLIC, rel);
      const onDisk = existsSync(abs) ? readFileSync(abs, "utf8") : null;
      if (onDisk !== content) drifted.push(rel);
    }
    expect(
      drifted,
      `Regenerate the site: \`node tools/site-gen.mjs\`. Drifted:\n${drifted.join("\n")}`,
    ).toEqual([]);
  });
});
