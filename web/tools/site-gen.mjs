// site-gen.mjs — build-time static generator for the Dilim marketing + SEO site.
//
// WF07. Renders plain HTML documents (no framework, no client JS beyond a tiny
// audio-play + install-CTA sniff) from the SAME course corpus the app teaches
// (`src/domain/content.ts`), so content.ts is the single source of truth: add a
// unit later and `node tools/site-gen.mjs` regenerates the whole site cleanly.
//
// Output lives under web/public/ subfolders so `vite build` copies it verbatim to
// dist/ (WF01 pattern). The app itself stays at "/"; marketing is at /start (EN)
// and /ru (RU); the phrasebook at /phrases and /ru/phrases. These routes are
// navigateFallbackDenylist'd in vite.config so the service worker never serves the
// app shell for them (they load as real documents).
//
// Zero new deps: content is loaded through Vite's ssrLoadModule (already a dep, as
// in extract-corpus.mjs); pages are template literals; OG images are rasterized
// with `sharp` (a transitive dependency already present — build-time only, never
// shipped to the client). Deterministic: no Date.now / Math.random in output.
//
// Public API (imported by site-gen.test.ts):
//   loadUnits()                    -> UNITS array from content.ts (via Vite)
//   buildTopics(units)             -> topic model (slug, meta, phrases, notes…)
//   generateSite({units, audio})   -> Map<relPath, htmlOrXml> + page inventory
//   writeSite()                    -> generate + persist to public/ (+ OG PNGs)
//
// CLI: `node tools/site-gen.mjs [--check]`
//   (default) regenerate + write; `--check` writes nothing and exits non-zero if
//   the on-disk output would change (drift guard, mirrors audio-gen --check).

import { readFileSync, existsSync, mkdirSync, writeFileSync, readdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve, join } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = resolve(HERE, "..");
const PUBLIC = resolve(WEB_ROOT, "public");
const CORPUS = resolve(HERE, "corpus.json");

// Canonical production origin (default Cloudflare Pages host). A human swaps this
// for the custom domain post-launch — the WF01 runbook lists the edit sites; this
// is one more. Kept as a single constant so canonical/hreflang/OG/sitemap agree.
export const ORIGIN = "https://dilim.pages.dev";

// Brand — mirrors the app + WF01 og-cover. No "Duolingo" anywhere (GLOBAL-CONTRACT
// §12): the public formula is "the language app for Azerbaijani".
const BRAND = "Dilim";
const FEEDBACK_EMAIL = "hello.dilim@proton.me"; // matches AboutSheet placeholder channel

// Optional GoatCounter (WF03) — same anonymous, cookieless count.js the app uses.
// OFF by default so the privacy invariant holds (fully functional with telemetry
// unset). A human sets DILIM_GC_SITE at generation time to bake the snippet in.
const GC_SITE = process.env.DILIM_GC_SITE || "";

// ---------------------------------------------------------------------------
// Topic model: one phrasebook topic per course unit. Each carries the slug used
// in the URL, the SEO target queries (EN + RU), and related-topic slugs for
// internal linking. Title/subtitle/phrases/grammar come straight from the unit.
// ---------------------------------------------------------------------------

