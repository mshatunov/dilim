import { useApp } from "../store/AppStore";
import { applyTheme } from "../lib/theme";
import { t } from "../domain/i18n";
import { OptionButton } from "./ui";
import type { ProgressState } from "../domain/types";

type Theme = ProgressState["theme"];

export function ThemeToggle() {
  const { state, commit } = useApp();
  const opts: { id: Theme; labelKey: string; icon: string }[] = [
    { id: "light", labelKey: "th_light", icon: "☀️" },
    { id: "dark", labelKey: "th_dark", icon: "🌙" },
    { id: "system", labelKey: "th_auto", icon: "🖥️" },
  ];
  return (
    <div role="group" aria-label={t("pr_appearance")} className="flex gap-2 mt-2">
      {opts.map((o) => {
        const active = state.theme === o.id;
        return (
          <OptionButton
            key={o.id}
            active={active}
            aria-pressed={active}
            className="flex-1"
            onClick={() => {
              commit((d) => {
                d.theme = o.id;
              });
              applyTheme(o.id);
            }}
          >
            <span aria-hidden>{o.icon}</span> {t(o.labelKey)}
          </OptionButton>
        );
      })}
    </div>
  );
}
