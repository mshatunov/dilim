import { memo, useDeferredValue, useMemo, useState } from "react";
import { useApp } from "../store/AppStore";
import * as P from "../domain/progress";
import { canonicalLexeme, type LexemeId, type VocabItem } from "../domain/types";
import { speak, audioEnabled } from "../domain/audio";
import { t, pick } from "../domain/i18n";

type Filter = "all" | "phrases" | "learning" | "strong" | "due";
type Strength = "new" | "learning" | "strong";

const FILTERS: { id: Filter; key: string }[] = [
  { id: "all", key: "words_filterAll" },
  { id: "phrases", key: "words_filterPhrases" },
  { id: "learning", key: "words_filterLearning" },
  { id: "strong", key: "words_filterStrong" },
  { id: "due", key: "words_filterDue" },
];

interface WordRow {
  unitId: string;
  unitTitle: string;
  item: VocabItem;
  lexId: LexemeId;
  strength: Strength;
  due: boolean;
  phrase: boolean;
}

// `topic` (a unit id) opens the phrasebook on that unit, from Home's "Need it today?".
function WordsImpl({ topic }: { topic?: string }) {
  const { state, course } = useApp();
  const [filter, setFilter] = useState<Filter>(topic ? "phrases" : "all");
  const [unitId, setUnitId] = useState(topic);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);

  // SRS strength + due flag per word. The dot mirrors lexemeStats' interval≥6 rule
  // for "strong"; "due" reuses the canonical dueLexemes() set (soft-decay aware).
  const rows = useMemo<WordRow[]>(() => {
    const dueSet = new Set(P.dueLexemes(state, 9999));
    const out: WordRow[] = [];
    for (const unit of course.units) {
      const unitTitle = `${unit.title} · ${pick(unit.subtitle, unit.subtitleRu)}`;
      for (const p of unit.phrases) {
        out.push({ unitId: unit.id, unitTitle, item: p, lexId: canonicalLexeme(p.az), strength: "new", due: false, phrase: true });
      }
      for (const item of unit.vocab) {
        const lexId = canonicalLexeme(item.lex ?? item.az);
        const rec = state.lexemeStrength[lexId];
        const strength: Strength = !rec ? "new" : rec.interval >= 6 ? "strong" : "learning";
        out.push({ unitId: unit.id, unitTitle, item, lexId, strength, due: dueSet.has(lexId), phrase: false });
      }
    }
    return out;
  }, [state, course]);

  const q = deferredQuery.trim().toLocaleLowerCase("az-AZ");
  const filtered = useMemo(() => {
    return rows.filter((r) => {
      if (unitId && r.unitId !== unitId) return false;
      if (filter === "phrases" && !r.phrase) return false;
      if (filter === "all" && r.phrase && !q) return false;
      if (filter === "learning" && r.strength !== "learning") return false;
      if (filter === "strong" && r.strength !== "strong") return false;
      if (filter === "due" && !r.due) return false;
      if (q) {
        const hay = `${r.item.az} ${r.item.en} ${r.item.ru}`.toLocaleLowerCase("az-AZ");
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rows, filter, q, unitId]);

  // Group the filtered rows back into their units for a navigable list.
  const grouped = useMemo(() => {
    const map = new Map<string, { title: string; rows: WordRow[] }>();
    for (const r of filtered) {
      let g = map.get(r.unitId);
      if (!g) map.set(r.unitId, (g = { title: r.unitTitle, rows: [] }));
      g.rows.push(r);
    }
    return [...map.values()];
  }, [filtered]);

  return (
    <main className="pb-24 pt-3 px-4">
      <h1 tabIndex={-1} className="font-display text-2xl mb-1 outline-none">{t("words_title")}</h1>
      <p className="text-sm mb-3" style={{ color: "var(--muted)" }}>{t("words_intro")}</p>

      <div className="flex gap-1.5 flex-wrap mb-2" role="group" aria-label={t("words_title")}>
        {FILTERS.map((f) => {
          const active = filter === f.id;
          return (
            <button
              key={f.id}
              onClick={() => { setFilter(f.id); setUnitId(undefined); }}
              aria-pressed={active}
              className="rounded-full px-3.5 min-h-[44px] text-[13px] font-extrabold border-2"
              style={{
                borderColor: active ? "var(--green)" : "var(--line)",
                background: active ? "var(--green-soft)" : "var(--card)",
                color: active ? "var(--green-text)" : "var(--ink)",
              }}
            >
              {t(f.key)}
            </button>
          );
        })}
      </div>

      <input
        type="search"
        value={query}
        onChange={(e) => { setQuery(e.target.value); setUnitId(undefined); }}
        placeholder={t("words_search")}
        aria-label={t("words_search")}
        className="w-full rounded-xl border-2 px-3 py-2.5 text-base mb-3 outline-none"
        style={{ background: "var(--card)", borderColor: "var(--line)", color: "var(--ink)" }}
      />

      {filtered.length === 0 ? (
        <p className="text-sm text-center mt-8" style={{ color: "var(--muted)" }}>{t(q ? "words_empty" : "words_emptyFilter")}</p>
      ) : (
        <div className="flex flex-col gap-3">
          {grouped.map((g) => (
            <section key={g.title}>
              <h2 className="font-display font-extrabold text-[13px] uppercase tracking-wide mb-1.5" style={{ color: "var(--muted)" }}>{g.title}</h2>
              <div className="wide-2 flex flex-col gap-1.5">
                {g.rows.map((r) => (
                  <WordItem key={`${r.unitId}-${r.item.az}`} row={r} />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </main>
  );
}

const STRENGTH_STYLE: Record<Strength, { color: string; key: string }> = {
  new: { color: "var(--line-strong)", key: "words_new" },
  learning: { color: "var(--gold)", key: "words_learning" },
  strong: { color: "var(--green)", key: "words_strong" },
};

const WordItem = memo(function WordItem({ row }: { row: WordRow }) {
  const { item, strength } = row;
  const s = STRENGTH_STYLE[strength];
  const muted = !audioEnabled();
  return (
    <div className="flex items-center gap-3 rounded-xl border-2 p-2.5" style={{ background: "var(--card)", borderColor: "var(--line)" }}>
      {!row.phrase && <span
        className="w-2.5 h-2.5 rounded-full shrink-0"
        style={{ background: s.color }}
        aria-label={t(s.key)}
        role="img"
      />}
      {item.emoji && <span className="text-xl shrink-0" aria-hidden>{item.emoji}</span>}
      <div className="min-w-0 flex-1">
        <div lang="az" className={`font-extrabold text-[15px] ${row.phrase ? "" : "truncate"}`}>{item.az}</div>
        <div className={`text-[12px] ${row.phrase ? "" : "truncate"}`} style={{ color: "var(--muted)" }}>{pick(item.en, item.ru)}</div>
      </div>
      <button
        onClick={() => speak(item.az)}
        aria-label={t("ev_playAudio")}
        className="shrink-0 w-11 h-11 grid place-items-center rounded-full text-lg"
        style={{ background: "var(--sky-soft)", color: "var(--sky-text)", opacity: muted ? 0.4 : 1 }}
      >
        🔊
      </button>
    </div>
  );
});

export const Words = memo(WordsImpl);