// Per-unit slug + query targets. Ordered like the course. Slugs are stable URL
// keys (do not rename casually — they are the canonical page addresses).
const TOPIC_META = {
  u1: { slug: "greetings", topicEn: "Greetings", topicRu: "Приветствия",
    queriesEn: ["how to say hello in azerbaijani", "azerbaijani greetings", "thank you in azerbaijani"],
    queriesRu: ["привет по-азербайджански", "азербайджанские приветствия", "спасибо на азербайджанском"] },
  u2: { slug: "people-pronouns", topicEn: "People & pronouns", topicRu: "Люди и местоимения",
    queriesEn: ["azerbaijani pronouns", "i you he in azerbaijani", "what is your name in azerbaijani"],
    queriesRu: ["азербайджанские местоимения", "как тебя зовут по-азербайджански"] },
  u3: { slug: "to-be-questions", topicEn: "To be & questions", topicRu: "Связка и вопросы",
    queriesEn: ["azerbaijani question words", "what is this in azerbaijani", "azerbaijani to be verb"],
    queriesRu: ["вопросительные слова азербайджанский", "что это по-азербайджански"] },
  u4: { slug: "numbers", topicEn: "Numbers 1–100", topicRu: "Числа 1–100",
    queriesEn: ["azerbaijani numbers", "count to 100 in azerbaijani", "how much is this in azerbaijani"],
    queriesRu: ["числа на азербайджанском", "счёт по-азербайджански"] },
  u5: { slug: "family", topicEn: "Family", topicRu: "Семья",
    queriesEn: ["family words in azerbaijani", "mother father in azerbaijani", "i have a sister azerbaijani"],
    queriesRu: ["семья по-азербайджански", "мама папа на азербайджанском"] },
  u6: { slug: "food-drink", topicEn: "Food & drink", topicRu: "Еда и напитки",
    queriesEn: ["food in azerbaijani", "order food in azerbaijani", "the bill please in azerbaijani"],
    queriesRu: ["еда по-азербайджански", "заказать еду на азербайджанском"] },
  u7: { slug: "days-time", topicEn: "Days & time", topicRu: "Дни и время",
    queriesEn: ["days of the week in azerbaijani", "what time is it in azerbaijani", "today tomorrow azerbaijani"],
    queriesRu: ["дни недели по-азербайджански", "который час на азербайджанском"] },
  u8: { slug: "colors-adjectives", topicEn: "Colors & adjectives", topicRu: "Цвета и прилагательные",
    queriesEn: ["colors in azerbaijani", "azerbaijani adjectives", "red blue green in azerbaijani"],
    queriesRu: ["цвета по-азербайджански", "прилагательные азербайджанский"] },
  u9: { slug: "around-town", topicEn: "Around town & travel", topicRu: "По городу и в пути",
    queriesEn: ["where is the hotel in azerbaijani", "azerbaijani directions", "taxi in azerbaijani"],
    queriesRu: ["где отель по-азербайджански", "направления на азербайджанском"] },
  u10: { slug: "verbs", topicEn: "Verbs & sentences", topicRu: "Глаголы и предложения",
    queriesEn: ["azerbaijani verbs", "i love you in azerbaijani", "do you speak english in azerbaijani"],
    queriesRu: ["азербайджанские глаголы", "я тебя люблю по-азербайджански"] },
  u11: { slug: "body-health", topicEn: "Body & health", topicRu: "Тело и здоровье",
    queriesEn: ["body parts in azerbaijani", "my head hurts in azerbaijani", "i am sick azerbaijani"],
    queriesRu: ["части тела по-азербайджански", "у меня болит голова на азербайджанском"] },
  u12: { slug: "clothing", topicEn: "Clothing", topicRu: "Одежда",
    queriesEn: ["clothes in azerbaijani", "azerbaijani clothing words"],
    queriesRu: ["одежда по-азербайджански"] },
  u13: { slug: "animals", topicEn: "Animals", topicRu: "Животные",
    queriesEn: ["animals in azerbaijani", "cat dog in azerbaijani"],
    queriesRu: ["животные по-азербайджански", "кошка собака на азербайджанском"] },
  u14: { slug: "home-furniture", topicEn: "Home & furniture", topicRu: "Дом и мебель",
    queriesEn: ["house words in azerbaijani", "furniture in azerbaijani", "where is the key azerbaijani"],
    queriesRu: ["дом по-азербайджански", "мебель на азербайджанском"] },
  u15: { slug: "going-places", topicEn: "Going places", topicRu: "Куда идём",
    queriesEn: ["where are you going in azerbaijani", "to baku in azerbaijani", "azerbaijani dative case"],
    queriesRu: ["куда идёшь по-азербайджански", "в баку на азербайджанском"] },
  u16: { slug: "months-seasons", topicEn: "Months & seasons", topicRu: "Месяцы и времена года",
    queriesEn: ["months in azerbaijani", "seasons in azerbaijani", "spring summer in azerbaijani"],
    queriesRu: ["месяцы по-азербайджански", "времена года на азербайджанском"] },
  u17: { slug: "permission-needs", topicEn: "Permission & needs", topicRu: "Разрешение и просьбы",
    queriesEn: ["may i in azerbaijani", "can i pay by card azerbaijani", "i need help in azerbaijani"],
    queriesRu: ["можно по-азербайджански", "картой можно на азербайджанском"] },
  u18: { slug: "verbs-all-persons", topicEn: "Verbs — all persons", topicRu: "Глаголы — все лица",
    queriesEn: ["azerbaijani verb conjugation", "i live in baku in azerbaijani", "we go in azerbaijani"],
    queriesRu: ["спряжение глаголов азербайджанский", "я живу в баку по-азербайджански"] },
  u19: { slug: "at-the-market", topicEn: "At the market", topicRu: "На базаре",
    queriesEn: ["shopping in azerbaijani", "how much is this in azerbaijani", "expensive cheap in azerbaijani"],
    queriesRu: ["покупки по-азербайджански", "сколько это стоит на азербайджанском"] },
  u20: { slug: "the-past", topicEn: "The past (yesterday)", topicRu: "Прошлое (вчера)",
    queriesEn: ["azerbaijani past tense", "what did you do yesterday in azerbaijani", "i went in azerbaijani"],
    queriesRu: ["прошедшее время азербайджанский", "что ты вчера делал по-азербайджански"] },
  u21: { slug: "jobs-work", topicEn: "Jobs & work", topicRu: "Профессии и работа",
    queriesEn: ["jobs in azerbaijani", "what do you do in azerbaijani", "professions in azerbaijani"],
    queriesRu: ["профессии по-азербайджански", "кем ты работаешь на азербайджанском"] },
  u22: { slug: "health-pharmacy", topicEn: "Health & pharmacy", topicRu: "Здоровье и аптека",
    queriesEn: ["pharmacy in azerbaijani", "call a doctor in azerbaijani", "where is the pharmacy azerbaijani"],
    queriesRu: ["аптека по-азербайджански", "вызовите врача на азербайджанском"] },
  u23: { slug: "transport-taxi", topicEn: "Transport & taxi", topicRu: "Транспорт и такси",
    queriesEn: ["taxi in azerbaijani", "stop here in azerbaijani", "azerbaijani transport words"],
    queriesRu: ["такси по-азербайджански", "остановите здесь на азербайджанском"] },
  u24: { slug: "daily-life", topicEn: "Home & daily life", topicRu: "Дом и повседневная жизнь",
    queriesEn: ["daily routine in azerbaijani", "please wait in azerbaijani", "azerbaijani polite requests"],
    queriesRu: ["распорядок дня по-азербайджански", "подождите пожалуйста на азербайджанском"] },
  u25: { slug: "yard-daycare", topicEn: "Yard & daycare", topicRu: "Двор и детский сад",
    queriesEn: ["daycare in azerbaijani", "let's play in azerbaijani", "be careful in azerbaijani"],
    queriesRu: ["детский сад по-азербайджански", "давай поиграем на азербайджанском"] },
};

// ---------------------------------------------------------------------------
// Small HTML helpers
// ---------------------------------------------------------------------------

const esc = (s) =>
  String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

// Normalize exactly like the audio hashing does (must match audio-hash.mjs so a
// phrase resolves to its clip). Imported lazily to keep this file loadable without
// the corpus present (the test injects audio explicitly).
const normText = (t) => String(t).replace(/\s+/g, " ").trim();

// ---------------------------------------------------------------------------
// Data loading
// ---------------------------------------------------------------------------

// Load UNITS from content.ts through Vite (extensionless TS imports + no DOM),
// exactly like extract-corpus.mjs. Returns the raw authored units.
export async function loadUnits() {
  const { createServer } = await import("vite");
  const server = await createServer({
    configFile: false,
    root: WEB_ROOT,
    logLevel: "silent",
    server: { middlewareMode: true, hmr: false },
    optimizeDeps: { noDiscovery: true },
  });
  try {
    const mod = await server.ssrLoadModule("/src/domain/content.ts");
    return mod.UNITS;
  } finally {
    await server.close();
  }
}

