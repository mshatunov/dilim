// extract-corpus.mjs — dump every unique Azerbaijani string the learner ever
// hears (vocab `az` + phrase `az`) to tools/corpus.json, so the offline audio
// generator has a stable, dependency-free input it can diff against.
//
// Why Vite's ssrLoadModule and not a bare `node --experimental-strip-types`
// import: content.ts uses extensionless relative imports (`./generate`), which
// native Node ESM resolution rejects. Vite already resolves the app's TS graph,
// ships with the project (no new dep), and evaluates content.ts as pure data
// (the generator graph touches no DOM). Run via `npm run corpus`.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { createServer } from "vite";
import { clipUrl, VOICE, RATE } from "./audio-hash.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = resolve(HERE, "..");
const OUT = resolve(HERE, "corpus.json");

async function main() {
  const server = await createServer({
    configFile: false,
    root: WEB_ROOT,
    logLevel: "silent",
    server: { middlewareMode: true, hmr: false },
    optimizeDeps: { noDiscovery: true },
  });
  try {
    const { UNITS } = await server.ssrLoadModule("/src/domain/content.ts");
    // Preserve first-seen order (u1 first) and dedupe — the same greeting can
    // recur across units but needs exactly one clip.
    const seen = new Set();
    const entries = [];
    for (const unit of UNITS) {
      for (const v of unit.vocab) push(unit.id, v.az);
      for (const p of unit.phrases) push(unit.id, p.az);
    }
    function push(unitId, raw) {
      const text = String(raw).replace(/\s+/g, " ").trim();
      if (!text || seen.has(text)) return;
      seen.add(text);
      entries.push({ text, unit: unitId, url: clipUrl(text) });
    }

    const corpus = {
      voice: VOICE,
      rate: RATE,
      generatedAt: new Date().toISOString().slice(0, 10),
      count: entries.length,
      chars: entries.reduce((n, e) => n + e.text.length, 0),
      entries,
    };
    writeFileSync(OUT, JSON.stringify(corpus, null, 2) + "\n");
    console.log(
      `corpus: ${entries.length} unique AZ strings, ${corpus.chars} chars → ${OUT}`,
    );
  } finally {
    await server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
