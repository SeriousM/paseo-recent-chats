// Text in the sidebar list follows the interface font size set in Paseo (Settings, Appearance), like
// Paseo's own workspace list. Paseo scales its type ramp by that size over its default; the list's sizes
// are authored for that default and scale the same way. Paseo 0.21 hands the size to plugins in the theme,
// on every platform. Older apps do not: on web and desktop the setting is then re-read every few seconds
// while a list is on screen, and phones keep the default.
import type { PluginTheme } from "@getpaseo/plugin";
import { useSyncExternalStore } from "react";
import { Platform } from "react-native";
import { readUiFontSize } from "./web";

/** Paseo's default interface font size on web and desktop, the size this plugin's text is authored for. */
const BASE_UI_FONT_SIZE = 14;
/** Paseo's default interface font size in the phone apps, where the plugin's text is shown unscaled. */
const NATIVE_UI_FONT_SIZE = 15;
const POLL_MS = 3000;

let scale = 1;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;

function refresh(): void {
  const next = (readUiFontSize() ?? BASE_UI_FONT_SIZE) / BASE_UI_FONT_SIZE;
  if (next === scale) return;
  scale = next;
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!timer) {
    refresh();
    timer = setInterval(refresh, POLL_MS);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

/** A font size authored for Paseo's default, scaled to the interface size the user chose. */
export type FontSizer = (size: number) => number;

const sizers = new Map<number, FontSizer>();
function sizerFor(value: number): FontSizer {
  let sizer = sizers.get(value);
  if (!sizer) {
    sizer = (size) => Math.round(size * value * 2) / 2;
    sizers.set(value, sizer);
  }
  return sizer;
}

/** The sizer for the interface font size in `theme` (Paseo 0.21 and later), else the one read from the app. */
export function useFontScale(theme: PluginTheme): FontSizer {
  const base = theme.fontSize?.base;
  const value = useSyncExternalStore(base ? noSubscription : subscribe, () => scale);
  if (base) return sizerFor(base / (Platform.OS === "web" ? BASE_UI_FONT_SIZE : NATIVE_UI_FONT_SIZE));
  return sizerFor(value);
}

const noSubscription = (): (() => void) => () => {};