// Build the audio lookup: text -> clip URL, but ONLY for clips whose mp3 actually
// exists on disk (sample-mode: WF05 shipped u1 only; full-mode after H3). This is
// what makes audio buttons appear per AC5 without ever pointing at a 404.
export function loadAudio({ corpusPath = CORPUS, audioDir = resolve(PUBLIC, "audio") } = {}) {
  const byText = new Map();
  if (!existsSync(corpusPath)) return byText;
  let corpus;
  try {
    corpus = JSON.parse(readFileSync(corpusPath, "utf8"));
  } catch {
    return byText;
  }
  const present = new Set(
    existsSync(audioDir)
      ? readdirSync(audioDir).filter((f) => f.endsWith(".mp3")).map((f) => f.replace(/\.mp3$/, ""))
      : [],
  );
  for (const e of corpus.entries || []) {
    const hash = e.url.replace(/^\/audio\//, "").replace(/\.mp3$/, "");
    if (present.has(hash)) byText.set(normText(e.text), e.url);
  }
  return byText;
}

// ---------------------------------------------------------------------------
// Topic transformation
// ---------------------------------------------------------------------------

// Turn authored units into the page model. Merges vocab + phrases into one phrase
// list per topic (vocab words carry their emoji; phrases don't). Derives usage
// notes by splitting the unit grammar into 2–3 sentence-ish chunks.
export function buildTopics(units) {
  return units.map((unit, i) => {
    const meta = TOPIC_META[unit.id];
    if (!meta) throw new Error(`site-gen: no TOPIC_META for unit ${unit.id} — add it`);
    // Phrase rows: vocab first (with emoji), then example phrases. Cap generously
    // (all rows kept; A1 units are already ~12–24 items — well within "8–15+").
    const rows = [
      ...unit.vocab.map((v) => ({ az: v.az, en: v.en, ru: v.ru, emoji: v.emoji || "" })),
      ...unit.phrases.map((p) => ({ az: p.az, en: p.en, ru: p.ru, emoji: "" })),
    ];
    return {
      id: unit.id,
      index: i,
      slug: meta.slug,
      icon: unit.icon,
      topicEn: meta.topicEn,
      topicRu: meta.topicRu,
      subtitleEn: unit.subtitle,
      subtitleRu: unit.subtitleRu,
      grammarEn: unit.grammar,
      grammarRu: unit.grammarRu,
      notesEn: splitNotes(unit.grammar),
      notesRu: splitNotes(unit.grammarRu),
      rows,
      queriesEn: meta.queriesEn,
      queriesRu: meta.queriesRu,
    };
  });
}

// Split a grammar blob into up to 3 usage notes on sentence boundaries. Keeps
// abbreviations intact well enough for display (this is prose, not parsing).
function splitNotes(grammar) {
  const parts = String(grammar)
    .split(/(?<=[.!?])\s+(?=[A-ZА-ЯËÖÜÇĞŞİ“"])/u)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.slice(0, 3);
}

// Related topics = neighbours in the course order (previous + next few), which are
// pedagogically adjacent. Gives every page 2–4 internal links.
function relatedTopics(topics, idx) {
  const picks = [idx - 1, idx + 1, idx + 2].filter((j) => j >= 0 && j < topics.length && j !== idx);
  return picks.map((j) => topics[j]);
}

// ---------------------------------------------------------------------------
// Shared page chrome
// ---------------------------------------------------------------------------

// Inline Nar mascot (same artwork as public/icon.svg, simplified). Small, so it
// ships inline on every page with no extra request.
function narSvg(cls = "nar", size = 34) {
  return `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 100 100" role="img" aria-label="Nar the pomegranate">
<path d="M50 6 C50 -2 64 -6 74 2 C68 16 58 22 50 20 Z" fill="#1AA34A"/>
<circle cx="50" cy="56" r="40" fill="#C0143C"/>
<circle cx="38" cy="50" r="6" fill="#fff"/><circle cx="62" cy="50" r="6" fill="#fff"/>
<circle cx="39" cy="51" r="3" fill="#2b2030"/><circle cx="63" cy="51" r="3" fill="#2b2030"/>
<path d="M41 64 q9 9 18 0" stroke="#7a1228" stroke-width="3" fill="none" stroke-linecap="round"/></svg>`;
}

// The GoatCounter snippet (WF03 parity) — only when a site code is configured.
function analyticsSnippet() {
  if (!GC_SITE) return "";
  return `<script data-goatcounter="https://${esc(GC_SITE)}.goatcounter.com/count" async src="//gc.zgo.at/count.js"></script>`;
}

// Tiny inline script: wire audio-button clicks + the install-CTA sniff. No deps,
// runs after parse, fully optional (page works with JS off — buttons just no-op).
const PAGE_JS = `<script>
(function(){
  // Play a phrase clip on click (data-audio holds the /audio/<hash>.mp3 url).
  document.addEventListener('click',function(e){
    var b=e.target.closest('[data-audio]'); if(!b) return;
    try{ var a=new Audio(b.getAttribute('data-audio')); a.play(); }catch(_){}
  });
  // Install-CTA: if the browser fires beforeinstallprompt, reveal the button.
  var dp=null, btn=document.getElementById('installBtn');
  window.addEventListener('beforeinstallprompt',function(e){ e.preventDefault(); dp=e; if(btn) btn.hidden=false; });
  if(btn) btn.addEventListener('click',function(){ if(dp){ dp.prompt(); dp=null; btn.hidden=true; } });
})();
</script>`;

// Full HTML document shell. `head` receives per-page meta; `body` the content.
function page({ lang, title, description, canonical, hreflang, ogImage, jsonLd, body }) {
  const alts = hreflang
    .map((h) => `<link rel="alternate" hreflang="${h.lang}" href="${esc(h.href)}"/>`)
    .join("\n    ");
  const ld = jsonLd
    ? `<script type="application/ld+json">${JSON.stringify(jsonLd)}</script>`
    : "";
  return `<!doctype html>
<html lang="${lang}">
  <head>
    <meta charset="UTF-8"/>
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover"/>
    <title>${esc(title)}</title>
    <meta name="description" content="${esc(description)}"/>
    <link rel="canonical" href="${esc(canonical)}"/>
    ${alts}
    <link rel="icon" type="image/svg+xml" href="/icon.svg"/>
    <link rel="apple-touch-icon" href="/apple-touch-icon.png"/>
    <meta name="theme-color" content="#C0143C" media="(prefers-color-scheme: light)"/>
    <meta name="theme-color" content="#16171b" media="(prefers-color-scheme: dark)"/>
    <meta property="og:type" content="website"/>
    <meta property="og:site_name" content="${BRAND}"/>
    <meta property="og:title" content="${esc(title)}"/>
    <meta property="og:description" content="${esc(description)}"/>
    <meta property="og:url" content="${esc(canonical)}"/>
    <meta property="og:image" content="${esc(ORIGIN + ogImage)}"/>
    <meta property="og:image:width" content="1200"/>
    <meta property="og:image:height" content="630"/>
    <meta name="twitter:card" content="summary_large_image"/>
    <meta name="twitter:image" content="${esc(ORIGIN + ogImage)}"/>
    <link rel="stylesheet" href="/site.css"/>
    ${ld}
    ${analyticsSnippet()}
  </head>
  <body>
${body}
${PAGE_JS}
  </body>
</html>
`;
}

// Header + footer are shared; `L` is the localized string bundle for the language.
function header(L, appHref) {
  return `<header class="site-header"><div class="wrap">
  <a class="brand" href="${L.homeHref}">${narSvg("nar", 34)}<span>${BRAND}</span></a>
  <nav>
    <a href="${L.phrasesHref}">${esc(L.navPhrasebook)}</a>
    <a class="langswitch" href="${L.altHome}" hreflang="${L.altLang}">${esc(L.altLabel)}</a>
    <a class="btn btn-primary" href="${appHref}" style="min-height:40px;padding:8px 18px;font-size:0.95rem">${esc(L.navOpenApp)}</a>
  </nav>
</div></header>`;
}

function footer(L) {
  return `<footer class="site-footer"><div class="wrap">
  <div>© ${BRAND} · ${esc(L.footerTagline)}</div>
  <nav>
    <a href="${L.aboutHref}">${esc(L.navAbout)}</a>
    <a href="${L.phrasesHref}">${esc(L.navPhrasebook)}</a>
    <a href="mailto:${FEEDBACK_EMAIL}">${esc(L.navFeedback)}</a>
    <a href="/">${esc(L.navOpenApp)}</a>
    <a class="langswitch" href="${L.altHome}" hreflang="${L.altLang}">${esc(L.altLabel)}</a>
  </nav>
</div></footer>`;
}

// ---------------------------------------------------------------------------
// Localized copy bundles (EN / RU). Every user-facing site string lives here in
// both languages (site-parity is asserted by the test). Course strings stay AZ.
// ---------------------------------------------------------------------------

const COPY = {
  en: {
    lang: "en",
    homeHref: "/start/",
    phrasesHref: "/phrases/",
    aboutHref: "/about/",
    altHome: "/ru/",
    altLang: "ru",
    altLabel: "Рус",
    navPhrasebook: "Phrasebook",
    navAbout: "About",
    navFeedback: "Feedback",
    navOpenApp: "Open the app",
    footerTagline: "Learn Azerbaijani, free and offline.",
    heroTitle: "Learn Azerbaijani, for real",
    heroTagline: "The free, offline language app for Azerbaijani. Bite-sized A1 lessons, real audio, no account. 5 minutes a day.",
    ctaStart: "Start learning — free",
    ctaInstall: "Install app",
    ctaPhrasebook: "Browse the phrasebook",
    featTitle: "Why Dilim",
    features: [
      { ico: "🆓", h: "Completely free", p: "The full A1 course, every lesson, no paywall and no account. Your progress lives on your device." },
      { ico: "📴", h: "Works offline", p: "Install it once and learn on the metro, on a plane, anywhere. No connection needed after the first load." },
      { ico: "🔊", h: "Real Azerbaijani audio", p: "Hear native az-AZ pronunciation, not a robotic Turkish stand-in. Replay any word slowly." },
      { ico: "🧠", h: "Spaced repetition", p: "A smart review system brings words back right before you forget them, so they actually stick." },
    ],
    shotsTitle: "A quick look",
    shots: [
      { file: "/shots/home-en.png", cap: "Your learning path" },
      { file: "/shots/lesson-en.png", cap: "Bite-sized exercises" },
      { file: "/shots/words-en.png", cap: "Every word you know" },
      { file: "/shots/profile-en.png", cap: "Streaks & progress" },
    ],
    howTitle: "How it works",
    steps: [
      { b: "Pick your language", s: "Learn Azerbaijani through English or Russian — your choice, switch anytime." },
      { b: "5 minutes a day", s: "Short lessons build real sentences from day one: greetings, numbers, food, taxi, pharmacy." },
      { b: "Practice the hard bits", s: "Spaced repetition and per-unit reviews focus on exactly the words you keep missing." },
      { b: "Survival Azerbaijani in ~8 weeks", s: "Finish the A1 course and handle everyday life in Baku — shops, directions, small talk." },
    ],
    faqTitle: "Honest questions",
    faqs: [
      { q: "Is it really free?", a: "Yes. The entire A1 course is free, with no ads, no paywall, and no account. There is nothing to buy." },
      { q: "Where is my data?", a: "On your device, in your browser's local storage. Dilim has no login and no server storing your progress. Anonymous, cookieless usage counts help us see which lessons work — nothing that identifies you." },
      { q: "How do I install it on iPhone?", a: "Open dilim in Safari, tap the Share button, then “Add to Home Screen”. It then opens full-screen like a normal app and works offline." },
      { q: "Do I need an internet connection?", a: "Only for the first load. After that the app and its audio are cached, so lessons work fully offline." },
      { q: "Is this an official Azerbaijani government app?", a: "No. Dilim is an independent, free project made to fill the gap — there was no good structured Azerbaijani course, so we built one." },
    ],
    phrasebookTitle: "Azerbaijani phrasebook",
    phrasebookLead: "Free, topic-by-topic Azerbaijani phrases with English translations — pulled straight from the Dilim course. Tap a topic to see the words, then learn them properly in the app.",
    topicsHeading: "Topics",
    colAz: "Azerbaijani",
    colGloss: "English",
    colAudio: "Audio",
    notesHeading: "Good to know",
    relatedHeading: "Related topics",
    topicCtaTitle: "Learn these words properly",
    topicCtaBody: "Reading a list is a start — Dilim makes them stick with audio, spaced repetition, and 4-minute lessons.",
    topicCtaBtn: "Open this lesson in the app",
    crumbHome: "Home",
    crumbPhrasebook: "Phrasebook",
    playLabel: (az) => `Play “${az}”`,
    aboutTitle: "About Dilim",
    aboutBody: [
      "Dilim is a free app for learning Azerbaijani at the A1 (beginner) level. It teaches the language the way you actually use it — greetings, numbers, family, food, getting around Baku, the pharmacy, the market — in short lessons you can do in five minutes.",
      "It exists because there wasn’t a good, structured, free Azerbaijani course anywhere. Most big apps skip Azerbaijani entirely. Dilim fills that gap: a full A1 curriculum with native audio, spaced repetition, and streaks — the mechanics that make daily practice work — with no account and no cost.",
      "Your progress stays on your device. There is no login, no personal data collection, and no ads. The app works offline once installed. We keep anonymous, cookieless counts of which lessons are used so we can improve them; nothing identifies you.",
      "Dilim is made by a small independent team. Mascot: Nar, the pomegranate — Azerbaijan’s national fruit.",
    ],
    aboutPrivacyH: "Privacy",
    aboutFeedbackH: "Feedback",
    aboutFeedbackBody: "Found a mistake in a translation, or want a topic added? Email",
  },
  ru: {
    lang: "ru",
    homeHref: "/ru/",
    phrasesHref: "/ru/phrases/",
    aboutHref: "/ru/about/",
    altHome: "/start/",
    altLang: "en",
    altLabel: "Eng",
    navPhrasebook: "Разговорник",
    navAbout: "О приложении",
    navFeedback: "Обратная связь",
    navOpenApp: "Открыть приложение",
    footerTagline: "Учи азербайджанский бесплатно и офлайн.",
    heroTitle: "Выучи азербайджанский по-настоящему",
    heroTagline: "Бесплатное офлайн-приложение для азербайджанского. Короткие уроки A1, живое аудио, без аккаунта. 5 минут в день.",
    ctaStart: "Начать бесплатно",
    ctaInstall: "Установить приложение",
    ctaPhrasebook: "Открыть разговорник",
    featTitle: "Почему Dilim",
    features: [
      { ico: "🆓", h: "Полностью бесплатно", p: "Весь курс A1, все уроки — без платной стены и без аккаунта. Прогресс хранится на твоём устройстве." },
      { ico: "📴", h: "Работает офлайн", p: "Установи один раз и учись в метро, в самолёте, где угодно. После первой загрузки интернет не нужен." },
      { ico: "🔊", h: "Живое азербайджанское аудио", p: "Настоящее произношение az-AZ, а не турецкий робот-заменитель. Любое слово можно прослушать медленно." },
      { ico: "🧠", h: "Интервальное повторение", p: "Умная система возвращает слова прямо перед тем, как ты их забудешь, — и они закрепляются." },
    ],
    shotsTitle: "Как это выглядит",
    shots: [
      { file: "/shots/home-en.png", cap: "Твой путь обучения" },
      { file: "/shots/lesson-en.png", cap: "Короткие упражнения" },
      { file: "/shots/words-en.png", cap: "Все выученные слова" },
      { file: "/shots/profile-en.png", cap: "Streak и прогресс" },
    ],
    howTitle: "Как это работает",
    steps: [
      { b: "Выбери язык-основу", s: "Учи азербайджанский через русский или английский — на твой выбор, переключается в любой момент." },
      { b: "5 минут в день", s: "Короткие уроки строят живые фразы с первого дня: приветствия, числа, еда, такси, аптека." },
      { b: "Отрабатывай сложное", s: "Интервальное повторение и разборы юнитов фокусируются именно на тех словах, что даются тяжело." },
      { b: "Survival-азербайджанский за ~8 недель", s: "Пройди курс A1 и справляйся с повседневностью в Баку — магазины, дорога, small talk." },
    ],
    faqTitle: "Честные вопросы",
    faqs: [
      { q: "Это правда бесплатно?", a: "Да. Весь курс A1 бесплатный: без рекламы, без платной стены и без аккаунта. Покупать нечего." },
      { q: "Где мои данные?", a: "На твоём устройстве, в локальном хранилище браузера. У Dilim нет входа и нет сервера, который хранит твой прогресс. Анонимная статистика без кук помогает видеть, какие уроки работают, — ничего, что тебя идентифицирует." },
      { q: "Как установить на iPhone?", a: "Открой dilim в Safari, нажми кнопку «Поделиться», затем «На экран „Домой“». Дальше приложение открывается на весь экран как обычное и работает офлайн." },
      { q: "Нужен ли интернет?", a: "Только для первой загрузки. Потом приложение и аудио кешируются, и уроки работают полностью офлайн." },
      { q: "Это официальное государственное приложение?", a: "Нет. Dilim — независимый бесплатный проект, сделанный, чтобы закрыть пробел: хорошего структурированного курса азербайджанского не было, и мы его собрали." },
    ],
    phrasebookTitle: "Азербайджанский разговорник",
    phrasebookLead: "Бесплатные азербайджанские фразы по темам с русским переводом — прямо из курса Dilim. Открой тему, чтобы увидеть слова, а потом выучи их как следует в приложении.",
    topicsHeading: "Темы",
    colAz: "Азербайджанский",
    colGloss: "Русский",
    colAudio: "Аудио",
    notesHeading: "Полезно знать",
    relatedHeading: "Похожие темы",
    topicCtaTitle: "Выучи эти слова как следует",
    topicCtaBody: "Прочитать список — только начало. Dilim закрепляет слова аудио, интервальным повторением и 4-минутными уроками.",
    topicCtaBtn: "Открыть этот урок в приложении",
    crumbHome: "Главная",
    crumbPhrasebook: "Разговорник",
    playLabel: (az) => `Прослушать «${az}»`,
    aboutTitle: "О приложении Dilim",
    aboutBody: [
      "Dilim — бесплатное приложение для изучения азербайджанского на уровне A1 (начальный). Оно учит языку так, как ты им реально пользуешься: приветствия, числа, семья, еда, передвижение по Баку, аптека, базар — в коротких уроках по пять минут.",
      "Оно появилось, потому что хорошего, структурированного, бесплатного курса азербайджанского нигде не было. Большинство крупных приложений пропускают азербайджанский вовсе. Dilim закрывает этот пробел: полный курс A1 с живым аудио, интервальным повторением и streak-механиками, которые делают ежедневную практику рабочей, — без аккаунта и бесплатно.",
      "Прогресс остаётся на твоём устройстве. Нет входа, нет сбора персональных данных и нет рекламы. После установки приложение работает офлайн. Мы ведём анонимную статистику без кук о том, какие уроки используются, чтобы их улучшать; ничто тебя не идентифицирует.",
      "Dilim делает небольшая независимая команда. Маскот — Нар, гранат, национальный фрукт Азербайджана.",
    ],
    aboutPrivacyH: "Приватность",
    aboutFeedbackH: "Обратная связь",
    aboutFeedbackBody: "Нашёл ошибку в переводе или хочешь добавить тему? Напиши на",
  },
};

// ---------------------------------------------------------------------------
// JSON-LD builders
// ---------------------------------------------------------------------------

function websiteLd(L) {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: BRAND,
    url: ORIGIN + L.homeHref,
    inLanguage: L.lang,
    description: L.heroTagline,
  };
}
function courseLd(L) {
  return {
    "@context": "https://schema.org",
    "@type": "Course",
    name: `${BRAND} — ${L.lang === "ru" ? "Азербайджанский A1" : "Azerbaijani A1"}`,
    description: L.heroTagline,
    inLanguage: "az",
    teaches: "Azerbaijani",
    isAccessibleForFree: true,
    provider: { "@type": "Organization", name: BRAND, url: ORIGIN },
    hasCourseInstance: {
      "@type": "CourseInstance",
      courseMode: "online",
      courseWorkload: "PT5M",
    },
  };
}
function faqLd(faqs) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqs.map((f) => ({
      "@type": "Question",
      name: f.q,
      acceptedAnswer: { "@type": "Answer", text: f.a },
    })),
  };
}
function breadcrumbLd(items) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((it, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: it.name,
      item: ORIGIN + it.href,
    })),
  };
}

