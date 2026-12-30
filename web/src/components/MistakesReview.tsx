import { useEffect, useRef } from "react";
import type { Exercise } from "../domain/types";
import type { Answer } from "../domain/grade";
import { speak, stopSpeaking } from "../domain/audio";
import { t, tf } from "../domain/i18n";
import { Button } from "./ui";

export interface Mistake {
  ex: Exercise;
  userAnswer: Answer;
  correct: string;
  // The unit grammar snippet to surface for word-order/copula-class errors
  // (translate/arrange/type_answer). Falls back to the per-type EXPLAIN hint when
  // absent, so non-grammar exercise types still get a targeted tip.
  grammar?: string;
}

// Per-type fallback hint (used when no targeted grammar snippet applies). Every
// Exercise["type"] member must have a key or this object fails to typecheck —
// type_answer/speak were added to the union in F1's types.ts.
const EXPLAIN: Record<Exercise["type"], string> = {
  select_image: "mr_ex_select_image",
  multiple_choice: "mr_ex_multiple_choice",
  listen_choose: "mr_ex_listen_choose",
  translate: "mr_ex_translate",
  arrange: "mr_ex_arrange",
  match_pairs: "mr_ex_match_pairs",
  type_answer: "mr_ex_type_answer",
  speak: "mr_ex_speak",
};

// Exercise types whose errors are word-order / spelling / copula mistakes — these
// get the authored unit.grammar snippet instead of the generic per-type hint.
const GRAMMAR_TYPES = new Set<Exercise["type"]>(["translate", "arrange", "type_answer"]);

// A picture choice is stored by id; show the word that was printed on the tile.
const shownAnswer = ({ ex, userAnswer }: Mistake): Answer =>
  (ex.type === "select_image" && ex.choices.find((c) => c.id === userAnswer)?.label) || userAnswer;

function tokenize(a: Answer): string[] {
  const s = Array.isArray(a) ? a.join(" ") : a;
  return s.trim().length ? s.trim().split(/\s+/) : [];
}
function promptOf(ex: Exercise): string {
  if (ex.type === "listen_choose") return t("mr_listening");
  if (ex.type === "match_pairs") return t("mr_matchPairs");
  if ("prompt" in ex) return ex.prompt;
  return "";
}

// Inline token diff: the learner's tokens, striking the ones that diverge from the
// expected sequence position-for-position, so the exact wrong word(s) are visible
// rather than just "Answer: <whole sentence>".
function TokenDiff({ user, correct }: { user: Answer; correct: string }) {
  const userTokens = tokenize(user);
  const correctTokens = correct.trim().length ? correct.trim().split(/\s+/) : [];
  if (userTokens.length === 0) return <span>—</span>;
  const norm = (s: string) => s.toLocaleLowerCase("az-AZ").replace(/[.,!?;:]/g, "");
  return (
    <span>
      {userTokens.map((tok, i) => {
        const wrong = norm(tok) !== norm(correctTokens[i] ?? "");
        return (
          <span key={i} style={wrong ? { textDecoration: "line-through", color: "var(--danger-text)" } : undefined}>
            {tok}
            {i < userTokens.length - 1 ? " " : ""}
          </span>
        );
      })}
    </span>
  );
}

export function MistakesReview({ mistakes, onDone }: { mistakes: Mistake[]; onDone: () => void }) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Move focus to the heading on mount so a keyboard/SR user lands on this screen
  // (it fully replaces the lesson, so there's no underlying content to trap), and
  // stop any in-flight TTS when leaving the review.
  useEffect(() => {
    headingRef.current?.focus();
    return () => stopSpeaking();
  }, []);

  return (
    <main className="max-w-[480px] mx-auto h-dvh flex flex-col px-5 pt-[max(1.5rem,calc(env(safe-area-inset-top)+0.75rem))] pb-[max(1.5rem,calc(env(safe-area-inset-bottom)+0.75rem))]">
      <h1 ref={headingRef} tabIndex={-1} className="font-display text-2xl mb-1 outline-none">{t("mr_title")}</h1>
      <p className="text-sm mb-4" style={{ color: "var(--muted)" }}>
        {tf("mr_intro", { n: mistakes.length })}
      </p>
      <div className="flex-1 flex flex-col gap-3 overflow-y-auto">
        {mistakes.map((m, i) => {
          const showGrammar = GRAMMAR_TYPES.has(m.ex.type) && !!m.grammar;
          return (
            <div key={i} className="rounded-2xl border-2 p-4" style={{ background: "var(--card)", borderColor: "var(--danger)", borderBottomWidth: 4 }}>
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className="font-extrabold">{promptOf(m.ex)}</div>
                <button aria-label={t("mr_playCorrect")} onClick={() => speak(m.correct)} className="shrink-0 w-11 h-11 -m-2 grid place-items-center text-xl" style={{ color: "var(--sky)" }}>🔊</button>
              </div>
              <div className="text-sm" style={{ color: "var(--danger-text)" }}>
                {t("mr_yourAnswer")} <TokenDiff user={shownAnswer(m)} correct={m.correct} />
              </div>
              <div className="text-sm font-extrabold" style={{ color: "var(--green-text)" }}>
                {t("mr_correct")}{m.correct}
              </div>
              <div className="text-[12px] mt-1" style={{ color: "var(--muted)" }}>
                💡 {showGrammar ? m.grammar : t(EXPLAIN[m.ex.type])}
              </div>
            </div>
          );
        })}
      </div>
      <Button block size="lg" className="mt-4" onClick={onDone}>{t("mr_gotIt")}</Button>
    </main>
  );
}
