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
          <div className="flex flex-col gap-2">
            <Button
              variant="ghost"
              block
              className="min-h-[44px]"
              onClick={() => void cloud.syncNow()}
            >
              {t("acct_syncNow")}
            </Button>
            <Button variant="ghost" block className="min-h-[44px]" onClick={() => void cloud.signOut()}>
              {t("acct_signOut")}
            </Button>
            <Button
              variant="ghost"
              block
              className="min-h-[44px]"
              style={{ color: "var(--danger)" }}
              onClick={() => {
                if (confirm(t("acct_deleteConfirm"))) void cloud.deleteAccount();
              }}
            >
              {t("acct_delete")}
            </Button>
          </div>
        </>
      )}
    </Card>
  );
}