// ---------------------------------------------------------------------------
// Page renderers
// ---------------------------------------------------------------------------

function renderLanding(L) {
  const canonical = ORIGIN + L.homeHref;
  const hreflang = [
    { lang: "en", href: ORIGIN + "/start/" },
    { lang: "ru", href: ORIGIN + "/ru/" },
    { lang: "x-default", href: ORIGIN + "/start/" },
  ];
  const features = L.features
    .map((f) => `<div class="feature"><div class="ico">${f.ico}</div><h3>${esc(f.h)}</h3><p>${esc(f.p)}</p></div>`)
    .join("\n      ");
  const shots = L.shots
    .map((s) => `<figure><img src="${s.file}" width="240" height="480" loading="lazy" alt="${esc(s.cap)} — ${BRAND}"/><figcaption>${esc(s.cap)}</figcaption></figure>`)
    .join("\n      ");
  const steps = L.steps
    .map((s) => `<li><b>${esc(s.b)}</b><span>${esc(s.s)}</span></li>`)
    .join("\n      ");
  const faqs = L.faqs
    .map((f) => `<details><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`)
    .join("\n      ");
  const chips = (L.lang === "ru"
    ? ["Бесплатно", "Офлайн", "Без аккаунта", "Полный A1", "Живое аудио"]
    : ["Free", "Offline", "No account", "Full A1", "Real audio"])
    .map((c) => `<li>${esc(c)}</li>`)
    .join("");

  const body = `${header(L, "/")}
<main class="wrap">
  <section class="hero">
    ${narSvg("hero-nar", 96)}
    <h1>${esc(L.heroTitle)}</h1>
    <ul class="chips">${chips}</ul>
    <p class="tagline">${esc(L.heroTagline)}</p>
    <div class="cta-row">
      <a class="btn btn-primary" href="/">${esc(L.ctaStart)}</a>
      <button class="btn btn-ghost" id="installBtn" hidden>${esc(L.ctaInstall)}</button>
      <a class="btn btn-ghost" href="${L.phrasesHref}">${esc(L.ctaPhrasebook)}</a>
    </div>
  </section>

  <section class="section" aria-labelledby="shots-h">
    <h2 id="shots-h">${esc(L.shotsTitle)}</h2>
    <div class="shots">
      ${shots}
    </div>
  </section>

  <section class="section" aria-labelledby="feat-h">
    <h2 id="feat-h">${esc(L.featTitle)}</h2>
    <div class="features">
      ${features}
    </div>
  </section>

  <section class="section" aria-labelledby="how-h">
    <h2 id="how-h">${esc(L.howTitle)}</h2>
    <ol class="steps">
      ${steps}
    </ol>
  </section>

  <section class="cta-card">
    <h2>${esc(L.ctaStart)}</h2>
    <p>${esc(L.heroTagline)}</p>
    <a class="btn btn-ghost" href="/">${esc(L.navOpenApp)}</a>
  </section>

  <section class="section faq" aria-labelledby="faq-h">
    <h2 id="faq-h">${esc(L.faqTitle)}</h2>
      ${faqs}
  </section>
</main>
${footer(L)}`;

  return page({
    lang: L.lang,
    title: L.lang === "ru"
      ? "Dilim — Учи азербайджанский бесплатно (A1, офлайн)"
      : "Dilim — Learn Azerbaijani free (A1, offline)",
    description: L.heroTagline,
    canonical,
    hreflang,
    ogImage: "/og-cover.png",
    jsonLd: [websiteLd(L), courseLd(L), faqLd(L.faqs)],
    body,
  });
}

