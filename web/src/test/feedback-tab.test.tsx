import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { AppProvider } from "../store/AppStore";
import { FeedbackTab } from "../components/FeedbackTab";

vi.mock("../lib/config", async (original) => ({ ...(await original<typeof import("../lib/config")>()), CLOUD: true, FEEDBACK_AVAILABLE: true }));
vi.mock("../lib/rpc", () => ({ RPC: {}, rpcRequest: (_: unknown, fn: string, args: object) => [fn, { body: JSON.stringify(args) }] }));

it("sends the page and what is in view on it", async () => {
  const fetch = vi.fn().mockResolvedValue({ ok: true });
  vi.stubGlobal("fetch", fetch);
  const at = (top: number) => ({ top, bottom: top + 20, height: 20 }) as DOMRect;
  render(
    <AppProvider>
      <main><h1>Words</h1><div lang="az">Salam</div><div lang="az">far below</div></main>
      <FeedbackTab page="words" />
    </AppProvider>,
  );
  screen.getByText("Words").getBoundingClientRect = () => at(100);
  screen.getByText("Salam").getBoundingClientRect = () => at(200);
  screen.getByText("far below").getBoundingClientRect = () => at(5000);

  fireEvent.click(screen.getByRole("button", { name: "Found a mistake" }));
  expect(screen.getByText("Page: Words")).toBeInTheDocument();
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "typo" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await screen.findByText("Thank you! We got it.");

  const sent = fetch.mock.calls.find(([fn]) => fn === "send_feedback")!;
  expect(JSON.parse(sent[1].body)).toMatchObject({ p_kind: "idea", p_message: "typo", p_context: { page: "words", seen: "Words · Salam" } });
  vi.unstubAllGlobals();
});
