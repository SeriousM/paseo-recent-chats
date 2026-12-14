// Keeps the back and forward history on this device across app restarts. Mounted by the chat footer and
// the sidebar view: it puts the saved history back once, then saves each change (a second later, so a burst
// of visits writes once). Paseo stores device settings itself, on phones too.
import * as pluginClient from "@getpaseo/plugin/client";
import { useEffect, useRef } from "react";
import { historySettings } from "../shared/settings";
import { currentHistory, restoreHistory, subscribeHistory } from "./chat-history";

const SAVE_DELAY_MS = 1_000;

// Only apps that offer settings hooks (all supported ones); through the namespace it is just absent otherwise.
const useSettings = "useSettings" in pluginClient ? pluginClient.useSettings : null;

export function HistoryStore() {
  if (!useSettings) return null;
  return <Persist />;
}

function Persist() {
  const settings = useSettings!(historySettings);
  const latest = useRef(settings);
  latest.current = settings;
  const restored = useRef(false);
  const ready = settings.status === "ready";
  useEffect(() => {
    if (!ready || restored.current || settings.status !== "ready") return;
    restored.current = true;
    restoreHistory(settings.values.entries, settings.values.index, settings.values.stamps);
  }, [ready]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = subscribeHistory(() => {
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => {
        const state = latest.current;
        if (state.status !== "ready") return;
        const history = currentHistory();
        const { entries, index } = history;
        const stamps = entries.map((entry) => history.stamps[entry] ?? 0);
        if (state.values.index === index && state.values.entries.join("\n") === entries.join("\n") && state.values.stamps.join() === stamps.join()) return;
        void state.save({ entries: [...entries], index, stamps }, state.revision);
      }, SAVE_DELAY_MS);
    });
    return () => {
      stop();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, []);
  return null;
}
