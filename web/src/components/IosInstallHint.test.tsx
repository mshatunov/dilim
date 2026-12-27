import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { IosInstallHint, type IosEnv } from "./IosInstallHint";
import { i18n, t } from "../domain/i18n";

// Representative user-agents (trimmed to the parts the detector reads).
const UA = {
  iphoneSafari:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
  ipadOS: // iPadOS 13+ masquerades as Macintosh; distinguished by touch points
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15",
  iphoneChrome:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0 Mobile/15E148 Safari/604.1",
  iphoneFirefox:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/126.0 Mobile/15E148 Safari/604.1",
  androidChrome:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36",
  desktopChrome:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
  desktopSafari:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15",
};

function env(ua: string, over: Partial<IosEnv> = {}): IosEnv {
  return { userAgent: ua, maxTouchPoints: 0, standalone: false, displayModeStandalone: false, ...over };
}

const iosSafari = env(UA.iphoneSafari);

// Assert the component renders (shows the hint) or renders nothing, for a given env.
// This drives the full platform-detection matrix through the real component render —
// the same guarantee a direct shouldShowIosHint() unit test would give (AC4).
function rendersHint(e: IosEnv): boolean {
  const { container } = render(<IosInstallHint env={e} />);
  const shown = !!screen.queryByText(t("ios_installTitle"));
  // Sanity: when not shown, the component must emit an empty DOM (not a partial card).
  if (!shown) expect(container).toBeEmptyDOMElement();
  cleanup();
  return shown;
}

beforeEach(() => {
  localStorage.clear();
  i18n.lang = "en";
  cleanup();
});

describe("IosInstallHint — platform detection (via render)", () => {
  it("shows on iPhone Safari, not installed", () => {
    expect(rendersHint(iosSafari)).toBe(true);
  });

  it("shows on iPadOS (Macintosh UA + touch points), not installed", () => {
    expect(rendersHint(env(UA.ipadOS, { maxTouchPoints: 5 }))).toBe(true);
  });

  it("does NOT show on a real Mac desktop Safari (no touch points)", () => {
    expect(rendersHint(env(UA.desktopSafari, { maxTouchPoints: 0 }))).toBe(false);
  });

  it("does NOT show in iOS Chrome (CriOS) or iOS Firefox (FxiOS)", () => {
    expect(rendersHint(env(UA.iphoneChrome))).toBe(false);
    expect(rendersHint(env(UA.iphoneFirefox))).toBe(false);
  });

  it("does NOT show on Android Chrome or desktop Chrome", () => {
    expect(rendersHint(env(UA.androidChrome))).toBe(false);
    expect(rendersHint(env(UA.desktopChrome))).toBe(false);
  });

  it("does NOT show when already installed (navigator.standalone)", () => {
    expect(rendersHint(env(UA.iphoneSafari, { standalone: true }))).toBe(false);
  });

  it("does NOT show when already installed (display-mode: standalone)", () => {
    expect(rendersHint(env(UA.iphoneSafari, { displayModeStandalone: true }))).toBe(false);
  });
});

describe("IosInstallHint — content, dismiss, i18n", () => {
  it("renders the title + all three steps + labelled glyphs on iOS Safari", () => {
    render(<IosInstallHint env={iosSafari} />);
    expect(screen.getByText(t("ios_installTitle"))).toBeInTheDocument();
    expect(screen.getByText(t("ios_step1"))).toBeInTheDocument();
    expect(screen.getByText(t("ios_step2"))).toBeInTheDocument();
    expect(screen.getByText(t("ios_step3"))).toBeInTheDocument();
    // The Share + Add glyphs are labelled for screen readers.
    expect(screen.getByLabelText(t("ios_shareAria"))).toBeInTheDocument();
    expect(screen.getByLabelText(t("ios_addAria"))).toBeInTheDocument();
  });

  it("dismiss persists: after Got it it hides and stays hidden on remount", () => {
    const { container } = render(<IosInstallHint env={iosSafari} />);
    expect(screen.getByText(t("ios_installTitle"))).toBeInTheDocument();
    fireEvent.click(screen.getByText(t("ios_gotIt")));
    expect(container).toBeEmptyDOMElement();
    // Remount (as if a later Complete screen): the persisted flag keeps it hidden.
    cleanup();
    const { container: again } = render(<IosInstallHint env={iosSafari} />);
    expect(again).toBeEmptyDOMElement();
    expect(localStorage.getItem("dilim.iosHint.v1")).toBe("1");
  });

  it("localizes to Russian when the i18n singleton is ru", () => {
    i18n.lang = "ru";
    render(<IosInstallHint env={iosSafari} />);
    expect(screen.getByText(t("ios_installTitle", "ru"))).toBeInTheDocument();
    expect(screen.getByText(t("ios_step2", "ru"))).toBeInTheDocument();
  });
});
