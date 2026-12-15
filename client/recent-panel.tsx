// The body both sidebar surfaces share: the first row (view switch, Hosts, search), the host filter, the
// search box and the Projects or Triage list in a scroll area. The 0.15 sidebar item gives it a set height
// under its own row; the 0.16 sidebar view lets it fill the sidebar.
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, Text, View, type ScrollView as NativeScrollView } from "react-native";
import { jumpInHistory, moveInHistory, recordChatsUsed, useChatHistory } from "./chat-history";
import { useOpenChat } from "./open-chat";
import { useSearchRequest } from "./reveal";
import { useDraftCount } from "./drafts";
import { useFontScale } from "./font-scale";
import { scoreRow } from "./fuzzy";
import { openPluginSettings } from "./runtime";
import { SearchBox } from "./search-box";
import type { TriageRow } from "./triage";
import { CardLayer, HostFilter, ledColor, TriageList, type TriageListProps } from "./triage-list";
import { isEntryGone, openChat, openChatByKey, useRecents, type OpenTarget } from "./use-recents";
import { TABS, updateViewMode, useViewMode, type Tab } from "./view-mode";
import { pinnedFilter, tabCounts, tabOf, tabRows } from "./tabs";
import { addGroup, chosenGroup, groupFilter, removeGroup, renameGroup } from "./chat-groups";
import { GroupBar } from "./group-bar";
import { useRevealRequest } from "./reveal";
import { attachWheelScroll, excludeFromWindowDrag, isAwayFromChats, openPaseoProjectPicker } from "./web";
import { useTouchInput } from "./input";
import { TerminalSearchList } from "./terminal-rows";
import { TerminalFeed } from "./terminals";

const TAB_LABELS: Record<Tab, string> = { all: "All", recent: "Recent", unread: "Needs you", running: "Running", inactive: "Inactive" };

/** The view switch (chats or projects), hosts, search, new project and settings, then `extra`. */
function ViewModeBar({
  theme,
  compact,
  showHosts,
  hostsOpen,
  onHosts,
  searchOpen,
  onSearch,
  groupsOpen,
  groupChosen,
  onGroups,
  onAddProject,
  extra,
}: {
  theme: PluginTheme;
  /** Touch-sized targets. */
  compact: boolean;
  /** Two or more hosts are connected. */
  showHosts: boolean;
  hostsOpen: boolean;
  onHosts(): void;
  searchOpen: boolean;
  onSearch(): void;
  groupsOpen: boolean;
  /** A group (not All chats) is chosen: the group button is lit. */
  groupChosen: boolean;
  onGroups(): void;
  /** Opens Paseo's Open project picker. */
  onAddProject?: () => void;
  /** Placed at the end of the row (the sidebar view's back, forward, counts and cog). */
  extra?: React.ReactNode;
}) {
  const mode = useViewMode();
  const size = compact ? 36 : 26;
  const toggle = (on: boolean) => ({
    minHeight: size,
    minWidth: size,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    flexDirection: "row" as const,
    gap: 4,
    paddingHorizontal: 6,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: on ? theme.colors.border : "transparent",
    backgroundColor: on ? theme.colors.surface2 : "transparent",
  });
  const tone = (on: boolean) => (on ? theme.colors.foreground : theme.colors.foregroundMuted);
  const projects = mode.view === "projects";
  const pinnedOnly = mode.pinnedOnly;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 4 }}>
      <Pressable
        accessibilityRole="switch"
        accessibilityLabel="Group the chats by project"
        accessibilityState={{ checked: projects }}
        onPress={() => updateViewMode({ view: projects ? "triage" : "projects" })}
        style={toggle(projects)}
      >
        <Icon name="FolderTree" size={14} color={projects ? theme.colors.accent : tone(false)} />
      </Pressable>
      <Pressable
        accessibilityRole="switch"
        accessibilityLabel="List only the pinned chats"
        accessibilityState={{ checked: pinnedOnly }}
        onPress={() => updateViewMode({ pinnedOnly: !pinnedOnly })}
        style={toggle(pinnedOnly)}
      >
        <Icon name="Pin" size={13} color={pinnedOnly ? theme.colors.accent : tone(false)} />
      </Pressable>
      {showHosts ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Hosts: which hosts are listed, and grouping by host"
          accessibilityState={{ expanded: hostsOpen }}
          onPress={onHosts}
          style={toggle(hostsOpen)}
        >
          <Icon name="Server" size={13} color={tone(hostsOpen)} />
          <Icon name={hostsOpen ? "ChevronUp" : "ChevronDown"} size={11} color={tone(hostsOpen)} />
        </Pressable>
      ) : null}
      <View style={{ flex: 1 }} />
      {onAddProject ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Open or create a project" onPress={onAddProject} style={toggle(false)}>
          <Icon name="FolderPlus" size={13} color={tone(false)} />
        </Pressable>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={groupsOpen ? "Close the group choice" : "Groups: list one group of chats"}
        accessibilityState={{ expanded: groupsOpen }}
        onPress={onGroups}
        style={toggle(groupsOpen)}
      >
        <Icon name="Tags" size={13} color={groupChosen ? theme.colors.accent : tone(groupsOpen)} />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={searchOpen ? "Close search" : "Search"}
        accessibilityState={{ expanded: searchOpen }}
        onPress={onSearch}
        style={toggle(searchOpen)}
      >
        <Icon name="Search" size={13} color={tone(searchOpen)} />
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Recent Chats settings" onPress={openPluginSettings} style={toggle(false)}>
        <Icon name="Settings" size={13} color={tone(false)} />
      </Pressable>
      {extra}
    </View>
  );
}

