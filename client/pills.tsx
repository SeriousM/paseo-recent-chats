import type {
  PluginButton,
  PluginButtonContentProps,
  PluginButtonIconProps,
  PluginButtonRegistration,
  PluginClientContext,
} from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Pressable, ScrollView, View } from "react-native";
import type { PaseoAgentListResult } from "./paseo-types";
import { getStore } from "./runtime";
import { HostFilter, isDark, ledColor, TriageList } from "./triage-list";
import { hostColors } from "./format";
import { buildTriage, chatKey, keyHost, nextUp, type TriageResult } from "./triage";
import { isEntryGone, limitsOf, openChat, openChatByKey, useRecents, type OpenTarget } from "./use-recents";
import { directOpener } from "./navigation";
import { moveInHistory, recordChatUsed } from "./chat-history";
import { registerShortcuts } from "./shortcuts";
import { requestReveal } from "./reveal";
import { listShown, publishDrafts } from "./drafts";
import { knownAgentIds } from "./store";
import { currentHiddenHosts } from "./host-filter";
import { currentOpenChat, reportOpenChat } from "./open-chat";
import { appActive, hideStrayPopup, isAwayFromChats, jumpPrompt, onAltKey, onAltShiftHeld, onBackForward, onListKeys, pressComposerPill, watchShown } from "./web";
import { isLater } from "./overlay";
import { isCatchingUp, onCatchUpRuns, startCatchUp } from "./catch-up";
import { browsedChat, endBrowsing } from "./browse";
import { currentLinger } from "./linger";
import { numberedChats, setNumbersShown } from "./numbered";
import { RECENT_SCREEN_ID } from "./sidebar-item";
import { HistoryButtons } from "./recent-panel";
import { PILL_IDS, pillsInOrder, type PillId } from "../shared/settings";
import { useTouchInput } from "./input";
import { RenameField } from "./rename-field";

/** The Inbox pill's title, which is also how Alt+I finds it on screen. */
const INBOX_TITLE = "Recent Chats inbox";
/** How often this host's composers are read for unsent text. */
const DRAFT_POLL_MS = 3_000;
/** How many of a host's newest chats are checked for drafts. */
const DRAFT_CHATS = 30;
/** How often the composer of a chat opened from the list is checked for typing. */
const BROWSE_POLL_MS = 1_000;
/** How often the composer of the chat on screen is checked for text, to tell messages you sent yourself. */
const TYPING_POLL_MS = 1_000;
/** A message counts as yours when the chat's composer held text this shortly before it was sent. */
const TYPED_WITHIN_MS = 10_000;
/** How long after its composer emptied a queued message still counts as yours when it arrives. */
const SENT_WITHIN_MS = 5 * 60_000;
const PILL_PAGE_SIZE = 200;
const PILL_MAX_PAGES = 25;

// Host that owns this installation's pills, learned from the first pill icon that renders.
let pillHostId: string | null = null;

/** "3 waiting · 1▶": the chats that wait for you, then the running ones; "Inbox" when there are none. */
function inboxLabel(result: TriageResult): string {
  const parts: string[] = [];
  if (result.counts.unread) parts.push(`${result.counts.unread} waiting`);
  if (result.counts.running) parts.push(`${result.counts.running}\u25B6`);
  return parts.length ? parts.join(" \u00B7 ") : "Inbox";
}

/**
 * Remembers the host for Later, and reports the icon's chat as the open one while it is shown. Returns
 * the ref for the icon's wrapper, whose size tells (on the web) whether the chat's tab is on screen.
 */
function useShownChat(props: PluginButtonIconProps) {
  const agentId = props.context === "agent" ? props.agentId : null;
  const hostId = props.host.id;
  const node = useRef<View>(null);
  useEffect(() => {
    pillHostId = hostId;
    if (!agentId) return undefined;
    const shown = reportOpenChat(chatKey(hostId, agentId));
    const stopWatching = watchShown(node.current, shown.setVisible);
    return () => {
      stopWatching();
      shown.remove();
    };
  }, [hostId, agentId]);
  return node;
}

