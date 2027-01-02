// FamilyCard: the family board in Profile (cloud builds).
import { useCallback, useEffect, useRef, useState } from "react";
import { useApp } from "../store/AppStore";
import * as P from "../domain/progress";
import { t, tf } from "../domain/i18n";
import { clearInvite, familyRows, inviteLink, NAME_MAX, parseFamily, pendingInvite, readCode, type Family } from "../lib/family";
import { Button, Card } from "./ui";

type Form = "create" | "join";

export function FamilyCard() {
  const { cloud } = useApp();
  const [invite, setInvite] = useState(pendingInvite);
  const [family, setFamily] = useState<Family | null | undefined>(undefined); // undefined = not loaded
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [form, setForm] = useState<Form | null>(invite ? "join" : null);
  const box = useRef<HTMLDivElement>(null);
  const call = cloud?.call;
  const signedIn = cloud?.signedIn ?? false;
  const settled = signedIn && cloud?.status !== "connecting" && cloud?.status !== "syncing";

  const load = useCallback(() => {
    call?.("family_board").then(
      (data) => {
        setFamily(parseFamily(data));
        setFailed(false);
      },
      () => setFailed(true),
    );
  }, [call]);

  // After each sync: that is when this learner's own numbers reached the others.
  useEffect(() => {
    if (settled) load();
  }, [settled, load]);
  useEffect(() => {
    if (!signedIn) setFamily(undefined);
  }, [signedIn]);
  // Someone who came by an invitation must not have to look for it.
  useEffect(() => {
    if (pendingInvite()) box.current?.scrollIntoView?.({ block: "center" });
  }, []);

  if (!cloud || (!signedIn && !invite)) return null;

  const dropInvite = () => {
    clearInvite();
    setInvite("");
    setForm(null);
  };
  const joined = (next: Family | null) => {
    setFamily(next);
    dropInvite();
  };

  const share = async (code: string) => {
    const url = inviteLink(code);
    try {
      if (navigator.share) return await navigator.share({ text: t("fam_shareText"), url });
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch (err) {
      // Closing the share sheet is not a failure; otherwise show the link to copy by hand.
      if ((err as Error).name !== "AbortError") prompt(t("fam_invite"), url);
    }
  };

  const leave = async () => {
    if (!confirm(t("fam_leaveConfirm"))) return;
    try {
      await cloud.call("family_leave");
      setFamily(null);
    } catch {
      setFailed(true);
    }
  };

  const showForm = form && !(family && invite === family.code);
  return (
    <div ref={box}>
      <Card className="mt-3">
        <h3 className="font-display">{t("fam_title")}</h3>
        {!signedIn ? (
          <p className="text-sm mt-1 mb-0 font-bold">{t("fam_signInToJoin")}</p>
        ) : family === undefined ? (
          <p role="status" className="text-sm mt-1 mb-0" style={{ color: "var(--muted)" }}>{t(failed ? "fam_failed" : "app_loading")}</p>
        ) : (
          <>
            {family && <Board family={family} />}
            {showForm ? (
              <FamilyForm key={form} kind={form} code={invite} moving={!!family} onDone={joined} onCancel={dropInvite} />
            ) : family ? (
              <>
                <Button block className="mt-3 min-h-[44px]" onClick={() => void share(family.code)}>
                  {t(copied ? "fam_copied" : "fam_invite")}
                </Button>
                <p className="text-[12px] mt-3 mb-0" style={{ color: "var(--muted)" }}>{tf("fam_code", { code: family.code })}</p>
                <button
                  type="button"
                  className="min-h-[44px] text-[13px] font-bold underline"
                  style={{ color: "var(--danger-text)" }}
                  onClick={() => void leave()}
                >
                  {t("fam_leave")}
                </button>
              </>
            ) : (
              <>
                <p className="text-sm mt-1 mb-3" style={{ color: "var(--muted)" }}>{t("fam_intro")}</p>
                <div className="flex flex-col gap-2.5">
                  <Button block className="min-h-[44px]" onClick={() => setForm("create")}>{t("fam_create")}</Button>
                  <Button variant="ghost" block className="min-h-[44px]" onClick={() => setForm("join")}>{t("fam_haveCode")}</Button>
                </div>
              </>
            )}
            {failed && <p role="alert" className="text-sm font-bold mt-2 mb-0" style={{ color: "var(--danger-text)" }}>{t("fam_failed")}</p>}
          </>
        )}
      </Card>
    </div>
  );
}

function Board({ family }: { family: Family }) {
  const { state } = useApp();
  const rows = familyRows(family, state, P.systemClock.today(state.tz));
  return (
    <>
      <p className="text-[12px] mt-0 mb-2" style={{ color: "var(--muted)" }}>{t("fam_week")}</p>
      <ol className="list-none m-0 p-0 flex flex-col gap-1.5">
        {rows.map((r, i) => (
          <li
            key={i}
            className="flex items-center gap-2.5 rounded-xl border-2 px-3 py-2"
            style={{ borderColor: r.me ? "var(--green)" : "var(--line)", background: r.me ? "var(--green-soft)" : "var(--card)" }}
          >
            <span className="w-5 shrink-0 text-center font-display font-extrabold tabular-nums" aria-hidden>{i + 1}</span>
            <span className="min-w-0 flex-1">
              <span className="block font-extrabold truncate">{r.name}{r.me && ` (${t("fam_you")})`}</span>
              <span className="block text-[12px]" style={{ color: "var(--muted)" }}>{t(r.today ? "fam_today" : "fam_notToday")}</span>
            </span>
            <span className="shrink-0 font-extrabold tabular-nums" aria-label={tf("hud_streakAria", { n: r.streak })}>🔥 {r.streak}</span>
            <span className="shrink-0 min-w-[64px] text-right font-extrabold tabular-nums">{r.weekXp} XP</span>
          </li>
        ))}
      </ol>
    </>
  );
}

function FamilyForm({ kind, code: initial, moving, onDone, onCancel }: {
  kind: Form;
  code: string;
  moving: boolean;
  onDone: (family: Family | null) => void;
  onCancel: () => void;
}) {
  const { cloud } = useApp();
  const [name, setName] = useState("");
  const [code, setCode] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<"fam_badCode" | "fam_full" | "fam_failed" | null>(null);
  const ready = !!name.trim() && (kind === "create" || readCode(code).length === 10);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const args = kind === "create" ? { p_name: name.trim() } : { p_name: name.trim(), p_code: readCode(code) };
      onDone(parseFamily(await cloud!.call(kind === "create" ? "family_create" : "family_join", args)));
    } catch (err) {
      const reason = (err as { code?: string }).code;
      setError(reason === "P0002" ? "fam_badCode" : reason === "54000" ? "fam_full" : "fam_failed");
      setBusy(false);
    }
  };

  // 16px or larger: iOS zooms the page into smaller fields.
  const field = "w-full rounded-2xl border-2 px-4 py-3 text-base outline-none";
  const fieldStyle = { borderColor: "var(--line-strong)", background: "var(--card)", color: "var(--ink)" };
  return (
    <form
      className="mt-3 flex flex-col gap-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && !busy) void submit();
      }}
    >
      {kind === "join" && (
        <>
          <p className="text-sm m-0 font-bold">{t(moving ? "fam_moving" : initial ? "fam_invited" : "fam_enterCode")}</p>
          {!initial && (
            <input className={field} style={fieldStyle} value={code} onChange={(e) => setCode(e.target.value)}
              placeholder={t("fam_codeLabel")} aria-label={t("fam_codeLabel")} autoComplete="off" autoCapitalize="characters" />
          )}
        </>
      )}
      <input className={field} style={fieldStyle} value={name} onChange={(e) => setName(e.target.value)}
        maxLength={NAME_MAX} placeholder={t("fam_name")} aria-label={t("fam_name")} autoComplete="given-name" />
      <p className="text-[12px] m-0" style={{ color: "var(--muted)" }}>{t("fam_privacy")}</p>
      {error && <p role="alert" className="text-sm font-bold m-0" style={{ color: "var(--danger-text)" }}>{t(error)}</p>}
      <Button type="submit" block disabled={!ready || busy}>{t(kind === "create" ? "fam_create" : "fam_join")}</Button>
      <Button type="button" variant="ghost" block onClick={onCancel}>{t("fam_cancel")}</Button>
    </form>
  );
}