function renderPhrasebookIndex(L, topics) {
  const canonical = ORIGIN + L.phrasesHref;
  const hreflang = [
    { lang: "en", href: ORIGIN + "/phrases/" },
    { lang: "ru", href: ORIGIN + "/ru/phrases/" },
    { lang: "x-default", href: ORIGIN + "/phrases/" },
  ];
  const base = L.lang === "ru" ? "/ru/phrases/" : "/phrases/";
  const cards = topics
    .map((t) => {
      const topic = L.lang === "ru" ? t.topicRu : t.topicEn;
      const sub = L.lang === "ru" ? t.subtitleRu : t.subtitleEn;
      return `<li><a class="topic-card" href="${base}${t.slug}/"><span class="ico">${t.icon}</span><span>${esc(topic)}<span class="sub">${esc(sub)}</span></span></a></li>`;
    })
    .join("\n      ");
  const crumbs = [
    { name: L.crumbHome, href: L.homeHref },
    { name: L.crumbPhrasebook, href: L.phrasesHref },
  ];
  const body = `${header(L, "/")}
<main class="wrap">
  <nav class="crumbs" aria-label="Breadcrumb"><a href="${L.homeHref}">${esc(L.crumbHome)}</a> › ${esc(L.crumbPhrasebook)}</nav>
  <h1>${esc(L.phrasebookTitle)}</h1>
  <p class="lead">${esc(L.phrasebookLead)}</p>
  <h2>${esc(L.topicsHeading)}</h2>
  <ul class="topic-grid">
      ${cards}
  </ul>
  <section class="cta-card">
    <h2>${esc(L.ctaStart)}</h2>
    <p>${esc(L.heroTagline)}</p>
    <a class="btn btn-ghost" href="/">${esc(L.navOpenApp)}</a>
  </section>
</main>
${footer(L)}`;
  return page({
    lang: L.lang,
    title: `${L.phrasebookTitle} — ${BRAND}`,
    description: L.phrasebookLead,
    canonical,
    hreflang,
    ogImage: "/og-cover.png",
    jsonLd: breadcrumbLd(crumbs),
    body,
  });
}