/** One section at a time, or All; each with its count. The tab shown is kept on the device. Also the settings preview. */
export function ListTabs({
  theme,
  compact,
  rows,
  history,
  tab,
}: {
  theme: PluginTheme;
  compact: boolean;
  rows: readonly TriageRow[];
  /** The back and forward history's chat keys, for the Recent count. */
  history: readonly string[];
  tab: Tab;
}) {
  const fs = useFontScale(theme);
  const counts = useMemo(() => tabCounts(rows, history), [rows, history]);
  const c = theme.colors;
  return (
    <View
      accessibilityRole="tablist"
      style={{ flexDirection: "row", marginHorizontal: 8, marginBottom: 6, padding: 3, borderRadius: 9, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface1 }}
    >
      {TABS.map((id) => {
        const on = id === tab;
        return (
          <Pressable
            key={id}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={`${TAB_LABELS[id]}, ${counts[id]}`}
            onPress={() => updateViewMode({ tab: id })}
            style={{ flex: 1, alignItems: "center", paddingVertical: compact ? 7 : 4, borderRadius: 6, backgroundColor: on ? c.surface2 : "transparent" }}
          >
            <Text numberOfLines={1} style={{ fontSize: fs(11.5), fontWeight: on ? "600" : "400", color: on ? c.foreground : c.foregroundMuted }}>
              {TAB_LABELS[id]}
              <Text style={{ color: c.foregroundMuted, fontWeight: "400" }}>{` ${counts[id]}`}</Text>
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

// The search box and the group choice stay open (or closed) until their button is pressed again, also across remounts.
let searchOpen = false;
let groupsOpen = false;

/** Back and forward through the chats you had open. `onNavigate` runs before a chat opens (a popup closes). */
export function HistoryButtons({
  theme,
  target,
  onNavigate,
}: {
  theme: PluginTheme;
  target: OpenTarget;
  onNavigate?: () => void;
}) {
  const { store, result } = useRecents();
  const history = useChatHistory();
  // Re-checked whenever the open chat changes: on a plugin panel, back returns to the chat left last.
  const away = useOpenChat() === null && isAwayFromChats();
  const size = useTouchInput() ? 36 : 24;
  const go = (by: -1 | 1) => {
    const key = moveInHistory(by, isEntryGone(store), isAwayFromChats());
    if (!key) return;
    onNavigate?.();
    openChatByKey(store, result.all, key, target);
  };
  const button = (by: -1 | 1, enabled: boolean) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={by < 0 ? "Back to the previous chat" : "Forward to the next chat"}
      accessibilityState={{ disabled: !enabled }}
      disabled={!enabled}
      onPress={() => go(by)}
      hitSlop={4}
      style={{ width: size, height: size, alignItems: "center", justifyContent: "center", borderRadius: 6, opacity: enabled ? 1 : 0.35 }}
    >
      <Icon name={by < 0 ? "ArrowLeft" : "ArrowRight"} size={14} color={theme.colors.foregroundMuted} />
    </Pressable>
  );
  return (
    <>
      {button(-1, history.index > 0 || (away && history.index >= 0))}
      {button(1, history.index < history.entries.length - 1)}
    </>
  );
}

/** Back and forward through visited chats, the unread and running counts, and the settings cog. */
export function HeaderControls({
  theme,
  target,
  children,
}: {
  theme: PluginTheme;
  target: OpenTarget;
  /** Placed between the counts and the cog (the sidebar item's open/closed caret). */
  children?: React.ReactNode;
}) {
  const { result } = useRecents();
  const { running } = result.counts;
  const drafts = useDraftCount();
  const fs = useFontScale(theme);
  // Needs you split by why: asks you, failed, finished unseen; each with its own mark, readable without colour.
  const waiting = { permission: 0, error: 0, finished: 0 };
  for (const row of result.all) if (row.bucket === "unread" && row.led in waiting) waiting[row.led as keyof typeof waiting] += 1;
  const count = (led: keyof typeof waiting, icon: "CircleHelp" | "TriangleAlert" | null, what: string) =>
    waiting[led] > 0 ? (
      <View key={led} accessible accessibilityLabel={`${waiting[led]} ${what}`} style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
        {icon ? (
          <Icon name={icon} size={fs(12)} color={ledColor(theme, led)} />
        ) : (
          <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: ledColor(theme, led) }} />
        )}
        <Text style={{ color: ledColor(theme, led), fontWeight: "600", fontSize: fs(12) }}>{waiting[led]}</Text>
      </View>
    ) : null;
  return (
    <View style={{ flexDirection: "row", gap: 7, alignItems: "center" }}>
      {count("permission", "CircleHelp", "ask you")}
      {count("error", "TriangleAlert", "failed")}
      {count("finished", null, "unread")}
      {running > 0 ? <Text style={{ color: ledColor(theme, "running"), fontWeight: "600", fontSize: fs(12) }}>{running}</Text> : null}
      {drafts > 0 ? (
        <Text accessibilityLabel={`${drafts} unsent draft${drafts === 1 ? "" : "s"}`} style={{ color: theme.colors.statusWarning, fontWeight: "600", fontSize: fs(12) }}>
          {drafts}
        </Text>
      ) : null}
      {children}
      <HistoryButtons theme={theme} target={target} />
    </View>
  );
}

export function RecentPanel({
  theme,
  compact,
  target,
  listHeight,
  onShowAll,
  headerExtra,
}: {
  theme: PluginTheme;
  /** Paseo's narrow (phone) layout: the default view and the phone row form follow it. Sizes follow the input. */
  compact: boolean;
  /** How a chat is opened from this surface. */
  target: OpenTarget;
  /** A set height for the scroll area; without one it fills the space it is given. */
  listHeight?: number;
  /** Opens the full list; without it Triage lists every chat itself. */
  onShowAll?: (query: string) => void;
  /** Controls at the end of the first row (the sidebar view puts back, forward, counts and cog there). */
  headerExtra?: React.ReactNode;
}) {
  const { store, snapshot, result } = useRecents();
  const touch = useTouchInput();
  const fs = useFontScale(theme);
  const hiddenHosts = snapshot.hosts.filter((host) => host.hidden);
  const [query, setQuery] = useState("");
  const [showSearch, setShowSearch] = useState(searchOpen);
  // Alt+S (see shortcuts.ts) opens the search and puts the cursor in it.
  const searchRequest = useSearchRequest();
  const [searchFocus, setSearchFocus] = useState(0);
  // Only requests made while this list is mounted: an earlier one must not open the search on the next mount.
  const handledSearch = useRef(searchRequest);
  useEffect(() => {
    if (searchRequest === handledSearch.current) return;
    handledSearch.current = searchRequest;
    searchOpen = true;
    setShowSearch(true);
    setSearchFocus((count) => count + 1);
  }, [searchRequest]);
  const [hostsOpen, setHostsOpen] = useState(false);
  const viewMode = useViewMode();
  const projects = viewMode.view === "projects";
  const tab = viewMode.tab;
  const history = useChatHistory().entries;
  const [showGroups, setShowGroups] = useState(groupsOpen);
  const groups = snapshot.prefs.chatGroups;
  const group = chosenGroup(groups, viewMode.group);
  const groupCounts = useMemo(
    () => Object.fromEntries(groups.map((candidate) => [candidate.id, groupFilter(result.all, candidate).length])),
    [groups, result],
  );
  // Every view starts from these: the chosen group and the Pinned only switch apply to all of them (not to search).
  const base = useMemo(() => pinnedFilter(groupFilter(result.all, group), viewMode.pinnedOnly), [result, group, viewMode.pinnedOnly]);
  // Alt+J on a chat that another tab lists: that tab opens.
  const reveal = useRevealRequest();
  useEffect(() => {
    if (!reveal || projects || tab === "all") return;
    const row = result.all.find((candidate) => candidate.key === reveal.key);
    if (row && !tabRows([row], tab, history).length) updateViewMode({ tab: tabOf(row) });
  }, [reveal?.id]);
  // Search filters what either view shows, drawn the same way.
  const searchText = showSearch ? query : "";
  const searching = searchText.trim().length > 0;
  const scroll = useRef<NativeScrollView>(null);
  const area = useRef<View>(null);
  // Out of the desktop window's drag area (which would swallow drags and the wheel), and the wheel
  // scrolls the list anywhere over it, even before the panel has been clicked once.
  useEffect(() => {
    excludeFromWindowDrag(area.current);
    return attachWheelScroll(scroll.current, area.current);
  }, []);
  // Every matching chat while searching; otherwise every chat of the tab, with no section caps or inactive window.
  const rows = useMemo(() => {
    if (searching) return result.all.filter((row) => scoreRow(searchText, row) !== null);
    return tabRows(base, projects ? "all" : tab, history);
  }, [searching, searchText, result, base, projects, tab, history]);
  const open = (row: TriageRow) => {
    // From Recent the list keeps its order: the chat moves up once you act in it, as after back and forward.
    if (!projects && !searching && tab === "recent") jumpInHistory(row.key);
    setQuery("");
    setChosen(null);
    openChat(store, row, target);
  };
  // ↑ ↓ in the search field choose a result, Enter opens it (the first one when none is chosen yet).
  const [visible, setVisible] = useState<readonly string[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);
  const selected = searching && chosen !== null && visible.includes(chosen) ? chosen : null;
  const listKey = (key: "up" | "down" | "enter"): boolean => {
    if (!searching || visible.length === 0) return false;
    if (key === "enter") {
      const row = result.all.find((candidate) => candidate.key === (selected ?? visible[0]));
      if (!row) return false;
      open(row);
      return true;
    }
    const at = selected === null ? -1 : visible.indexOf(selected);
    const next = key === "down" ? Math.min(visible.length - 1, at + 1) : Math.max(0, at - 1);
    setChosen(visible[next] ?? null);
    return true;
  };
  const listProps: TriageListProps = {
    theme,
    compact: touch,
    narrow: compact,
    result,
    rows,
    snapshot,
    onToggleHost: store.toggleHost,
    onToggleGroupByHost: () => store.updatePrefs({ groupByHost: !snapshot.prefs.groupByHost }),
    onToggleSort: store.toggleSort,
    onOpen: open,
    onMarkRead: store.markRead,
    onMarkUnread: store.markUnread,
    onSetPinned: store.setPinned,
    onRename: store.renameChat,
    hideHostFilter: true,
    selectedKey: selected,
    onVisibleRows: setVisible,
    byProject: projects,
    flat: !projects && !searching && tab === "recent",
    onShowAll: onShowAll ? () => onShowAll(searching ? searchText : "") : undefined,
  };
  const toggleSearch = () => {
    searchOpen = !showSearch;
    setShowSearch(searchOpen);
    if (!searchOpen) setQuery("");
  };

  return (
    <CardLayer style={listHeight === undefined ? { flex: 1, minHeight: 0 } : undefined}>
    <View ref={area} style={listHeight === undefined ? { flex: 1, minHeight: 0 } : null}>
      <ViewModeBar
        theme={theme}
        compact={touch}
        showHosts={snapshot.hosts.length >= 2}
        hostsOpen={hostsOpen}
        onHosts={() => setHostsOpen(!hostsOpen)}
        searchOpen={showSearch}
        onSearch={toggleSearch}
        groupsOpen={showGroups}
        groupChosen={group !== null}
        onGroups={() => {
          groupsOpen = !showGroups;
          setShowGroups(groupsOpen);
        }}
        // Paseo's own Open project picker (Ctrl+O): it browses folders on the host and can create one. Only where
        // the shortcut can be sent (desktop and web); phones have Paseo's own button in the drawer.
        onAddProject={Platform.OS === "web" ? () => void openPaseoProjectPicker() : undefined}
        extra={headerExtra}
      />
      {/* Hosts switched off in the filter: said here, so a missing host's chats do not look lost. */}
      {hiddenHosts.length > 0 && !hostsOpen ? (
        <Text style={{ fontSize: fs(11.5), color: theme.colors.foregroundMuted, paddingHorizontal: 12, paddingBottom: 4 }}>
          {`${hiddenHosts.map((host) => host.label).join(", ")} switched off \u00B7 `}
          <Text accessibilityRole="button" onPress={store.showAllHosts} style={{ color: theme.colors.accent }}>
            show all hosts
          </Text>
        </Text>
      ) : null}
      {hostsOpen && snapshot.hosts.length >= 2 ? (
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
      {showGroups ? (
        <GroupBar
          theme={theme}
          compact={touch}
          groups={groups}
          counts={groupCounts}
          total={result.all.length}
          chosen={group}
          onChoose={(id) => updateViewMode({ group: id })}
          onCreate={(name) => {
            const next = addGroup(store.getSnapshot().prefs.chatGroups, name, Date.now());
            store.updatePrefs({ chatGroups: next });
            updateViewMode({ group: next[next.length - 1]!.id });
          }}
          onRename={(id, name) => store.updatePrefs({ chatGroups: renameGroup(store.getSnapshot().prefs.chatGroups, id, name) })}
          onDelete={(id) => {
            store.updatePrefs({ chatGroups: removeGroup(store.getSnapshot().prefs.chatGroups, id) });
            updateViewMode({ group: null });
          }}
          members={groupFilter(result.all, group).map((row) => ({ key: row.key, title: row.title ?? row.agentId.slice(0, 8) }))}
          onSend={store.sendToChat}
          onSent={recordChatsUsed}
        />
      ) : group ? (
        // A group chosen while the choice is closed: said here, so the other chats do not look lost.
        <Text style={{ fontSize: fs(11.5), color: theme.colors.foregroundMuted, paddingHorizontal: 12, paddingBottom: 4 }}>
          {`Group: ${group.name} \u00B7 `}
          <Text accessibilityRole="button" onPress={() => updateViewMode({ group: null })} style={{ color: theme.colors.accent }}>
            all chats
          </Text>
        </Text>
      ) : null}
      {showSearch ? (
        <View style={{ paddingHorizontal: 8, paddingBottom: 4 }}>
          <SearchBox
            theme={theme}
            compact={touch}
            value={query}
            onChange={setQuery}
            placeholder="Search chats, workspaces, terminals"
            autoFocus
            focusRequest={searchFocus}
            onListKey={listKey}
            onEscape={() => {
              searchOpen = false;
              setShowSearch(false);
              setQuery("");
            }}
          />
        </View>
      ) : null}
      {projects || searching ? null : <ListTabs theme={theme} compact={touch} rows={base} history={history} tab={tab} />}
      <ScrollView
        ref={scroll}
        nestedScrollEnabled
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        style={listHeight === undefined ? { flex: 1 } : { height: listHeight }}
      >
          <>
            <TriageList {...listProps} footer="none" />
            {searching ? (
              <TerminalSearchList
                theme={theme}
                compact={touch}
                query={searchText}
                hiddenHosts={hiddenHosts.map((host) => host.id)}
                workspaces={snapshot.workspaces}
                onOpen={() => setQuery("")}
              />
            ) : null}
          </>
      </ScrollView>
      <TerminalFeed />
      {/* Outside the scroll area, so the chips, Mark all read and All chats stay at the bottom of the list. */}
      {projects || searching ? null : <TriageList {...listProps} footer="only" />}
    </View>
    </CardLayer>
  );
}