function InboxIcon(props: PluginButtonIconProps) {
  const { theme, size } = props;
  const { result } = useRecents();
  const node = useShownChat(props);
  const color = result.worstUnread
    ? ledColor(theme, result.worstUnread)
    : result.counts.running
      ? ledColor(theme, "running")
      : theme.colors.foregroundMuted;
  return (
    <View ref={node}>
      <Icon name="Inbox" size={size} color={color} />
    </View>
  );
}

/**
 * The pin state of the chat: an accent pin while it is pinned, a struck-through grey pin while it is not. Paseo
 * gives a pill's icon room for one icon only, so what a press does is in the label ("Later" or "Read").
 */
function LaterIcon(props: PluginButtonIconProps) {
  const { snapshot } = useRecents();
  const node = useShownChat(props);
  const key = props.context === "agent" ? chatKey(props.host.id, props.agentId) : null;
  const pinned = key !== null && snapshot.overlay[key]?.pinnedAt !== undefined;
  return (
    <View ref={node}>
      <Icon name={pinned ? "Pin" : "PinOff"} size={props.size} color={pinned ? props.theme.colors.accent : props.theme.colors.foregroundMuted} />
    </View>
  );
}

/** The chat's host (the host whose copy registered the pill) in the colour set for it in Paseo. */
function CatchUpIcon(props: PluginButtonIconProps) {
  return <Icon name="Sparkles" size={props.size} color={props.color} />;
}

function HostIcon(props: PluginButtonIconProps) {
  const { snapshot } = useRecents();
  const tint = hostColors(snapshot.hostColors[props.host.id], isDark(props.theme.colors.surface0));
  return <Icon name="Server" size={props.size} color={tint?.text ?? props.theme.colors.foregroundMuted} />;
}

/**
 * The chat whose title field the next Inbox popup opens with (Alt+R), for a second. Read, not taken: Paseo can
 * draw the popup more than once (a stray copy, see hideStrayPopup), and every copy has to see it. Shared on
 * globalThis: the copy of the plugin that takes Alt+R is often not the one of the chat's host, whose pill
 * opens the popup. The shape is a contract between plugin versions: change it together with the key.
 */
interface RenameRequest {
  pending: { key: string; at: number; id: number } | null;
  listeners: Set<() => void>;
}
const renameShared = (): RenameRequest =>
  ((globalThis as Record<string, unknown>)["__paseoRecentChats.renameRequest.v1"] ??= { pending: null, listeners: new Set() }) as RenameRequest;
function requestRename(key: string | null): void {
  const shared = renameShared();
  shared.pending = key ? { key, at: Date.now(), id: (shared.pending?.id ?? 0) + 1 } : null;
  for (const listener of [...shared.listeners]) listener();
}
/**
 * The rename asked for within the last second, live: Paseo keeps the popup's content mounted between
 * openings, so it has to follow each new request, not only the one present when it first appeared.
 */
