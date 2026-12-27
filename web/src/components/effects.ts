// confetti + tone feedback — tiny, dependency-free. Respects user prefs.
import { prefs } from "../domain/prefs";
import { isNative, nativeHaptic } from "../lib/native";

// OS-level reduce-motion request (separate from the in-app toggle).
const osReducedMotion = () =>
  typeof window !== "undefined" &&
  !!window.matchMedia &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function confetti() {
  if (typeof document === "undefined" || prefs.reduceMotion || osReducedMotion()) return;
  const layer = document.createElement("div");
  layer.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:60;overflow:hidden";
  const colors = ["#1AA34A", "#22B0E0", "#F4B400", "#C0143C", "#7C5CFF"];
  for (let i = 0; i < 90; i++) {
    const c = document.createElement("i");
    c.style.cssText = `position:absolute;top:-14px;left:${Math.random() * 100}vw;width:9px;height:14px;border-radius:2px;background:${colors[i % colors.length]};animation:fall ${1.8 + Math.random() * 1.4}s linear forwards;animation-delay:${Math.random() * 0.5}s;transform:rotate(${Math.random() * 360}deg)`;
    layer.appendChild(c);
  }
  document.body.appendChild(layer);
  setTimeout(() => layer.remove(), 3200);
}

let ctx: AudioContext | null = null;
export function tone(ok: boolean) {
  if (!prefs.soundEnabled) return;
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    ctx = ctx || new AC();
    // The context starts suspended on iOS/Chromium until a user gesture; resume
    // it (tone() only runs from gesture handlers) or the tone is silent.
    if (ctx.state === "suspended") ctx.resume();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.connect(g);
    g.connect(ctx.destination);
    o.type = "sine";
    if (ok) {
      o.frequency.setValueAtTime(660, ctx.currentTime);
      o.frequency.setValueAtTime(880, ctx.currentTime + 0.09);
    } else {
      o.frequency.setValueAtTime(196, ctx.currentTime);
    }
    g.gain.setValueAtTime(0.1, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
    o.start();
    o.stop(ctx.currentTime + 0.25);
  } catch {
    /* ignore */
  }
}

export function haptic(ms = 12) {
  // Vibration is a motion/sensory cue: honor reduce-motion (in-app + OS) and the
  // sound toggle, matching tone()/confetti() which already gate on prefs.
  if (prefs.reduceMotion || !prefs.soundEnabled || osReducedMotion()) return;
  try {
    if (isNative()) nativeHaptic(ms);
    else navigator.vibrate?.(ms);
  } catch {
    /* ignore */
  }
}
