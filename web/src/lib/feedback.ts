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

export const sendIdea = (message: string, unitsCompleted: number) => send("idea", message, { unitsCompleted });

export const sendMistake = (ex: Exercise, answer: Answer, reason: MistakeReason, message: string) =>
  send("mistake", message, {
    reason,
    exercise: ex.id.split("#")[0],
    type: ex.type,
    prompt: clip("prompt" in ex ? ex.prompt : ""),
    correct: clip(correctText(ex)),
    answer: clip(shown(ex, answer)),
  });