function usePendingRename(): { key: string; id: number } | null {
  const current = useSyncExternalStore(
    (listener) => {
      const { listeners } = renameShared();
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => renameShared().pending,
  );
  return current && Date.now() - current.at < 1000 ? current : null;
}

function createInboxContent(client: PluginClientContext) {
  return function InboxContent(props: PluginButtonContentProps) {
    const { theme, layout, close } = props;
    const { store, snapshot, result } = useRecents();
    // Alt+R: this chat's title field opens at once (when the chat is listed).
    const rename = usePendingRename();
    const target = { openScreen: (input: { screenId: string; params?: Record<string, string> }) => client.openScreen(input) };
    const [hostsOpen, setHostsOpen] = useState(false);
    const touch = useTouchInput();
    const manyHosts = snapshot.hosts.length >= 2;
    const tone = hostsOpen ? theme.colors.foreground : theme.colors.foregroundMuted;
    // ↑ ↓ choose a row, Enter opens it (Alt+I opens this popup from the keyboard). The choice starts on the
    // chat this popup belongs to when it is listed, else on the first row.
    const [visible, setVisible] = useState<readonly string[]>([]);
    const [chosen, setChosen] = useState<string | null>(null);
    const own = props.context === "agent" ? chatKey(props.host.id, props.agentId) : null;
    const ownPinned = own !== null && snapshot.overlay[own]?.pinnedAt !== undefined;
    // The header pencil opens the title field under the header, not in the chat's row: the row may sit far down
    // the list, where a phone's keyboard covers it.
    const [renamingOwn, setRenamingOwn] = useState(false);
    const headerButton = { width: touch ? 36 : 24, height: touch ? 36 : 24, alignItems: "center" as const, justifyContent: "center" as const, borderRadius: 6 };
    const selected =
      chosen !== null && visible.includes(chosen) ? chosen : own !== null && visible.includes(own) ? own : (visible[0] ?? null);
    const keys = useRef({ visible, selected, result });
    keys.current = { visible, selected, result };
    const root = useRef<View>(null);
    // A stray copy of this popup (from a hidden copy of the composer) is hidden and ignores the keys.
    const stray = useRef(false);
    // Before the first paint, so the stray copy is never seen.
    useLayoutEffect(() => hideStrayPopup(root.current, (value) => (stray.current = value)), []);
    useEffect(
      () =>
        onListKeys((key) => {
          const { visible: list, selected: current, result: latest } = keys.current;
          // Only while this popup is on screen: the app may keep it mounted after it closes.
          if (stray.current || list.length === 0 || (root.current as unknown as { offsetParent?: unknown } | null)?.offsetParent === null) return false;
          if (key === "enter") {
            const row = latest.all.find((candidate) => candidate.key === current);
            if (!row) return false;
            close();
            openChat(store, row, target);
            return true;
          }
          const at = current === null ? -1 : list.indexOf(current);
          // Page Up / Page Down move by five rows; Home and End to the first and last.
          const step = { up: -1, down: 1, pageUp: -5, pageDown: 5, home: -list.length, end: list.length }[key];
          const next = Math.max(0, Math.min(list.length - 1, (at < 0 ? 0 : at) + step));
          setChosen(list[next] ?? null);
          return true;
        }),
      [close, store],
    );
    // Paseo 0.20 gives the popup a fixed-size canvas and leaves scrolling to it: the header stays, the list
    // scrolls. In older apps the popup grows with its content and scrolls itself; this shrinks only when bound.
    return (
      <View ref={root} style={{ flexShrink: 1, minHeight: 0, maxHeight: "100%" }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 2, paddingHorizontal: 6, paddingTop: 4 }}>
          {manyHosts ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Hosts: which hosts are listed, and grouping by host"
              accessibilityState={{ expanded: hostsOpen }}
              onPress={() => setHostsOpen(!hostsOpen)}
              hitSlop={4}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                paddingHorizontal: 6,
                minHeight: touch ? 36 : 24,
                borderRadius: 7,
                borderWidth: 1,
                borderColor: hostsOpen ? theme.colors.border : "transparent",
                backgroundColor: hostsOpen ? theme.colors.surface2 : "transparent",
              }}
            >
              <Icon name="Server" size={13} color={tone} />
              <Icon name={hostsOpen ? "ChevronUp" : "ChevronDown"} size={11} color={tone} />
            </Pressable>
          ) : null}
          {own ? (
            <>
              {/* The chat this popup belongs to: pin it, or rename it (as Alt+P and Alt+R do). */}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={ownPinned ? "Unpin this chat (Alt+P)" : "Pin this chat (Alt+P)"}
                accessibilityState={{ selected: ownPinned }}
                onPress={() => store.setPinned(own, !ownPinned)}
                hitSlop={4}
                style={headerButton}
              >
                <Icon name={ownPinned ? "PinOff" : "Pin"} size={13} color={ownPinned ? theme.colors.accent : theme.colors.foregroundMuted} />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Rename this chat (Alt+R)"
                onPress={() => setRenamingOwn(true)}
                hitSlop={4}
                style={headerButton}
              >
                <Icon name="Pencil" size={13} color={theme.colors.foregroundMuted} />
              </Pressable>
            </>
          ) : null}
          <View style={{ flex: 1 }} />
          <HistoryButtons theme={theme} target={target} onNavigate={close} />
        </View>
        {renamingOwn && own ? (
          <View style={{ flexDirection: "row", paddingHorizontal: 10, paddingVertical: 6 }}>
            <RenameField
              theme={theme}
              compact={touch}
              initial={snapshot.chats.find((chat) => chatKey(chat.hostId, chat.agentId) === own)?.title ?? ""}
              onSave={(next) => store.renameChat(own, next)}
              onClose={() => setRenamingOwn(false)}
            />
          </View>
        ) : null}
        {manyHosts && hostsOpen ? (
          <HostFilter
            theme={theme}
            compact={touch}
            hosts={snapshot.hosts}
            hostColors={snapshot.hostColors}
            onToggle={store.toggleHost}
            groupByHost={snapshot.prefs.groupByHost}
            onToggleGroupByHost={() => store.updatePrefs({ groupByHost: !snapshot.prefs.groupByHost })}
          />
        ) : null}
        <ScrollView
          style={{ flexShrink: 1, minHeight: 0 }}
          contentContainerStyle={{ paddingBottom: 6 }}
          nestedScrollEnabled
          keyboardShouldPersistTaps="handled"
        >
        <TriageList
          hideHostFilter
          theme={theme}
          compact={touch}
          narrow={layout.compact}
          result={result}
          snapshot={snapshot}
          onToggleHost={store.toggleHost}
          onToggleGroupByHost={() => store.updatePrefs({ groupByHost: !snapshot.prefs.groupByHost })}
          onToggleSort={store.toggleSort}
          onOpen={(row) => {
            close();
            openChat(store, row, target);
          }}
          onMarkRead={store.markRead}
          onMarkUnread={store.markUnread}
          onSetPinned={store.setPinned}
          onRename={store.renameChat}
          footer="first"
          cards
          showSettingsButton
          selectedKey={selected}
          rename={rename}
          onVisibleRows={setVisible}
          onShowAll={() => {
            close();
            client.openScreen({ screenId: RECENT_SCREEN_ID });
          }}
        />
        </ScrollView>
      </View>
    );
  };
}