function renderTopic(L, topics, topic, audio) {
  const isRu = L.lang === "ru";
  const base = isRu ? "/ru/phrases/" : "/phrases/";
  const canonical = ORIGIN + base + topic.slug + "/";
  const hreflang = [
    { lang: "en", href: ORIGIN + "/phrases/" + topic.slug + "/" },
    { lang: "ru", href: ORIGIN + "/ru/phrases/" + topic.slug + "/" },
    { lang: "x-default", href: ORIGIN + "/phrases/" + topic.slug + "/" },
  ];
  const topicName = isRu ? topic.topicRu : topic.topicEn;
  const notes = isRu ? topic.notesRu : topic.notesEn;
  const anyAudio = topic.rows.some((r) => audio.has(normText(r.az)));

  const rows = topic.rows
    .map((r) => {
      const gloss = isRu ? r.ru : r.en;
      const clip = audio.get(normText(r.az));
      const audioCell = anyAudio
        ? clip
          ? `<td class="audio"><button class="audio-btn" type="button" data-audio="${esc(clip)}" aria-label="${esc(L.playLabel(r.az))}">🔊</button></td>`
          : `<td class="audio"></td>`
        : "";
      const emoji = r.emoji ? `${r.emoji} ` : "";
      return `<tr><td class="az">${emoji}${esc(r.az)}</td><td class="gloss">${esc(gloss)}</td>${audioCell}</tr>`;
    })
    .join("\n        ");

  const noteCards = notes.map((n) => `<div class="note">${esc(n)}</div>`).join("\n      ");
  const related = relatedTopics(topics, topic.index)
    .map((rt) => {
      const rn = isRu ? rt.topicRu : rt.topicEn;
      return `<li><a href="${base}${rt.slug}/">${rt.icon} ${esc(rn)}</a></li>`;
    })
    .join("");

  const audioHead = anyAudio ? `<th scope="col">${esc(L.colAudio)}</th>` : "";
  const crumbs = [
    { name: L.crumbHome, href: L.homeHref },
    { name: L.crumbPhrasebook, href: L.phrasesHref },
    { name: topicName, href: base + topic.slug + "/" },
  ];

  const title = isRu
    ? `${topicName} по-азербайджански — ${BRAND}`
    : `${topicName} in Azerbaijani — ${BRAND}`;
  const desc = isRu
    ? `Азербайджанские фразы: ${topicName.toLowerCase()}. ${topic.rows.length} слов и выражений с переводом на русский и живым аудио. Бесплатно, из курса Dilim.`
    : `Azerbaijani phrases for ${topicName.toLowerCase()}: ${topic.rows.length} words and expressions with English translations and real audio. Free, from the Dilim course.`;

  const body = `${header(L, "/")}
<main class="wrap">
  <nav class="crumbs" aria-label="Breadcrumb"><a href="${L.homeHref}">${esc(L.crumbHome)}</a> › <a href="${L.phrasesHref}">${esc(L.crumbPhrasebook)}</a> › ${esc(topicName)}</nav>
  <h1>${topic.icon} ${esc(topicName)}</h1>
  <p class="lead">${esc(isRu ? topic.subtitleRu : topic.subtitleEn)}</p>

  <div class="phrasetable-scroll">
    <table class="phrases">
      <thead><tr><th scope="col">${esc(L.colAz)}</th><th scope="col">${esc(L.colGloss)}</th>${audioHead}</tr></thead>
      <tbody>
        ${rows}
      </tbody>
    </table>
  </div>

  <section class="notes" aria-labelledby="notes-h">
    <h2 id="notes-h">${esc(L.notesHeading)}</h2>
      ${noteCards}
  </section>

  <section class="cta-card">
    <h2>${esc(L.topicCtaTitle)}</h2>
    <p>${esc(L.topicCtaBody)}</p>
    <a class="btn btn-ghost" href="/">${esc(L.topicCtaBtn)}</a>
  </section>

  <section aria-labelledby="rel-h">
    <h2 id="rel-h">${esc(L.relatedHeading)}</h2>
    <ul class="related">${related}</ul>
  </section>
</main>
${footer(L)}`;

  return page({
    lang: L.lang,
    title,
    description: desc,
    canonical,
    hreflang,
    ogImage: `/og/${topic.slug}.png`,
    jsonLd: breadcrumbLd(crumbs),
    body,
  });
}

