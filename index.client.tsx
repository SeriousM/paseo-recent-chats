import { getPaseoClient, type PluginClientContext } from "@getpaseo/plugin/client";
import { GoScreen } from "./client/go-screen";
import { registerPills } from "./client/pills";
import { registerChatFooter } from "./client/chat-footer";
import { RecentScreen } from "./client/recent-screen";
import { getStore, SETTINGS_SCREEN_ID, setProjectOpener, setSettingsOpener, setSidebarSwitch, setStore, setTerminalCreator, setTerminalOpener } from "./client/runtime";
import { SettingsScreen } from "./client/settings-screen";
import { RECENT_SCREEN_ID, RecentSidebarItem } from "./client/sidebar-item";
import { RecentSidebarView, SIDEBAR_VIEW_ID } from "./client/sidebar-view";
import { createStore } from "./client/store";
import { GO_SCREEN_ID } from "./client/use-recents";
import { attachPromptJumpKeys, onChatInteraction, setOwnMessageTint, watchSelectedTerminals } from "./client/web";
import { currentTerminals } from "./client/terminals";
import { recordOpenChat } from "./client/chat-history";
import { browsedChat, endBrowsing } from "./client/browse";
import { currentOpenChat } from "./client/open-chat";

export default function contribute(client: PluginClientContext) {
  setStore(
    createStore({
      rpc: (contract, input) => client.rpc(contract, input),
      resolveSelf: async () => (await client.paseo.hosts.list()).self.serverId,
    }),
  );
  setSettingsOpener(() => client.openSettings(SETTINGS_SCREEN_ID));
  // Paseo 0.16 opens its new-workspace screen for a project; older apps lack projects.ref.
  const projects = client.paseo?.projects as { ref?: unknown } | undefined;
  setProjectOpener(typeof projects?.ref === "function" ? (ref) => client.paseo.projects.ref(ref).open() : null);
  // Terminals: created through the host's API, their tab opened by Paseo's reference (0.16 and later).
  const terminals = client.paseo?.terminals as { ref?: unknown } | undefined;
  setTerminalOpener(typeof terminals?.ref === "function" ? (ref) => client.paseo.terminals.ref(ref).focus() : null);
  setTerminalCreator(async (hostId, workspaceId) => (await getPaseoClient(hostId).workspaces.ref(workspaceId).terminals.create()).id);
  // Paseo 0.21 lets a plugin switch the sidebar to its own view and back.
  const sidebarSwitch = typeof (client as Partial<PluginClientContext>).sidebarView?.toggle === "function" ? client.sidebarView : null;
  setSidebarSwitch(sidebarSwitch);

  const cleanups = [
    client.addScreen({ id: RECENT_SCREEN_ID, title: "Recent Chats", Component: RecentScreen }),
    client.addScreen({ id: GO_SCREEN_ID, title: "Opening chat", Component: GoScreen }),
    client.addSettingsScreen({ id: SETTINGS_SCREEN_ID, title: "Recent Chats", icon: "Inbox", Component: SettingsScreen }),
    client.addSidebarHeaderItem({ id: "recent", title: "Recent Chats", Component: RecentSidebarItem }),
    // Paseo 0.16 and later: Recent Chats can also be the whole sidebar. Older apps lack this; the item above stays.
    ...(typeof client.addSidebarView === "function"
      ? [
          client.addSidebarView({
            id: SIDEBAR_VIEW_ID,
            title: "Recent Chats",
            description: "Your chats by project or by what needs you, from every host",
            Component: (props) => <RecentSidebarView {...props} openScreen={(input) => client.openScreen(input)} />,
          }),
        ]
      : []),
    client.addCommandCenterItem({
      id: "open-recent-chats",
      title: "Recent Chats",
      icon: "Inbox",
      keywords: ["inbox", "unread", "switch", "chat", "agent"],
      context: "global",
      onSelect: ({ openScreen }) => openScreen({ screenId: RECENT_SCREEN_ID }),
    }),
    ...(sidebarSwitch
      ? [
          client.addCommandCenterItem({
            id: "toggle-sidebar-view",
            title: "Recent Chats: switch the sidebar to or from Recent Chats",
            icon: "Inbox",
            keywords: ["sidebar", "view", "workspaces", "inbox"],
            context: "global",
            onSelect: () => void sidebarSwitch.toggle(SIDEBAR_VIEW_ID),
          }),
        ]
      : []),
    registerPills(client),
    // Phones: back and forward under each chat.
    registerChatFooter(client),
    attachPromptJumpKeys(),
    // A terminal tab that becomes the selected one is a visit, for back and forward (desktop and web).
    watchSelectedTerminals((id) => {
      const terminal = currentTerminals().find((candidate) => candidate.id === id);
      if (terminal) recordOpenChat(terminal.key);
    }),
    // Your own message bubbles, tinted while the setting is on (desktop and web).
    (() => {
      const apply = () => setOwnMessageTint(getStore().getSnapshot().prefs.colorOwnMessages);
      apply();
      const stop = getStore().subscribe(apply);
      return () => (stop(), setOwnMessageTint(false));
    })(),
    // A chat that was opened while it waited for you is marked read once you do something in it (see browse.ts).
    onChatInteraction(() => {
      const key = browsedChat();
      if (!key || key !== currentOpenChat()) return;
      endBrowsing();
      getStore().markRead([key]);
    }),
  ];

  return () => {
    for (const cleanup of cleanups.reverse()) void cleanup();
    getStore().dispose();
    setStore(null);
    setSettingsOpener(null);
    setSidebarSwitch(null);
    setProjectOpener(null);
    setTerminalOpener(null);
    setTerminalCreator(null);
  };
}