/** Registers the inbox and Later pills on every chat of the selected host and keeps them current. */
export function registerPills(client: PluginClientContext): () => void {
  const store = getStore();
  const lifetime = new AbortController();
  const InboxContent = createInboxContent(client);
  // Per chat: its workspace and its pills. Paseo shows a chat's pills in the order they were added, so they
  // are added in the order chosen in the settings, and added again when that order changes.
  const registered = new Map<string, { workspaceId: string; pills: Map<PillId, PluginButtonRegistration>; laterLabel: string; catchUpLabel: string }>();
  let lastLabel = "Inbox";
  let lastVisible: Record<PillId, boolean> = { inbox: true, later: true, host: false, catchup: false };
  let lastOrder: PillId[] = [...PILL_IDS];
  // This copy's host: every chat that gets these pills runs on it. Its label names the host pill.
  let selfId: string | null = null;
  let lastHostLabel = "Host";
  const hostLabel = () => store.getSnapshot().hosts.find((host) => host.id === selfId)?.label ?? "Host";
  void client.paseo.hosts
    .list()
    .then(({ self }) => {
      selfId = self.serverId;
      refresh();
    })
    .catch(() => {});
  let release: (() => Promise<void>) | null = null;

  /** The Catch up pill's text: what it does, or that it is being written. */
  function catchUpLabel(agentId: string): string {
    return isCatchingUp(chatKey(selfId ?? pillHostId ?? "", agentId)) ? "Catching up\u2026" : "Catch up";
  }

  /** The Later pill's text for a chat of this host: its state, "Read", or "Unread" while it is kept unread. */
  function laterLabel(agentId: string): string {
    const host = selfId ?? pillHostId;
    return host && isLater(store.getSnapshot().overlay, chatKey(host, agentId)) ? "\u{1F552} Unread" : "\u2713 Read";
  }

  /**
   * Read or Later for a chat. Kept unread (set aside with Later, or opened and not yet acted in): marks it read,
   * which counts as acting in it. Otherwise: marks it unread, then opens the next chat when "After Later" says so.
   */
  function toggleLater(key: string): void {
    if (isLater(store.getSnapshot().overlay, key)) {
      if (key === browsedChat()) endBrowsing();
      store.markRead([key]);
      return;
    }
    store.markUnread(key);
    const snapshot = store.getSnapshot();
    if (snapshot.prefs.laterBehavior !== "jump") return;
    // Same view as the lists: grouped by host the top of the list is the first host's.
    const next = nextUp(
      buildTriage(snapshot.chats, snapshot.overlay, limitsOf(snapshot.prefs), Date.now(), {
        groupByHost: snapshot.prefs.groupByHost,
        hostOrder: snapshot.hosts.map((host) => host.id),
        sectionOrder: snapshot.prefs.sectionOrder,
        sectionSort: snapshot.prefs.sectionSort,
      }),
      key,
    );
    if (next) openChat(store, next, { openScreen: (input) => client.openScreen(input) });
  }

  // The chat shortcuts (shortcuts.ts): Paseo's own keyboard shortcuts on 0.20 and later, else Alt keys on the page.
  const stopShortcuts = registerShortcuts(client, {
    pin: (key) => {
      store.setPinned(key, store.getSnapshot().overlay[key]?.pinnedAt === undefined);
      return true;
    },
    later: (key) => {
      toggleLater(key);
      return true;
    },
    rename: (key) => {
      requestRename(key);
      if (pressComposerPill(INBOX_TITLE)) return true;
      requestRename(null);
      return false;
    },
    inbox: () => pressComposerPill(INBOX_TITLE),
    // Focus on the chat's host (every other host switched off), and back to all hosts. Any host already
    // switched off counts as focused: the next press shows them all.
    focusHost: (key) => {
      if (currentHiddenHosts().length > 0) {
        store.showAllHosts();
        return true;
      }
      if (store.getSnapshot().hosts.length < 2) return false;
      store.showOnlyHost(keyHost(key));
      return true;
    },
    reveal: (key) => {
      requestReveal(key);
      return true;
    },
  }, () => selfId);

  // Keys open chats the way Paseo does when the sidebar view offers it, else through the go screen.
  const keyTarget = (): OpenTarget => {
    const open = directOpener();
    return open ? { navigation: { openAgent: open } } : { openScreen: (input) => client.openScreen(input) };
  };

  // The mouse's back and forward buttons and Alt+← / Alt+→ step through the visited chats, whatever is on screen
  // (also in focus mode, with the sidebar hidden).
  const stopBackForward = onBackForward((by) => {
    const key = moveInHistory(by, isEntryGone(store), isAwayFromChats());
    if (!key) return;
    const snapshot = store.getSnapshot();
    const rows = buildTriage(snapshot.chats, snapshot.overlay, limitsOf(snapshot.prefs), Date.now(), { linger: currentLinger() }).all;
    openChatByKey(store, rows, key, keyTarget());
  });

  // Alt+Shift+1 … 9 open the first to ninth chat of Needs you as the list on screen numbers them; the numbers
  // show while Alt+Shift is held. Alt+1 … 9 and Ctrl+1 … 9 are Paseo's (tabs and workspaces), which takes them
  // before a plugin sees them.
  const stopAltDigits = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((number) =>
    onAltKey(
      `Digit${number}`,
      () => {
        const key = numberedChats()[number - 1];
        if (!key) return false;
        const snapshot = store.getSnapshot();
        const row = buildTriage(snapshot.chats, snapshot.overlay, limitsOf(snapshot.prefs), Date.now(), {
          linger: currentLinger(),
        }).all.find((candidate) => candidate.key === key);
        if (!row) return false;
        openChat(store, row, keyTarget());
        return true;
      },
      true,
    ),
  );
  const stopNumbersShown = onAltShiftHeld(setNumbersShown);

  // Unsent text in this host's chats, for the draft mark on the rows (see drafts.ts). Paseo offers no
  // notice when a draft changes, so the composers are read again every few seconds.
  const readDrafts = () => {
    // Only while the app is in front and a list that shows the mark is on screen, and only in the copy of the
    // host whose chat is on screen: drafts are typed into the chat on screen, so other hosts' stay as they were.
    if (!selfId || typeof client.composers !== "function" || !appActive() || !listShown()) return;
    const open = currentOpenChat();
    if (open && keyHost(open) !== selfId) return;
    const keys = new Set<string>();
    const ids = knownAgentIds(selfId, DRAFT_CHATS);
    if (open && !ids.includes(open.slice(open.indexOf(":") + 1))) ids.push(open.slice(open.indexOf(":") + 1));
    for (const agentId of ids) {
      if (client.composers({ agentId }).some((composer) => composer.prompt.trim().length > 0)) keys.add(chatKey(selfId, agentId));
    }
    publishDrafts(selfId, keys);
  };
  const draftTimer = setInterval(readDrafts, DRAFT_POLL_MS);

  // A chat opened while it waited for you turns read once you do something in it (see browse.ts). Typing is
  // seen through its composer here, on every platform; on desktop and web clicks and keys count as well
  // (index.client.tsx). Only this host's copy can read the composer of this host's chat.
  // A message you sent yourself makes its chat the most recent in back and forward (like letting go of Ctrl):
  // the chat on screen had text in its composer, the composer emptied, and the chat's last message of yours
  // moved forward. A message put into the chat another way (another agent) leaves the composer alone.
  // Only this host's copy can read the composer of this host's chat.
  // A message sent while the chat runs is queued: it counts once it shows up (queued or delivered), up to
  // SENT_WITHIN_MS after its composer emptied, wherever you are by then.
  let typed: { key: string; at: number } | null = null;
  const emptied = new Map<string, number>();
  const sentBy = new Map<string, { at: number | null; queued: number }>();
  const typingTimer = setInterval(() => {
    const key = currentOpenChat();
    if (!key || !selfId || keyHost(key) !== selfId || typeof client.composers !== "function" || !appActive()) return;
    // Paseo may hold hidden copies of the composer: any one with text counts.
    const hasText = client.composers({ agentId: key.slice(key.indexOf(":") + 1) }).some((composer) => composer.prompt.trim().length > 0);
    if (hasText) typed = { key, at: Date.now() };
    else if (typed?.key === key && Date.now() - typed.at < TYPED_WITHIN_MS && !emptied.has(key)) emptied.set(key, Date.now());
  }, TYPING_POLL_MS);
  const stopSent = store.subscribe(() => {
    if (!selfId) return;
    let sent = false;
    const now = Date.now();
    for (const [key, at] of emptied) if (now - at > SENT_WITHIN_MS) emptied.delete(key);
    for (const chat of store.getSnapshot().chats) {
      if (chat.hostId !== selfId) continue;
      const key = chatKey(chat.hostId, chat.agentId);
      const before = sentBy.get(key);
      const queued = chat.queued ?? 0;
      sentBy.set(key, { at: chat.lastUserMessageAt, queued });
      if (!before) continue;
      const delivered = chat.lastUserMessageAt !== null && (before.at === null || chat.lastUserMessageAt > before.at);
      if (!delivered && queued <= before.queued) continue;
      sent = true;
      const justTyped = typed?.key === key && now - typed.at < TYPED_WITHIN_MS && key === currentOpenChat();
      if (justTyped || emptied.has(key)) {
        emptied.delete(key);
        recordChatUsed(key);
      }
    }
    // A sent draft leaves its composer empty: drop the draft mark now instead of at the next poll.
    if (sent) readDrafts();
  });

  // A draft already there when the chat was opened is not typing: only a change to it counts.
  let seen: { key: string; prompt: string } | null = null;
  const browseTimer = setInterval(() => {
    const key = browsedChat();
    if (!key || !selfId || keyHost(key) !== selfId || typeof client.composers !== "function" || !appActive()) {
      seen = null;
      return;
    }
    const agentId = key.slice(key.indexOf(":") + 1);
    const prompt = client.composers({ agentId })[0]?.prompt ?? "";
    if (seen?.key !== key) {
      seen = { key, prompt };
      return;
    }
    if (prompt === seen.prompt) return;
    seen = null;
    endBrowsing();
    store.markRead([key]);
  }, BROWSE_POLL_MS);

  function button(pill: PillId, agentId: string): PluginButton {
    switch (pill) {
      case "inbox":
        return {
          title: INBOX_TITLE,
          icon: InboxIcon,
          label: lastLabel,
          visible: lastVisible.inbox,
          behavior: { kind: "popover", Content: InboxContent },
        };
      case "later":
        return {
          title: "Whether this chat is read or unread. Press (or Alt+L) to switch: unread keeps it in Needs you for later",
          icon: LaterIcon,
          label: laterLabel(agentId),
          visible: lastVisible.later,
          behavior: { kind: "action", onPress: () => toggleLater(chatKey(selfId ?? pillHostId ?? "", agentId)) },
        };
      case "catchup":
        return {
          title: "Catch up: a small model writes where this chat stands and what comes next (shown above the chat's footer)",
          icon: CatchUpIcon,
          label: catchUpLabel(agentId),
          visible: lastVisible.catchup,
          behavior: { kind: "action", onPress: () => startCatchUp(chatKey(selfId ?? pillHostId ?? "", agentId)) },
        };
      case "host":
        return {
          title: "The host this chat runs on. Press (or Alt+\u2191) to jump to your previous message in this chat",
          icon: HostIcon,
          label: lastHostLabel,
          visible: lastVisible.host,
          behavior: { kind: "action", onPress: () => void jumpPrompt("ArrowUp") },
        };
    }
  }

  function addPills(agentId: string, workspaceId: string) {
    const pills = new Map<PillId, PluginButtonRegistration>();
    for (const pill of lastOrder) pills.set(pill, client.addComposerPill({ id: pill, workspaceId, agentId, button: button(pill, agentId) }));
    registered.set(agentId, { workspaceId, pills, laterLabel: laterLabel(agentId), catchUpLabel: catchUpLabel(agentId) });
  }

  function register(agent: { id: string; workspaceId?: string | null }) {
    if (lifetime.signal.aborted || !agent.workspaceId) return;
    const existing = registered.get(agent.id);
    if (existing?.workspaceId === agent.workspaceId) return;
    unregister(agent.id);
    addPills(agent.id, agent.workspaceId);
  }

  function unregister(agentId: string) {
    for (const pill of registered.get(agentId)?.pills.values() ?? []) pill.remove();
    registered.delete(agentId);
  }

  function refresh() {
    const snapshot = store.getSnapshot();
    const label = inboxLabel(buildTriage(snapshot.chats, snapshot.overlay, limitsOf(snapshot.prefs), Date.now()));
    const visible = {
      inbox: snapshot.prefs.showInboxPill,
      later: snapshot.prefs.showLaterPill,
      host: snapshot.prefs.showHostPill,
      catchup: snapshot.prefs.showCatchUpPill && selfId !== null && Boolean(snapshot.prefs.catchUpModels[selfId]),
    };
    const order = pillsInOrder(snapshot.prefs.pillOrder);
    const host = hostLabel();
    const reorder = order.join() !== lastOrder.join();
    const changed =
      label !== lastLabel || host !== lastHostLabel || PILL_IDS.some((pill) => visible[pill] !== lastVisible[pill]);
    if (reorder || changed) {
      lastLabel = label;
      lastVisible = visible;
      lastOrder = order;
      lastHostLabel = host;
    }
    for (const [agentId, entry] of [...registered]) {
      if (reorder) {
        unregister(agentId);
        addPills(agentId, entry.workspaceId);
        continue;
      }
      if (changed) {
        entry.pills.get("inbox")?.update({ label, visible: visible.inbox });
        entry.pills.get("later")?.update({ visible: visible.later });
        entry.pills.get("host")?.update({ label: host, visible: visible.host });
        entry.pills.get("catchup")?.update({ visible: visible.catchup });
      }
      const catching = catchUpLabel(agentId);
      if (catching !== entry.catchUpLabel) {
        entry.catchUpLabel = catching;
        entry.pills.get("catchup")?.update({ label: catching });
      }
      // Each chat's Later pill says whether that chat is marked Later.
      const later = laterLabel(agentId);
      if (later !== entry.laterLabel) {
        entry.laterLabel = later;
        entry.pills.get("later")?.update({ label: later });
      }
    }
  }
  const unsubscribe = store.subscribe(refresh);
  const stopCatchUps = onCatchUpRuns(refresh);

  const directory = { filter: { includeArchived: false }, sort: [{ key: "updated_at" as const, direction: "desc" as const }] };

  /** Every chat of the host, page after page, so older chats get their pills too. */
  async function allAgents(first: PaseoAgentListResult) {
    const agents = first.entries.map(({ agent }) => agent);
    let page = first;
    const seen = new Set<string>();
    for (let count = 1; page.pageInfo.hasMore && count < PILL_MAX_PAGES; count++) {
      const cursor = page.pageInfo.nextCursor;
      if (!cursor || seen.has(cursor)) break;
      seen.add(cursor);
      page = await client.paseo.agents.list({ ...directory, page: { limit: PILL_PAGE_SIZE, cursor }, signal: lifetime.signal });
      agents.push(...page.entries.map(({ agent }) => agent));
    }
    return agents;
  }

  let generation = 0;
  client.paseo.agents
    .list({ ...directory, page: { limit: PILL_PAGE_SIZE }, subscribe: {}, signal: lifetime.signal })
    .then(({ subscription }) => {
      release = () => subscription.release();
      if (lifetime.signal.aborted) return release();
      subscription.subscribe({
        snapshot: (first) => {
          const current = ++generation;
          void allAgents(first)
            .then((agents) => {
              if (lifetime.signal.aborted || current !== generation) return;
              const present = new Set(agents.map((agent) => agent.id));
              for (const id of [...registered.keys()]) if (!present.has(id)) unregister(id);
              for (const agent of agents) register(agent);
            })
            .catch((error) => {
              if (!lifetime.signal.aborted) console.error("Recent Chats: listing chats for pills failed", error);
            });
        },
        update: (message) => {
          if (message.type !== "agent_update") return;
          const update = message.payload;
          if (update.kind === "upsert" && !update.agent.archivedAt) register(update.agent);
          else unregister(update.kind === "remove" ? update.agentId : update.agent.id);
        },
      });
    })
    .catch((error) => {
      if (!lifetime.signal.aborted) console.error("Recent Chats: pill observation failed", error);
    });

  return () => {
    lifetime.abort();
    pillHostId = null;
    unsubscribe();
    stopCatchUps();
    stopShortcuts();
    stopBackForward();
    for (const stop of stopAltDigits) stop();
    stopNumbersShown();
    clearInterval(draftTimer);
    clearInterval(browseTimer);
    clearInterval(typingTimer);
    stopSent();
    setNumbersShown(false);
    for (const id of [...registered.keys()]) unregister(id);
    void release?.().catch(() => {});
  };
}