function renderAbout(L) {
  const canonical = ORIGIN + L.aboutHref;
  const hreflang = [
    { lang: "en", href: ORIGIN + "/about/" },
    { lang: "ru", href: ORIGIN + "/ru/about/" },
    { lang: "x-default", href: ORIGIN + "/about/" },
  ];
  const paras = L.aboutBody.map((p) => `<p>${esc(p)}</p>`).join("\n  ");
  const body = `${header(L, "/")}
<main class="wrap">
  <nav class="crumbs" aria-label="Breadcrumb"><a href="${L.homeHref}">${esc(L.crumbHome)}</a> › ${esc(L.navAbout)}</nav>
  <h1>${esc(L.aboutTitle)}</h1>
  ${paras}
  <h2>${esc(L.aboutFeedbackH)}</h2>
  <p>${esc(L.aboutFeedbackBody)} <a href="mailto:${FEEDBACK_EMAIL}">${FEEDBACK_EMAIL}</a>.</p>
  <section class="cta-card">
    <h2>${esc(L.ctaStart)}</h2>
    <p>${esc(L.heroTagline)}</p>
    <a class="btn btn-ghost" href="/">${esc(L.navOpenApp)}</a>
  </section>
</main>
${footer(L)}`;
  return page({
    lang: L.lang,
    title: `${L.aboutTitle} — ${BRAND}`,
    description: L.aboutBody[0],
    canonical,
    hreflang,
    ogImage: "/og-cover.png",
    jsonLd: websiteLd(L),
    body,
  });
}

// ---------------------------------------------------------------------------
// Sitemap
// ---------------------------------------------------------------------------

function renderSitemap(urls) {
  const body = urls
    .map((u) => {
      const alts = (u.alternates || [])
        .map((a) => `    <xhtml:link rel="alternate" hreflang="${a.lang}" href="${a.href}"/>`)
        .join("\n");
      return `  <url>\n    <loc>${u.loc}</loc>${u.priority ? `\n    <priority>${u.priority}</priority>` : ""}\n    <changefreq>${u.changefreq || "monthly"}</changefreq>${alts ? "\n" + alts : ""}\n  </url>`;
    })
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!-- Generated by tools/site-gen.mjs (WF07). Do not edit by hand — re-run
     \`node tools/site-gen.mjs\`. Swap the host for the custom domain once attached
     (see WF01 runbook); dilim.pages.dev is the default Cloudflare Pages origin. -->
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:xhtml="http://www.w3.org/1999/xhtml">
${body}
</urlset>
`;
}

// ---------------------------------------------------------------------------
// Site assembly
// ---------------------------------------------------------------------------

// Build the whole site in memory. Returns { files: Map<relPath,string>, pages }
// where pages is a structured inventory the test + report can assert against.
export function generateSite({ units, audio = new Map() } = {}) {
  if (!units) throw new Error("generateSite: units required");
  const topics = buildTopics(units);
  const files = new Map();
  const pages = [];

  const add = (relPath, content, meta) => {
    files.set(relPath, content);
    if (meta) pages.push({ path: relPath, ...meta });
  };

  // Landings
  add("start/index.html", renderLanding(COPY.en), { kind: "landing", lang: "en", url: "/start/" });
  add("ru/index.html", renderLanding(COPY.ru), { kind: "landing", lang: "ru", url: "/ru/" });

  // Phrasebook indexes
  add("phrases/index.html", renderPhrasebookIndex(COPY.en, topics), { kind: "phrasebook-index", lang: "en", url: "/phrases/" });
  add("ru/phrases/index.html", renderPhrasebookIndex(COPY.ru, topics), { kind: "phrasebook-index", lang: "ru", url: "/ru/phrases/" });

  // Topic pages (EN + RU)
  for (const topic of topics) {
    add(`phrases/${topic.slug}/index.html`, renderTopic(COPY.en, topics, topic, audio), {
      kind: "topic", lang: "en", url: `/phrases/${topic.slug}/`, slug: topic.slug,
    });
    add(`ru/phrases/${topic.slug}/index.html`, renderTopic(COPY.ru, topics, topic, audio), {
      kind: "topic", lang: "ru", url: `/ru/phrases/${topic.slug}/`, slug: topic.slug,
    });
  }

  // About
  add("about/index.html", renderAbout(COPY.en), { kind: "about", lang: "en", url: "/about/" });
  add("ru/about/index.html", renderAbout(COPY.ru), { kind: "about", lang: "ru", url: "/ru/about/" });

  // Sitemap — the app root + every generated page, with hreflang alternates.
  const enAlt = (path) => ({ lang: "en", href: ORIGIN + path });
  const ruAlt = (path) => ({ lang: "ru", href: ORIGIN + path });
  const sitemapUrls = [
    { loc: ORIGIN + "/", priority: "1.0", changefreq: "weekly" },
    { loc: ORIGIN + "/start/", priority: "0.9", changefreq: "monthly",
      alternates: [enAlt("/start/"), ruAlt("/ru/"), { lang: "x-default", href: ORIGIN + "/start/" }] },
    { loc: ORIGIN + "/ru/", priority: "0.9", changefreq: "monthly",
      alternates: [enAlt("/start/"), ruAlt("/ru/"), { lang: "x-default", href: ORIGIN + "/start/" }] },
    { loc: ORIGIN + "/phrases/", priority: "0.8", changefreq: "monthly",
      alternates: [enAlt("/phrases/"), ruAlt("/ru/phrases/"), { lang: "x-default", href: ORIGIN + "/phrases/" }] },
    { loc: ORIGIN + "/ru/phrases/", priority: "0.8", changefreq: "monthly",
      alternates: [enAlt("/phrases/"), ruAlt("/ru/phrases/"), { lang: "x-default", href: ORIGIN + "/phrases/" }] },
    ...topics.flatMap((t) => [
      { loc: ORIGIN + `/phrases/${t.slug}/`, priority: "0.7", changefreq: "monthly",
        alternates: [enAlt(`/phrases/${t.slug}/`), ruAlt(`/ru/phrases/${t.slug}/`), { lang: "x-default", href: ORIGIN + `/phrases/${t.slug}/` }] },
      { loc: ORIGIN + `/ru/phrases/${t.slug}/`, priority: "0.7", changefreq: "monthly",
        alternates: [enAlt(`/phrases/${t.slug}/`), ruAlt(`/ru/phrases/${t.slug}/`), { lang: "x-default", href: ORIGIN + `/phrases/${t.slug}/` }] },
    ]),
    { loc: ORIGIN + "/about/", priority: "0.4", changefreq: "yearly",
      alternates: [enAlt("/about/"), ruAlt("/ru/about/"), { lang: "x-default", href: ORIGIN + "/about/" }] },
    { loc: ORIGIN + "/ru/about/", priority: "0.4", changefreq: "yearly",
      alternates: [enAlt("/about/"), ruAlt("/ru/about/"), { lang: "x-default", href: ORIGIN + "/about/" }] },
  ];
  add("sitemap.xml", renderSitemap(sitemapUrls));

  return { files, pages, topics };
}

