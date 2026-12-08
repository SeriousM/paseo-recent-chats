// The chat shortcuts. On Paseo 0.20 and later they are Paseo's own keyboard shortcuts: listed and changeable
// in Settings → Shortcuts, with clash warnings, and run from the Command Center too. Paseo runs an action in
// the plugin copy of the host on screen and hands it the focused chat, so nothing has to guess which chat is
// open or which copy takes the key. Older apps get the same keys as Alt keys on the page (desktop and web).
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { currentOpenChat } from "./open-chat";
import { requestSearch } from "./reveal";
import { chatKey, keyHost } from "./triage";
import { onAltKey } from "./web";

export type ChatCommand = "pin" | "later" | "rename" | "inbox" | "focusHost" | "reveal";

/** Action id (kept across versions: Settings saves the user's keys under it), name, default keys and the page key. */
export const SHORTCUTS: readonly { id: string; command: ChatCommand | "search"; title: string; combo: string; code: string }[] = [
  { id: "inbox", command: "inbox", title: "Recent Chats: open the Inbox popup", combo: "Alt+I", code: "KeyI" },
  { id: "search", command: "search", title: "Recent Chats: search the list", combo: "Alt+S", code: "KeyS" },
  { id: "reveal", command: "reveal", title: "Recent Chats: show the open chat in the list", combo: "Alt+J", code: "KeyJ" },
  { id: "rename", command: "rename", title: "Recent Chats: rename the chat", combo: "Alt+R", code: "KeyR" },
  { id: "pin", command: "pin", title: "Recent Chats: pin or unpin the chat", combo: "Alt+P", code: "KeyP" },
  { id: "later", command: "later", title: "Recent Chats: Later or read", combo: "Alt+L", code: "KeyL" },
  { id: "focus-host", command: "focusHost", title: "Recent Chats: focus on the chat's host", combo: "Alt+F", code: "KeyF" },
];

/** True when this app registers shortcuts as Paseo's own (0.20 and later). */
export const nativeShortcuts = (client: PluginClientContext): boolean =>
  typeof (client as Partial<PluginClientContext>).addAction === "function" &&
  typeof (client as Partial<PluginClientContext>).addKeybinding === "function";

/**
 * Registers the shortcuts. `run` gets the chat's key; it returns false when it did nothing (the page key is then
 * left to Paseo). `selfId` is this copy's host: on the page, marks are taken only by the copy of the chat's own
 * host, whose store runs while that chat is on screen. Returns the cleanup.
 */
export function registerShortcuts(
  client: PluginClientContext,
  run: Record<ChatCommand, (key: string) => boolean>,
  selfId: () => string | null,
): () => void {
  if (nativeShortcuts(client)) {
    const cleanups = SHORTCUTS.flatMap((shortcut) => [
      shortcut.command === "search"
        ? client.addAction({ id: shortcut.id, title: shortcut.title, icon: "Search", context: "global", run: () => requestSearch() })
        : client.addAction({
            id: shortcut.id,
            title: shortcut.title,
            context: "agent",
            run: ({ agent }) => void run[shortcut.command as ChatCommand](chatKey(agent.hostId, agent.id)),
          }),
      client.addKeybinding({ action: shortcut.id, combo: shortcut.combo }),
    ]);
    return () => {
      for (const cleanup of cleanups.reverse()) void cleanup();
    };
  }
  const stops = SHORTCUTS.map((shortcut) =>
    onAltKey(shortcut.code, () => {
      if (shortcut.command === "search") {
        requestSearch();
        return true;
      }
      const key = currentOpenChat();
      if (!key && shortcut.command !== "inbox") return false;
      // Marks are saved by the store of the chat's own host (see above).
      const own = shortcut.command !== "pin" && shortcut.command !== "later";
      if (!own && (selfId() === null || keyHost(key ?? "") !== selfId())) return false;
      return run[shortcut.command](key ?? "");
    }),
  );
  return () => {
    for (const stop of stops) stop();
  };
}
