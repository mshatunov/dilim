import { Component, type ReactNode } from "react";
import { t } from "../domain/i18n";
import { Button, Screen } from "./ui";

interface Props {
  children: ReactNode;
  fallback?: (err: Error, reset: () => void) => ReactNode;
  /** When this value changes (e.g. the active route), the boundary auto-resets so
   *  navigating away from a deterministically-crashing screen clears the error
   *  instead of trapping the user in a re-throw loop. App passes the route here. */
  resetKey?: unknown;
}
interface State {
  error: Error | null;
  /** Mirrors the last resetKey we rendered, so getDerivedStateFromProps can detect
   *  a route change and drop the error in the same pass. */
  lastKey: unknown;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, lastKey: this.props.resetKey };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    // Reset on navigation: if the resetKey changed since the crash, clear it.
    if (props.resetKey !== state.lastKey) {
      return { error: null, lastKey: props.resetKey };
    }
    return null;
  }

  componentDidCatch(error: Error) {
    // Logging policy: noisy in dev only. Production consoles stay quiet (the
    // silent storage/audio catches elsewhere set the precedent).
    if (import.meta.env.DEV) console.error("ErrorBoundary caught:", error);
  }

  reset = () => this.setState({ error: null });

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.fallback) return this.props.fallback(error, this.reset);
    return (
      <Screen center className="px-6 gap-3" style={{ background: "var(--surface)" }} role="alert">
        <div className="text-5xl" aria-hidden>😣</div>
        <h1 className="font-display text-2xl">{t("eb_title")}</h1>
        {/* Friendly copy by default — never leak a raw thrown string to the user. */}
        <p className="text-sm" style={{ color: "var(--muted)" }}>{t("eb_msg")}</p>
        <Button variant="green" onClick={this.reset} className="mt-2">
          {t("eb_retry")}
        </Button>
        {/* Real escape from a deterministic loop: a hard reload pulls fresh HTML +
            chunks (also the PWA after-deploy stale-chunk case). */}
        <Button variant="ghost" onClick={() => location.reload()} className="mt-1">
          {t("eb_reload")}
        </Button>
        {/* Technical detail tucked behind a dev-only disclosure. */}
        {import.meta.env.DEV && error.message && (
          <details className="mt-3 text-xs max-w-full" style={{ color: "var(--muted)" }}>
            <summary className="cursor-pointer">Technical details</summary>
            <pre className="mt-1 whitespace-pre-wrap break-words text-left">{error.message}</pre>
          </details>
        )}
      </Screen>
    );
  }
}