// ---------------------------------------------------------------------------
// OG image generation (per-topic). Same approach as WF01's og-cover: an SVG
// template rasterized to PNG. Uses `sharp` (build-time transitive dep, never
// shipped). Landing/about reuse the existing /og-cover.png (WF01).
// ---------------------------------------------------------------------------

function topicOgSvg(topic) {
  const label = topic.topicEn;
  // Size the label down if long so it always fits one line.
  const fs = label.length > 20 ? 66 : label.length > 14 ? 80 : 96;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630" width="1200" height="630">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#d0184a"/><stop offset="100%" stop-color="#a5102f"/>
    </linearGradient>
    <radialGradient id="cheek" cx="38%" cy="30%" r="70%">
      <stop offset="0%" stop-color="#ff6f8a" stop-opacity=".8"/><stop offset="55%" stop-color="#c0143c" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)"/>
  <g transform="translate(210 250)">
    <rect x="-150" y="-150" width="300" height="300" rx="60" fill="#FFF1F4"/>
    <g transform="translate(0 6) scale(0.72)">
      <path d="M0 -150 C0 -178 26 -196 52 -184 C44 -150 24 -130 0 -126 Z" fill="#1AA34A"/>
      <path d="M-26 -156 C-34 -184 -64 -196 -82 -176 C-64 -150 -42 -136 -22 -140 Z" fill="#15813B"/>
      <circle cx="0" cy="36" r="150" fill="#C0143C"/>
      <circle cx="0" cy="36" r="150" fill="url(#cheek)"/>
      <circle cx="-44" cy="20" r="22" fill="#fff"/><circle cx="44" cy="20" r="22" fill="#fff"/>
      <circle cx="-42" cy="24" r="11" fill="#2b2030"/><circle cx="46" cy="24" r="11" fill="#2b2030"/>
      <path d="M-34 56 q34 36 68 0" stroke="#7a1228" stroke-width="10" fill="none" stroke-linecap="round"/>
    </g>
  </g>
  <g transform="translate(410 250)" fill="#ffffff" font-family="'Baloo 2','Nunito','Trebuchet MS',system-ui,sans-serif">
    <text x="0" y="-96" font-size="34" font-weight="700" fill="#ffd7df" letter-spacing="2">DİLİM · AZERBAIJANI PHRASEBOOK</text>
    <text x="0" y="0" font-size="${fs}" font-weight="800">${esc(label)}</text>
    <text x="0" y="150" font-size="30" font-weight="600" fill="#ffd7df">Free · with audio · learn it in the app</text>
  </g>
</svg>`;
}

async function writeOgImages(topics, outDir) {
  let sharp;
  try {
    ({ default: sharp } = await import("sharp"));
  } catch {
    console.warn("site-gen: sharp not available — skipping OG image generation (pages still reference /og/<slug>.png).");
    return { written: 0, skipped: topics.length };
  }
  mkdirSync(outDir, { recursive: true });
  let written = 0;
  let skipped = 0;
  for (const topic of topics) {
    const svg = Buffer.from(topicOgSvg(topic));
    const out = join(outDir, `${topic.slug}.png`);
    try {
      // eslint-disable-next-line no-await-in-loop
      await sharp(svg).png({ compressionLevel: 9, palette: true }).toFile(out);
      written++;
    } catch (err) {
      // librsvg/Pango can fatally bail on a missing font (e.g. an emoji glyph in
      // <text>). One bad OG must not abort the whole site build — the page still
      // references /og/<slug>.png and social falls back gracefully if absent.
      skipped++;
      console.warn(`site-gen: OG render failed for ${topic.slug} (${err.message}) — skipped.`);
    }
  }
  return { written, skipped };
}

// ---------------------------------------------------------------------------
// Persistence + CLI
// ---------------------------------------------------------------------------

function writeFiles(files, { dryRun = false } = {}) {
  let changed = 0;
  const changedPaths = [];
  for (const [rel, content] of files) {
    const abs = join(PUBLIC, rel);
    const prev = existsSync(abs) ? readFileSync(abs, "utf8") : null;
    if (prev === content) continue;
    changed++;
    changedPaths.push(rel);
    if (!dryRun) {
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, content);
    }
  }
  return { changed, changedPaths };
}

// Full pipeline: load units + audio, generate, write HTML/XML, render OG PNGs.
export async function writeSite({ dryRun = false } = {}) {
  const units = await loadUnits();
  const audio = loadAudio();
  const { files, pages, topics } = generateSite({ units, audio });
  const { changed, changedPaths } = writeFiles(files, { dryRun });
  let og = { written: 0, skipped: 0 };
  if (!dryRun) og = await writeOgImages(topics, resolve(PUBLIC, "og"));
  return { pages, topics, changed, changedPaths, audioCount: audio.size, og };
}

// Prune generated dirs (used only if a human wants a clean rebuild; not run by
// default so a partial content set never nukes committed output).
export function cleanGenerated() {
  for (const dir of ["start", "phrases", "og", "ru"]) {
    const abs = join(PUBLIC, dir);
    if (existsSync(abs)) rmSync(abs, { recursive: true, force: true });
  }
}

async function main() {
  const args = process.argv.slice(2);
  const check = args.includes("--check");
  const res = await writeSite({ dryRun: check });
  const topicCount = res.topics.length;
  if (check) {
    if (res.changed > 0) {
      console.error(`site-gen --check: ${res.changed} file(s) would change (run \`node tools/site-gen.mjs\`):`);
      for (const p of res.changedPaths) console.error(`  ${p}`);
      process.exit(1);
    }
    console.log(`site-gen --check: up to date (${res.pages.length} pages, ${topicCount} topics/lang).`);
    return;
  }
  console.log(
    `site-gen: ${res.pages.length} pages (${topicCount} topics/lang × 2 + landings + about), ` +
      `${res.changed} written/updated, audio on ${res.audioCount} phrases, OG images: ${res.og.written}.`,
  );
}

// Run only when invoked directly (not when imported by the test).
if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
