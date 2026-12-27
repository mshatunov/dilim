// AccountCard — optional Google sign-in and sync status (Profile, cloud builds).
import { useApp } from "../store/AppStore";
import { t } from "../domain/i18n";
import { Button, Card } from "./ui";

export function AccountCard() {
  const { cloud } = useApp();
  if (!cloud) return null;

  return (
    <Card className="mt-3">
      <h3 className="font-display">{t("acct_title")}</h3>
      {!cloud.signedIn ? (
        <>
          <p className="text-sm mt-1 mb-3" style={{ color: "var(--muted)" }}>{t("acct_intro")}</p>
          <Button variant="ghost" block className="min-h-[44px]" onClick={() => void cloud.signIn()}>
            {t("acct_google")}
          </Button>
        </>
      ) : (
        <>
          {cloud.email && <p className="text-sm font-extrabold mt-1 mb-0 break-all">{cloud.email}</p>}
          <p role="status" className="text-sm mt-1" style={{ color: "var(--muted)" }}>
            {t(`acct_status_${cloud.status}`)}
          </p>
          <div className="grid grid-cols-2 gap-2 mt-3">
            <Button variant="ghost" block className="min-h-[44px] !px-2 !text-[13px]" onClick={() => void cloud.syncNow()}>
              {t("acct_syncNow")}
            </Button>
            <Button variant="ghost" block className="min-h-[44px] !px-2 !text-[13px]" onClick={() => void cloud.signOut()}>
              {t("acct_signOut")}
            </Button>
          </div>
          <button
            type="button"
            className="mt-1 min-h-[44px] text-[13px] font-bold underline"
            style={{ color: "var(--danger)" }}
            onClick={() => {
              if (confirm(t("acct_deleteConfirm"))) void cloud.deleteAccount();
            }}
          >
            {t("acct_delete")}
          </button>
        </>
      )}
    </Card>
  );
}
