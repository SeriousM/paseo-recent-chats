// A bar at the bottom of each chat on phones (Paseo 0.20.3 and later): back and forward through the chats
// you visited, one tap instead of opening the Inbox popup. It also reports its chat as the open one, so visits
// are recorded with the pills switched off too. Desktop has the mouse buttons and Alt+← / Alt+→ instead.
import type { PluginChatFooterItemProps, PluginClientContext } from "@getpaseo/plugin/client";
import { useEffect } from "react";
import { View } from "react-native";
import { directOpener } from "./navigation";
import { reportOpenChat } from "./open-chat";
import { HistoryButtons } from "./recent-panel";
import { chatKey } from "./triage";
import type { OpenTarget } from "./use-recents";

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
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 8 }}>
      <HistoryButtons theme={theme} target={target} />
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
