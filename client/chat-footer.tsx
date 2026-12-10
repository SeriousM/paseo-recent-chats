// A bar at the bottom of each chat on phones (Paseo 0.20.3 and later): back and forward through the chats
// you visited, with the start of the previous and next chat's title, one tap instead of the Inbox popup. It
// also reports its chat as the open one, so visits are recorded with the pills switched off too, and keeps
// the history on the device. Desktop has the mouse buttons and Alt+← / Alt+→ instead.
import type { PluginChatFooterItemProps, PluginClientContext } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect } from "react";
import { Pressable, Text, View } from "react-native";
import { moveInHistory, step, useChatHistory } from "./chat-history";
import { chatTitle } from "./format";
import { useFontScale } from "./font-scale";
import { HistoryStore } from "./history-store";
import { directOpener } from "./navigation";
import { reportOpenChat } from "./open-chat";
import { currentTerminals, isTerminalKey } from "./terminals";
import { chatKey } from "./triage";
import { isEntryGone, openChatByKey, useRecents, type OpenTarget } from "./use-recents";

function ChatFooter({ theme, layout, host, agentId, openScreen }: PluginChatFooterItemProps) {
  const key = chatKey(host.id, agentId);
  useEffect(() => {
    if (!layout.compact) return undefined;
    const shown = reportOpenChat(key);
    return () => shown.remove();
  }, [key, layout.compact]);
  if (!layout.compact) return null;
  const open = directOpener();
  const target: OpenTarget = open ? { navigation: { openAgent: open } } : { openScreen };
  return (
    <>
      <HistoryStore />
      <HistoryBar theme={theme} target={target} />
    </>
  );
}

function HistoryBar({ theme, target }: { theme: PluginChatFooterItemProps["theme"]; target: OpenTarget }) {
  const { store, snapshot, result } = useRecents();
  const history = useChatHistory();
  const fs = useFontScale();
  const gone = isEntryGone(store);
  const titleOf = (entry: string | undefined): string | null => {
    if (!entry) return null;
    if (isTerminalKey(entry)) return currentTerminals().find((terminal) => terminal.key === entry)?.title ?? "Terminal";
    const chat = snapshot.chats.find((candidate) => chatKey(candidate.hostId, candidate.agentId) === entry);
    return chat ? chatTitle(chat.title, chat.provider, chat.agentId) : "Chat";
  };
  // The chats a step would open, passing over closed ones as the step does.
  const back = titleOf(step(history, -1, 0, gone)?.key);
  const forward = titleOf(step(history, 1, 0, gone)?.key);
  const go = (by: -1 | 1) => {
    const next = moveInHistory(by, gone);
    if (next) openChatByKey(store, result.all, next, target);
  };
  const side = (by: -1 | 1, title: string | null) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title ? `${by < 0 ? "Back to" : "Forward to"} ${title}` : by < 0 ? "Back" : "Forward"}
      accessibilityState={{ disabled: !title }}
      disabled={!title}
      onPress={() => go(by)}
      style={({ pressed }) => ({
        flex: 1,
        minWidth: 0,
        flexDirection: by < 0 ? "row" : "row-reverse",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 8,
        minHeight: 32,
        borderRadius: 8,
        opacity: !title ? 0.35 : pressed ? 0.6 : 1,
      })}
    >
      <Icon name={by < 0 ? "ArrowLeft" : "ArrowRight"} size={14} color={theme.colors.foregroundMuted} />
      {title ? (
        <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: fs(12), color: theme.colors.foregroundMuted, textAlign: by < 0 ? "left" : "right" }}>
          {title}
        </Text>
      ) : null}
    </Pressable>
  );
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 4 }}>
      {side(-1, back)}
      {side(1, forward)}
    </View>
  );
}

/** Adds the bar where the app offers chat footers; a no-op in older apps. Returns the cleanup. */
export function registerChatFooter(client: PluginClientContext): () => void {
  const add = (client as Partial<PluginClientContext>).addChatFooterItem;
  if (typeof add !== "function") return () => {};
  const cleanup = add.call(client, { id: "history", Component: ChatFooter });
  return () => void cleanup();
}
