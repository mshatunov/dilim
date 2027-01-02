// feedback.ts: sends an idea or a mistake report. Anonymous: no account, no device id.
import { correctText, type Answer } from "../domain/grade";
import { i18n } from "../domain/i18n";
import type { Exercise } from "../domain/types";
import { isNative } from "./native";
import { RPC, rpcRequest } from "./rpc";

declare const __BUILD_DATE__: string;
declare const __BUILD_HASH__: string;

export const MESSAGE_MAX = 2000;
export type MistakeReason = "answer_ok" | "translation" | "audio" | "other";

const clip = (s: string) => s.slice(0, 300);

// A picture choice is stored by id; report the word that was printed on the tile.
function shown(ex: Exercise, answer: Answer): string {
  if (ex.type === "select_image") return ex.choices.find((c) => c.id === answer)?.label ?? "";
  return Array.isArray(answer) ? answer.join(" ") : answer;
}

async function send(kind: "idea" | "mistake", message: string, context: object): Promise<void> {
  if (!RPC) throw new Error("feedback is not configured");
  const app = { build: `${__BUILD_DATE__}·${__BUILD_HASH__}`, lang: i18n.lang, app: isNative() ? "ios" : "web" };
  const res = await fetch(
    ...rpcRequest(RPC, "send_feedback", {
      p_kind: kind,
      p_message: message.trim().slice(0, MESSAGE_MAX),
      p_context: { ...app, ...context },
    }),
  );
  if (!res.ok) throw new Error(`send_feedback: ${res.status}`);
}

export type Page = "home" | "map" | "practice" | "words" | "profile" | "complete";
export interface Place { page: Page; seen: string; screen: string }

// Where the learner is: the page, and the headings and Azerbaijani words in view on it.
export function currentPlace(page: Page): Place {
  const seen = [...document.querySelectorAll<HTMLElement>("main :is(h1, h2, h3, [lang=az])")]
    .filter((el) => {
      const r = el.getBoundingClientRect();
      return r.height > 1 && r.bottom > 60 && r.top < window.innerHeight - 60;
    })
    .map((el) => el.textContent?.trim())
    .filter(Boolean);
  const theme = document.documentElement.classList.contains("dark") ? "dark" : "light";
  return { page, seen: clip([...new Set(seen)].join(" · ")), screen: `${window.innerWidth}x${window.innerHeight} ${theme}` };
}

export const sendIdea = (message: string, unitsCompleted: number, place: Place) =>
  send("idea", message, { unitsCompleted, ...place });

export const sendMistake = (ex: Exercise, answer: Answer, reason: MistakeReason, message: string) =>
  send("mistake", message, {
    reason,
    exercise: ex.id.split("#")[0],
    type: ex.type,
    prompt: clip("prompt" in ex ? ex.prompt : ""),
    correct: clip(correctText(ex)),
    answer: clip(shown(ex, answer)),
  });
