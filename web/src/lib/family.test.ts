import { beforeEach, expect, it } from "vitest";
import { freshState } from "../domain/progress";
import { captureInvite, clearInvite, familyRows, parseFamily, pendingInvite, readCode } from "./family";

const TODAY = "2027-01-06"; // Wednesday
const member = (name: string, over: object = {}) => ({ me: false, name, streak: 5, lastActive: TODAY, freeze: false, days: {}, ...over });
const rows = (...members: object[]) => familyRows(parseFamily({ code: "A", members })!, freshState(), TODAY);

beforeEach(() => {
  localStorage.clear();
  history.replaceState(null, "", "/");
});

it("counts the week from Monday and puts the best first", () => {
  const out = rows(
    member("Lev", { days: { "2027-01-03": 100, "2027-01-04": 10 } }),
    member("Mia", { days: { "2027-01-05": 10, "2027-01-06": 5 } }),
  );
  expect(out.map((r) => [r.name, r.weekXp])).toEqual([["Mia", 15], ["Lev", 10]]);
});

it("does not show a streak that has already ended", () => {
  const streak = (lastActive: string | null, freeze = false) => rows(member("x", { lastActive, freeze }))[0].streak;
  expect(streak("2027-01-05")).toBe(5);
  expect(streak("2027-01-04")).toBe(0);
  expect(streak("2027-01-04", true)).toBe(5);
  expect(streak("2027-01-03", true)).toBe(0);
  expect(streak(null)).toBe(0);
});

it("takes the learner's own numbers from this device", () => {
  const mine = freshState();
  mine.xpByDay = { [TODAY]: 40 };
  mine.streak = { ...mine.streak, current: 2, lastActiveDate: TODAY };
  const [me] = familyRows(parseFamily({ code: "A", members: [member("Me", { me: true, streak: 1 })] })!, mine, TODAY);
  expect(me).toEqual({ me: true, name: "Me", streak: 2, weekXp: 40, today: true });
});

it("survives a missing family and odd values", () => {
  expect(parseFamily(null)).toBeNull();
  expect(rows(member("x", { streak: null, lastActive: null, days: null }))[0]).toMatchObject({ streak: 0, weekXp: 0, today: false });
});

it("reads a code from a link or from loose typing", () => {
  expect(readCode("https://example.test/dilim/?family=ab12cd34ef")).toBe("AB12CD34EF");
  expect(readCode(" ab12-cd34 ef ")).toBe("AB12CD34EF");
});

it("keeps an invitation from the address and cleans the address", () => {
  history.replaceState(null, "", "/?code=x&family=ab12cd34ef");
  captureInvite();
  expect(pendingInvite()).toBe("AB12CD34EF");
  expect(location.search).toBe("?code=x");
  captureInvite();
  expect(pendingInvite()).toBe("AB12CD34EF");
  clearInvite();
  expect(pendingInvite()).toBe("");
});
