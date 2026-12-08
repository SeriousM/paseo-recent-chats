// The Projects view of the sidebar list: a Needs you strip, a Pinned section, then a
// host -> project -> workspace -> chat tree. The data comes from the store; pins of projects and
// workspaces are synced settings (prefs.treePins), chat pins the ones every list shares. The view
// choice, "active only" and folds are kept on this device (view-mode.ts).
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Animated, Easing, PanResponder, Platform, Pressable, Text, View, type ViewStyle } from "react-native";
import type { RowToken, RowTokenId } from "../shared/layout";
import type { Prefs } from "../shared/settings";
import { PREVIEW_HOST_COLORS, PREVIEW_TREE_ROWS, PREVIEW_WORKSPACES } from "./preview-data";
import { useOpenChat } from "./open-chat";
import { useNumberedChats } from "./numbered";
import { setTreeStyle, TreeIcon, TreeStyleEditor, treeColor, useTreeStyle, type TreeStyle } from "./tree-style";
import {
  buildTree,
  emptyItems,
  foldAll,
  type FoldAll,
  moveInOrder,
  needsYou,
  pinnedTree,
  projectComparator,
  type TreeHost,
  type TreeProject,
  type TreeWorkspace,
} from "./project-tree";
import { listDropIndex } from "./drag-target";
import { measureIn, type Box } from "./measure";
import { columnChars, visibleLines } from "./row-layout";
import type { StoreSnapshot, WorkspaceInfo } from "./store";
import { LED_RANK, type Led, type TriageRow } from "./triage";
import { hostColors, shortCount } from "./format";
import { CardLayer, HostHeading, isDark, ledColor, TipButton, TriageRowView, useMenuOpener, type RowViewProps } from "./triage-list";
import { scoreRow } from "./fuzzy";
import { filterTree } from "./tree-search";
import { useRevealRequest } from "./reveal";
import { TerminalRow } from "./terminal-rows";
import { useTerminalList } from "./terminals";
import { getStore, openPluginSettings } from "./runtime";
import { currentViewMode, flip, resolvedView, toggleNode, updateViewMode, useViewMode } from "./view-mode";
import { attachVerticalDrag } from "./web";
import { copyText, MenuButton, useContextMenu, type MenuGroups } from "./row-menu";
import { usePaseoNavigation } from "./navigation";
import { RenameField } from "./rename-field";
import { useFontScale } from "./font-scale";

/**
 * A tree row's ⋮ menu: the button (while the pointer is on the row; always on touch screens), right-click
 * on the row and long press. `build` makes the items when the menu opens, so they show the current state.
 * Without a CardLayer around (settings preview) there is no menu.
 */
function useRowMenu(theme: PluginTheme, compact: boolean, title: string, build: () => MenuGroups) {
  const open = useMenuOpener();
  const row = useRef<View>(null);
  const button = useRef<View | null>(null);
  const latest = useRef(build);
  latest.current = build;
  const show = (anchor: View | null) => {
    const at = anchor ?? row.current;
    if (open && at) open(at, { theme, compact, title, groups: latest.current() });
  };
  const showRef = useRef(show);
  showRef.current = show;
  useContextMenu(row, () => showRef.current(null));
  return {
    row,
    longPress: open ? () => show(null) : undefined,
    button: open ? (
      <MenuButton
        theme={theme}
        compact={compact}
        label={title}
        nodeRef={(node) => {
          button.current = node;
        }}
        onOpen={() => show(button.current)}
      />
    ) : null,
  };
}

/** Pins or unpins a project (`project:` key) or workspace (`workspace:` key) on every device. */
function togglePin(key: string): void {
  const store = getStore();
  store.updatePrefs({ treePins: flip(store.getSnapshot().prefs.treePins, key) });
}

/** The tree shows host, project, workspace and branch itself, so its rows leave them out. */
const TREE_HIDDEN: readonly RowTokenId[] = ["host", "project", "workspace", "branch"];

/** The row layout of chats in the tree: without what the tree shows itself; age and agent as the Projects settings say. */
function treeLayoutOf(layout: readonly RowToken[], show: Prefs["projectsShow"]): RowToken[] {
  return layout.map((token) =>
    TREE_HIDDEN.includes(token.id)
      ? { ...token, enabled: false }
      : token.id === "age"
        ? { ...token, enabled: show.age }
        : token.id === "agent"
          ? { ...token, enabled: show.agent }
          : token,
  );
}

/** Branches the "main and master" switch hides. */
const MAIN_BRANCHES: Record<string, true> = { main: true, master: true };

/** Row props that are the same for every chat row. */
export type RowShared = Omit<RowViewProps, "row" | "showHost" | "hostColor" | "lines" | "columns" | "current">;

const KIND_LABEL: Partial<Record<WorkspaceInfo["kind"], string>> = {
  worktree: "worktree",
  checkout: "checkout",
  local_checkout: "checkout",
};

/**
 * The first row of the sidebar list: Projects / Triage, the Hosts dropdown (which hosts are listed and
 * whether rows group by host), and the search button.
 */
export function ViewModeBar({
  theme,
  compact,
  narrow,
  showHosts,
  hostsOpen,
  onHosts,
  searchOpen,
  onSearch,
  onAddProject,
  extra,
}: {
  theme: PluginTheme;
  /** Touch-sized targets. */
  compact: boolean;
  /** Paseo's narrow (phone) layout: one toggle button instead of the two-part switch. */
  narrow: boolean;
  /** Two or more hosts are connected. */
  showHosts: boolean;
  hostsOpen: boolean;
  onHosts(): void;
  searchOpen: boolean;
  onSearch(): void;
  /** Placed at the end of the row, after the search button (the sidebar view's back, forward, counts and cog). */
  extra?: ReactNode;
  /** Projects view: opens Paseo's Open project picker. */
  onAddProject?: () => void;
}) {
  const mode = useViewMode();
  const fs = useFontScale();
  const view = resolvedView(mode, narrow);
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
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 4 }}>
      {narrow ? (
        // Phones: one button that switches between the two views, to keep the row short.
        <Pressable
          accessibilityRole="switch"
          accessibilityLabel={view === "projects" ? "Projects view: switch to Triage" : "Triage view: switch to Projects"}
          accessibilityState={{ checked: view === "projects" }}
          onPress={() => updateViewMode({ view: view === "projects" ? "triage" : "projects" })}
          style={toggle(true)}
        >
          <Icon name={view === "projects" ? "FolderTree" : "Inbox"} size={15} color={tone(true)} />
        </Pressable>
      ) : (
        <View
          style={{
            flexDirection: "row",
            padding: 2,
            borderRadius: 8,
            borderWidth: 1,
            borderColor: theme.colors.border,
            backgroundColor: theme.colors.surface1,
          }}
        >
          {(["projects", "triage"] as const).map((option) => (
            <Pressable
              key={option}
              accessibilityRole="tab"
              accessibilityState={{ selected: view === option }}
              onPress={() => updateViewMode({ view: option })}
              style={{
                paddingHorizontal: 10,
                paddingVertical: 3,
                borderRadius: 6,
                backgroundColor: view === option ? theme.colors.surface2 : "transparent",
              }}
            >
              <Text style={{ fontSize: fs(12), color: tone(view === option) }}>{option === "projects" ? "Projects" : "Triage"}</Text>
            </Pressable>
          ))}
        </View>
      )}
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

export function ProjectsView({
  snapshot,
  rows,
  rowShared,
  query,
  selectedKey = null,
  onVisibleRows,
}: {
  snapshot: StoreSnapshot;
  rows: readonly TriageRow[];
  rowShared: RowShared;
  /** Search text: the view is filtered to what matches, drawn the same way. */
  query: string;
  /** The chat chosen with ↑ ↓ from the search field: outlined and scrolled into view. */
  selectedKey?: string | null;
  /** The chats shown while searching, top to bottom (the strip, then the tree), for ↑ ↓. */
  onVisibleRows?: (keys: readonly string[]) => void;
}) {
  const { theme, compact } = rowShared;
  const { prefs } = snapshot;
  const mode = useViewMode();
  const fs = useFontScale();
  const openKey = useOpenChat();
  const [stripAll, setStripAll] = useState(false);
  const searching = query.trim().length > 0;
  // While searching every match shows: folds are ignored.
  const toggled = useMemo(() => (searching ? new Set<string>() : new Set(mode.toggled)), [searching, mode.toggled]);
  const treePins = prefs.treePins;
  const pins = useMemo(() => new Set(treePins), [treePins]);
  const pinnedWorkspaces = useMemo(
    () => new Set(treePins.filter((pin) => pin.startsWith("workspace:")).map((pin) => pin.slice("workspace:".length))),
    [treePins],
  );
  const pinnedProjects = useMemo(
    () => new Set(treePins.filter((pin) => pin.startsWith("project:")).map((pin) => pin.slice("project:".length))),
    [treePins],
  );
  const workspaceInfo = useMemo(
    () => new Map(snapshot.workspaces.map((info) => [`${info.hostId}:${info.id}`, info])),
    [snapshot.workspaces],
  );

  const listed = useMemo(
    () => snapshot.hosts.filter((host) => !host.hidden).map((host) => ({ id: host.id, label: host.label })),
    [snapshot.hosts],
  );
  // Cleanup: only chats with nothing newer than the stale age, not pinned, not waiting or running.
  const staleOnly = mode.staleOnly === true;
  const staleRows = useMemo(() => {
    if (!staleOnly) return rows;
    const cutoff = Date.now() - prefs.staleDays * 86_400_000;
    return rows.filter((row) => row.bucket === "inactive" && !row.pinned && row.sortAt < cutoff);
  }, [rows, staleOnly, prefs.staleDays]);
  // Cleanup: only workspaces without chats and projects without workspaces (exclusive with Stale).
  const emptyOnly = !staleOnly && mode.emptyOnly === true;
  const cleanup = staleOnly || emptyOnly;
  // Terminals of the hosts listed: under their workspace, all the time (not in the Stale and Empty cleanups).
  const allTerminals = useTerminalList();
  const terminals = useMemo(() => {
    const shownHosts = new Set(listed.map((host) => host.id));
    return allTerminals.filter((terminal) => shownHosts.has(terminal.hostId));
  }, [allTerminals, listed]);
  const empty = useMemo(
    () => (emptyOnly ? emptyItems(rows, { workspaces: snapshot.workspaces, projects: snapshot.projects }, terminals) : undefined),
    [emptyOnly, rows, snapshot.workspaces, snapshot.projects, terminals],
  );
  const tree = useMemo(
    () =>
      buildTree(emptyOnly ? [] : staleRows, listed, {
        now: Date.now(),
        inactiveWindowDays: prefs.inactiveWindowDays,
        activeOnly: cleanup ? false : mode.activeOnly,
        chatsPerWorkspace: staleOnly ? Number.MAX_SAFE_INTEGER : prefs.chatsPerWorkspace,
        pinnedWorkspaces,
        pinnedProjects,
        projectOrder: prefs.projectOrder,
        workspaceOrder: prefs.workspaceOrder,
        empty,
        terminals: cleanup ? [] : terminals,
        workspaces: snapshot.workspaces,
      }),
    [staleRows, listed, prefs.inactiveWindowDays, staleOnly, emptyOnly, cleanup, mode.activeOnly, prefs.chatsPerWorkspace, pinnedWorkspaces, pinnedProjects, prefs.projectOrder, prefs.workspaceOrder, empty, terminals, snapshot.workspaces],
  );
  const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
  // Everything, unfiltered: the base of the Pinned section and of search.
  const full = useMemo(
    () =>
      buildTree(rows, listed, {
        now: Date.now(),
        inactiveWindowDays: prefs.inactiveWindowDays,
        activeOnly: false,
        chatsPerWorkspace: Number.MAX_SAFE_INTEGER,
        pinnedWorkspaces,
        pinnedProjects,
        projectOrder: prefs.projectOrder,
        workspaceOrder: prefs.workspaceOrder,
        terminals,
        workspaces: snapshot.workspaces,
      }),
    [rows, listed, prefs.inactiveWindowDays, pinnedWorkspaces, pinnedProjects, prefs.projectOrder, prefs.workspaceOrder, terminals, snapshot.workspaces],
  );
  const pinned = useMemo(() => filterTree(pinnedTree(full, pinnedProjects), query), [full, pinnedProjects, query]);
  // Searching looks through everything, also what "active only" and "+N older" hide, and finds workspaces
  // without chats and projects without workspaces by name, so their menus (new agent, new workspace) are there.
  const searchBase = useMemo(
    () =>
      searching && !cleanup
        ? buildTree(rows, listed, {
            now: Date.now(),
            inactiveWindowDays: prefs.inactiveWindowDays,
            activeOnly: false,
            chatsPerWorkspace: Number.MAX_SAFE_INTEGER,
            pinnedWorkspaces,
            pinnedProjects,
            projectOrder: prefs.projectOrder,
            workspaceOrder: prefs.workspaceOrder,
            empty: emptyItems(rows, { workspaces: snapshot.workspaces, projects: snapshot.projects }, terminals),
            terminals,
            workspaces: snapshot.workspaces,
          })
        : null,
    [searching, cleanup, rows, listed, prefs.inactiveWindowDays, pinnedWorkspaces, pinnedProjects, prefs.projectOrder, prefs.workspaceOrder, snapshot.workspaces, snapshot.projects, terminals],
  );
  // Alt+J: unfold the host, project and workspace that hold the chat on screen (and its "+N older").
  const reveal = useRevealRequest();
  useEffect(() => {
    if (!reveal) return;
    // In the toggled set, folds ("tree", host:, project:, workspace:) mean closed; quiet: and older: mean open.
    const next = new Set(currentViewMode().toggled);
    const before = next.size + [...next].join("|");
    next.delete("tree");
    for (const host of tree) {
      for (const project of [...host.projects, ...host.quiet]) {
        for (const workspace of project.workspaces) {
          const older = workspace.older.some((row) => row.key === reveal.key);
          if (!older && !workspace.chats.some((row) => row.key === reveal.key)) continue;
          if (host.quiet.includes(project)) next.add(`quiet:${host.hostId}`).add("quiet:all");
          next.delete(`host:${host.hostId}`);
          next.delete(`project:${project.key}`);
          next.delete(`workspace:${workspace.key}`);
          if (older) next.add(`older:${workspace.key}`);
        }
      }
    }
    if (next.size + [...next].join("|") !== before) updateViewMode({ toggled: [...next] });
  }, [reveal?.id]);
  const shownTree = useMemo(
    () => (searching ? filterTree(cleanup ? tree : (searchBase ?? full), query) : tree),
    [searching, cleanup, searchBase, full, tree, query],
  );
  // Workspaces "Last N days" keeps out of the tree (also those folded away as quiet projects), said under the filters.
  const hiddenByWindow = useMemo(() => {
    if (cleanup || !mode.activeOnly) return 0;
    const count = (hosts: readonly TreeHost[], withQuiet: boolean) =>
      hosts.reduce((sum, host) => sum + [...host.projects, ...(withQuiet ? host.quiet : [])].reduce((n, project) => n + project.workspaces.length, 0), 0);
    return Math.max(0, count(full, true) - count(tree, false));
  }, [cleanup, mode.activeOnly, full, tree]);

  // Chats that wait for you or finished unseen, plus an opened one held in place (grey).
  const urgent = useMemo(
    () => (cleanup ? [] : rows.filter((row) => row.bucket === "unread" && (!searching || scoreRow(query, row) !== null))),
    [rows, cleanup, searching, query],
  );
  // The frame takes the light of its most urgent chat; grey when only a held (opened) chat is left.
  const stripLed = urgent.reduce<Led>((worst, row) => (LED_RANK[row.led] < LED_RANK[worst] ? row.led : worst), "idle");
  const stripShown = stripAll ? urgent : urgent.slice(0, prefs.maxUnread);
  const stripLines = useMemo(() => visibleLines(prefs.layout), [prefs.layout]);
  const stripColumns = useMemo(() => columnChars(stripShown, prefs.layout), [stripShown, prefs.layout]);
  // The strip's chats are numbered for Alt+Shift+1 … 9 (see numbered.ts).
  useNumberedChats(searching ? [] : stripShown.slice(0, 9).map((row) => row.key));
  // While searching: the chats in the order they show, for ↑ ↓ from the search field.
  const searchKeys = useMemo(() => {
    if (!searching) return "";
    const keys = new Set(stripShown.map((row) => row.key));
    for (const host of shownTree) {
      for (const project of [...host.projects, ...host.quiet]) {
        for (const workspace of project.workspaces) for (const row of [...workspace.chats, ...workspace.older]) keys.add(row.key);
      }
    }
    return [...keys].join("\n");
  }, [searching, stripShown, shownTree]);
  useEffect(() => onVisibleRows?.(searchKeys ? searchKeys.split("\n") : []), [searchKeys, onVisibleRows]);
  const show = prefs.projectsShow;
  const treeLayout = useMemo(() => treeLayoutOf(prefs.layout, show), [prefs.layout, show]);
  const treeLines = useMemo(() => visibleLines(treeLayout), [treeLayout]);
  const treeColumns = useMemo(() => columnChars(rows, treeLayout), [rows, treeLayout]);

  /** A switch in the row above the tree: the "Last N days" and "Stale" filters. */
  const filterChip = (on: boolean, icon: string, label: string, hint: string, onPress: () => void) => (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={hint}
      accessibilityState={{ checked: on }}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        paddingHorizontal: 6,
        paddingVertical: compact ? 8 : 2,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: on ? theme.colors.border : "transparent",
        backgroundColor: on ? theme.colors.surface2 : "transparent",
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <Icon name={icon} size={12} color={on ? theme.colors.foreground : theme.colors.foregroundMuted} />
      <Text style={{ fontSize: fs(11), color: on ? theme.colors.foreground : theme.colors.foregroundMuted }}>{label}</Text>
    </Pressable>
  );
  const chatRow = (row: TriageRow, inStrip: boolean, number?: number) => (
    <TriageRowView
      key={row.key}
      {...rowShared}
      row={row}
      showHost={inStrip && snapshot.hostCount > 1}
      hostColor={snapshot.hostColors[row.hostId]}
      lines={inStrip ? stripLines : treeLines}
      columns={inStrip ? stripColumns : treeColumns}
      current={row.key === openKey}
      selected={row.key === selectedKey}
      number={number}
      inTree={!inStrip}
    />
  );
  const link = { fontSize: fs(12), color: theme.colors.accent, paddingHorizontal: 10, paddingVertical: compact ? 10 : 3 };
  const heading = {
    fontSize: fs(10.5),
    letterSpacing: 0.7,
    textTransform: "uppercase" as const,
    fontWeight: "600" as const,
    color: theme.colors.foregroundMuted,
  };

  const flat = !prefs.projectsGroupByHost;
  const renderWorkspace = (workspace: TreeWorkspace, prefix: string, inPinned: boolean, drag?: ItemDrag) => (
    <WorkspaceNode
      show={show}
      key={prefix + workspace.key}
      workspace={workspace}
      info={workspace.workspaceId ? workspaceInfo.get(workspace.key) : undefined}
      prefix={prefix}
      pinned={pins.has(`workspace:${workspace.key}`)}
      theme={theme}
      compact={compact}
      folded={toggled.has(`${prefix}workspace:${workspace.key}`)}
      showOlder={inPinned || toggled.has(`${prefix}older:${workspace.key}`)}
      drag={drag}
      renderChat={(row) => chatRow(row, false)}
    />
  );
  const renderProject = (project: TreeProject, prefix: string, inPinned: boolean, drag?: ItemDrag) => (
    <ProjectNode
      key={prefix + project.key}
      project={project}
      prefix={prefix}
      pinned={pins.has(`project:${project.key}`)}
      theme={theme}
      compact={compact}
      toggled={toggled}
      hostTag={flat && show.hostTag ? hostOfProject(project, snapshot) : undefined}
      drag={drag}
      projectId={project.projectId ?? project.workspaces.map((workspace) => workspaceInfo.get(workspace.key)?.projectId).find(Boolean)}
    >
      {/* Dragging works in the Pinned section too: one order for a project's workspaces, wherever they show. */}
      <SortableList
        items={project.workspaces}
        orderKey="workspaceOrder"
        theme={theme}
        render={(workspace, workspaceDrag) => renderWorkspace(workspace, prefix, inPinned, workspaceDrag)}
      />
    </ProjectNode>
  );
  /** prefix keeps the Pinned section's folds apart from the tree's. */
  const renderHosts = (hosts: readonly TreeHost[], prefix: string, inPinned: boolean) => {
    if (flat) {
      const merged = mergeHosts(hosts, prefs.projectOrder);
      return (
        <FlatProjects
          key={prefix + "flat"}
          merged={merged}
          prefix={prefix}
          theme={theme}
          compact={compact}
          toggled={toggled}
          sortable
          renderProject={(project, drag) => renderProject(project, prefix, inPinned, drag)}
        />
      );
    }
    const node = (host: TreeHost, drag?: ItemDrag) => (
      <HostNode
        key={prefix + host.hostId}
        host={host}
        prefix={prefix}
        theme={theme}
        compact={compact}
        colorName={snapshot.hostColors[host.hostId]}
        toggled={toggled}
        sortable
        drag={drag}
        renderProject={(project, projectDrag) => renderProject(project, prefix, inPinned, projectDrag)}
      />
    );
    // The hosts can be dragged into an order by their grip, here and in the Pinned section (one order for both,
    // which Triage's host groups follow too).
    if (hosts.length < 2) return hosts.map((host) => node(host));
    return <SortableList items={hosts.map((host) => ({ key: host.hostId, host }))} orderKey="hostOrder" theme={theme} render={(item, drag) => node(item.host, drag)} />;
  };

  const pinnedFolded = toggled.has("pinned");
  const treeFolded = toggled.has("tree");
  /** Collapse, Expand and Active for one section: "" the tree, "pinned/" the Pinned section. */
  const foldButtons = (hosts: readonly TreeHost[], prefix: string) =>
    FOLD_ACTIONS.map(([action, icon, label]) => (
      <TipButton
        key={action}
        theme={theme}
        compact={compact}
        icon={icon}
        label={label}
        onPress={() => updateViewMode({ toggled: foldAll(hosts, mode.toggled, action, prefix) })}
      />
    ));
  return (
    <CardLayer>
          {urgent.length > 0 ? (
            <View
              style={{
                marginHorizontal: 8,
                marginBottom: 6,
                paddingVertical: 4,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: stripLed === "idle" ? theme.colors.border : ledColor(theme, stripLed),
                backgroundColor: theme.colors.surface1,
              }}
            >
              <Text style={[heading, { paddingHorizontal: 10, paddingBottom: 2 }]}>
                {`Needs you \u00B7 ${urgent.filter(needsYou).length}`}
              </Text>
              {stripShown.map((row, index) => chatRow(row, true, !searching && index < 9 ? index + 1 : undefined))}
              {urgent.length > stripShown.length ? (
                <Pressable accessibilityRole="button" onPress={() => setStripAll(true)}>
                  <Text style={link}>{`+${urgent.length - stripShown.length} more`}</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
          {cleanup ? null : pinned.length > 0 ? (
            <View style={{ marginBottom: 6 }}>
              <View style={{ flexDirection: "row", alignItems: "center", paddingRight: 6 }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: !pinnedFolded }}
                  onPress={() => toggleNode("pinned")}
                  style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, paddingVertical: compact ? 8 : 4 }}
                >
                  <Icon name={pinnedFolded ? "ChevronRight" : "ChevronDown"} size={12} color={theme.colors.foregroundMuted} />
                  <Icon name="Pin" size={12} color={theme.colors.accent} />
                  <Text style={heading}>Pinned</Text>
                </Pressable>
                {pinnedFolded ? null : foldButtons(pinned, "pinned/")}
              </View>
              {pinnedFolded ? null : (
                <View style={{ marginLeft: 8, borderLeftWidth: 2, borderLeftColor: theme.colors.accent }}>
                  {renderHosts(pinned, "pinned/", true)}
                </View>
              )}
            </View>
          ) : searching || cleanup ? null : (
            <Text style={{ fontSize: fs(11.5), color: theme.colors.foregroundMuted, paddingHorizontal: 12, paddingBottom: 6 }}>
              Pin a project, workspace or chat to keep it here, with what is around it.
            </Text>
          )}
          {/* While searching the tree always shows: the results are in it. */}
          {searching ? null : (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 2, paddingHorizontal: 6, paddingTop: 2 }}>
              {/* Folds the whole tree below (and its notes) away, leaving Needs you and Pinned. Kept on this device. */}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={treeFolded ? "Show the projects" : "Hide the projects"}
                accessibilityState={{ expanded: !treeFolded }}
                onPress={() => toggleNode("tree")}
                hitSlop={4}
                style={({ pressed }) => ({ paddingHorizontal: 4, paddingVertical: compact ? 8 : 3, opacity: pressed ? 0.6 : 1 })}
              >
                <Icon name={treeFolded ? "ChevronRight" : "ChevronDown"} size={12} color={theme.colors.foregroundMuted} />
              </Pressable>
              {/* Hides workspaces with nothing newer than the inactive window (Settings, Sections, Inactive, Window). */}
              {cleanup
                ? null
                : filterChip(
                    mode.activeOnly,
                    "ListFilter",
                    `Last ${prefs.inactiveWindowDays}d`,
                    `Only workspaces active in the last ${prefs.inactiveWindowDays} days`,
                    () => updateViewMode({ activeOnly: !mode.activeOnly }),
                  )}
              {filterChip(
                emptyOnly,
                "FolderOpen",
                "Empty",
                "Cleanup: only workspaces without chats and projects without workspaces",
                () => updateViewMode({ emptyOnly: !emptyOnly, staleOnly: false }),
              )}
              {filterChip(
                staleOnly,
                "Archive",
                `Stale ${prefs.staleDays}d+`,
                `Cleanup: only chats with nothing newer than ${prefs.staleDays} days`,
                () => updateViewMode({ staleOnly: !staleOnly, emptyOnly: false }),
              )}
              <View style={{ flex: 1 }} />
              {treeFolded ? null : foldButtons(full, "")}
            </View>
          )}
          {hiddenByWindow > 0 && !searching && !treeFolded ? (
            <Text style={{ fontSize: fs(11.5), color: theme.colors.foregroundMuted, paddingHorizontal: 12, paddingVertical: 2 }}>
              {`Last ${prefs.inactiveWindowDays}d hides ${hiddenByWindow} workspace${hiddenByWindow === 1 ? "" : "s"} \u00B7 `}
              <Text accessibilityRole="button" onPress={() => updateViewMode({ activeOnly: false })} style={{ color: theme.colors.accent }}>
                show them
              </Text>
            </Text>
          ) : null}
          {staleOnly && !searching && !treeFolded ? (
            <Text style={{ fontSize: fs(11.5), color: theme.colors.foregroundMuted, paddingHorizontal: 12, paddingVertical: 4 }}>
              {staleRows.length === 0
                ? `No chat has been idle for more than ${prefs.staleDays} days.`
                : `${staleRows.length} chat${staleRows.length > 1 ? "s" : ""} idle for more than ${prefs.staleDays} days. Archive them from their \u22EE menu, or a whole workspace from its own.`}
            </Text>
          ) : null}
          {emptyOnly && empty && !searching && !treeFolded ? (
            <Text style={{ fontSize: fs(11.5), color: theme.colors.foregroundMuted, paddingHorizontal: 12, paddingVertical: 4 }}>
              {empty.workspaces.length + empty.projects.length === 0
                ? "Every workspace has a chat and every project a workspace."
                : `${plural(empty.workspaces.length, "workspace")} without chats, ${plural(empty.projects.length, "project")} without workspaces. Archive a workspace from its \u22EE menu.`}
            </Text>
          ) : null}
          {treeFolded && !searching ? null : renderHosts(shownTree, "", false)}
          {searching && shownTree.length === 0 && pinned.length === 0 && urgent.length === 0 ? (
            <Text style={{ fontSize: fs(12), color: theme.colors.foregroundMuted, padding: 12 }}>Nothing matches.</Text>
          ) : null}
    </CardLayer>
  );
}

const PREVIEW_HOSTS = [
  { id: "preview-laptop", label: "laptop" },
  { id: "preview-buildbox", label: "buildbox-eu" },
];
const NO_FOLDS: ReadonlySet<string> = new Set();
const ignore = () => {};

/**
 * The Projects tree on sample chats, for the settings: drawn with the real tree parts, the row layout
 * being edited (`layout`) and the Projects settings. Nothing in it reacts to the pointer.
 */
export function ProjectsPreview({
  theme,
  compact,
  prefs,
  layout,
}: {
  theme: PluginTheme;
  compact: boolean;
  prefs: Prefs;
  layout: readonly RowToken[];
}) {
  const show = prefs.projectsShow;
  const tree = useMemo(
    () =>
      buildTree(PREVIEW_TREE_ROWS, PREVIEW_HOSTS, {
        now: Date.now(),
        inactiveWindowDays: 3650,
        activeOnly: false,
        chatsPerWorkspace: prefs.chatsPerWorkspace,
        pinnedWorkspaces: NO_FOLDS,
      }),
    [prefs.chatsPerWorkspace],
  );
  const treeLayout = useMemo(() => treeLayoutOf(layout, show), [layout, show]);
  const lines = useMemo(() => visibleLines(treeLayout), [treeLayout]);
  const columns = useMemo(() => columnChars(PREVIEW_TREE_ROWS, treeLayout), [treeLayout]);
  const flat = !prefs.projectsGroupByHost;
  const chat = (row: TriageRow) => (
    <TriageRowView
      key={row.key}
      row={row}
      theme={theme}
      compact={compact}
      showHost={false}
      hostColor={undefined}
      lines={lines}
      columns={columns}
      current={false}
      fullNames={false}
      onOpen={ignore}
      onMarkRead={ignore}
      onMarkUnread={ignore}
      onSetPinned={ignore}
    />
  );
  const renderProject = (project: TreeProject) => {
    const hostId = project.key.slice(0, project.key.indexOf(":"));
    return (
      <ProjectNode
        key={project.key}
        project={project}
        prefix="preview/"
        pinned={false}
        theme={theme}
        compact={compact}
        toggled={NO_FOLDS}
        hostTag={
          flat && show.hostTag
            ? { label: PREVIEW_HOSTS.find((host) => host.id === hostId)?.label ?? hostId, colorName: PREVIEW_HOST_COLORS[hostId] }
            : undefined
        }
        projectId={undefined}
        drag={undefined}
      >
        {project.workspaces.map((workspace) => (
          <WorkspaceNode
            key={workspace.key}
            show={show}
            workspace={workspace}
            info={PREVIEW_WORKSPACES.get(workspace.key)}
            prefix="preview/"
            pinned={false}
            theme={theme}
            compact={compact}
            folded={false}
            showOlder={false}
            drag={undefined}
            renderChat={chat}
          />
        ))}
      </ProjectNode>
    );
  };
  return (
    <View
      pointerEvents="none"
      style={{ borderRadius: 10, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1, paddingVertical: 6 }}
    >
      {flat ? (
        <FlatProjects
          merged={mergeHosts(tree, [])}
          prefix="preview/"
          theme={theme}
          compact={compact}
          toggled={NO_FOLDS}
          sortable={false}
          renderProject={renderProject}
        />
      ) : (
        tree.map((host) => (
          <HostNode
            key={host.hostId}
            host={host}
            prefix="preview/"
            theme={theme}
            compact={compact}
            colorName={PREVIEW_HOST_COLORS[host.hostId]}
            toggled={NO_FOLDS}
            sortable={false}
            renderProject={renderProject}
          />
        ))
      )}
    </View>
  );
}

/** The fold-all buttons: action, icon, tooltip. */
const FOLD_ACTIONS: readonly [FoldAll, string, string][] = [
  ["collapse", "ChevronsDownUp", "Collapse all projects"],
  ["expand", "ChevronsUpDown", "Expand all projects and workspaces"],
  ["active", "Activity", "Collapse everything, then open what is active"],
];

/** Host label and colour of a project (its key starts with the host id). */
function hostOfProject(project: TreeProject, snapshot: StoreSnapshot): { label: string; colorName: string | undefined } {
  const hostId = project.key.slice(0, project.key.indexOf(":"));
  const host = snapshot.hosts.find((candidate) => candidate.id === hostId);
  return { label: host?.label ?? hostId, colorName: snapshot.hostColors[hostId] };
}

/** All hosts' projects as one list in the dragged order, then by name; quiet ones likewise. */
function mergeHosts(hosts: readonly TreeHost[], order: readonly string[]): { projects: TreeProject[]; quiet: TreeProject[] } {
  const byOrder = projectComparator(order);
  return {
    projects: hosts.flatMap((host) => host.projects).sort(byOrder),
    quiet: hosts.flatMap((host) => host.quiet).sort(byOrder),
  };
}

/** The fold that holds projects with nothing in the "Last N days" window, drawn like a project row. */
function QuietFold({ theme, compact, count, open, onToggle }: { theme: PluginTheme; compact: boolean; count: number; open: boolean; onToggle(): void }) {
  const fs = useFontScale();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${open ? "Hide" : "Show"} ${count} quiet project${count === 1 ? "" : "s"}`}
      accessibilityState={{ expanded: open }}
      onPress={onToggle}
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: 10, paddingRight: 10, paddingVertical: compact ? 10 : 4, marginTop: 4, opacity: pressed ? 0.6 : 1 })}
    >
      <Icon name={open ? "ChevronDown" : "ChevronRight"} size={12} color={theme.colors.foregroundMuted} />
      <Icon name="FolderClosed" size={13} color={theme.colors.foregroundMuted} />
      <Text style={{ fontSize: fs(12), fontWeight: "600", letterSpacing: 0.6, textTransform: "uppercase", color: theme.colors.foregroundMuted }}>
        {`${count} quiet project${count === 1 ? "" : "s"}`}
      </Text>
    </Pressable>
  );
}

function FlatProjects({
  merged,
  prefix,
  theme,
  compact,
  toggled,
  sortable,
  renderProject,
}: {
  merged: { projects: TreeProject[]; quiet: TreeProject[] };
  prefix: string;
  theme: PluginTheme;
  compact: boolean;
  toggled: ReadonlySet<string>;
  /** The projects can be reordered by dragging their folder icon (not in the Pinned section). */
  sortable: boolean;
  renderProject(project: TreeProject, drag?: ItemDrag): ReactNode;
}) {
  const quietKey = `${prefix}quiet:all`;
  const quietOpen = toggled.has(quietKey);
  return (
    <View>
      {sortable ? (
        <SortableList items={merged.projects} orderKey="projectOrder" theme={theme} render={renderProject} />
      ) : (
        merged.projects.map((project) => renderProject(project))
      )}
      {merged.quiet.length > 0 ? <QuietFold theme={theme} compact={compact} count={merged.quiet.length} open={quietOpen} onToggle={() => toggleNode(quietKey)} /> : null}
      {quietOpen ? merged.quiet.map((project) => renderProject(project)) : null}
    </View>
  );
}

function PinButton({ theme, compact, pinned, label, onPress }: { theme: PluginTheme; compact: boolean; pinned: boolean; label: string; onPress(): void }) {
  const size = compact ? 32 : 20;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={pinned ? `Unpin ${label}` : `Pin ${label}`}
      accessibilityState={{ selected: pinned }}
      onPress={onPress}
      hitSlop={6}
      style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}
    >
      <Icon name={pinned ? "PinOff" : "Pin"} size={12} color={pinned ? theme.colors.accent : theme.colors.foregroundMuted} />
    </Pressable>
  );
}

function HostNode({
  host,
  prefix,
  theme,
  compact,
  colorName,
  toggled,
  sortable,
  drag,
  renderProject,
}: {
  host: TreeHost;
  prefix: string;
  theme: PluginTheme;
  compact: boolean;
  colorName: string | undefined;
  toggled: ReadonlySet<string>;
  /** The projects can be reordered by dragging their folder icon (not in the Pinned section). */
  sortable: boolean;
  /** Reorders the hosts by dragging the grip before the heading. */
  drag?: ItemDrag;
  renderProject(project: TreeProject, drag?: ItemDrag): ReactNode;
}) {
  const fs = useFontScale();
  const muted = { fontSize: fs(12), color: theme.colors.foregroundMuted, paddingHorizontal: 12, paddingVertical: compact ? 10 : 4 };
  const foldKey = `${prefix}host:${host.hostId}`;
  const quietKey = `${prefix}quiet:${host.hostId}`;
  const folded = toggled.has(foldKey);
  const quietOpen = toggled.has(quietKey);
  const menu = useRowMenu(theme, compact, host.label, () => {
    const store = getStore();
    const chats = [...host.projects, ...host.quiet].flatMap((project) =>
      project.workspaces.flatMap((workspace) => [...workspace.chats, ...workspace.older]),
    );
    const unread = chats.filter((row) => row.bucket === "unread").map((row) => row.key);
    return [
      [
        unread.length ? { label: "Mark all chats read", icon: "CheckCheck", onPress: () => store.markRead(unread) } : null,
        {
          label: "Collapse its projects",
          icon: "ChevronsDownUp",
          onPress: () => {
            const toggledNow = currentViewMode().toggled;
            const add = [...host.projects, ...host.quiet].map((project) => `${prefix}project:${project.key}`).filter((k) => !toggledNow.includes(k));
            updateViewMode({ toggled: [...toggledNow, ...add] });
          },
        },
      ],
      [
        // The Hosts dropdown switches it on again.
        store.getSnapshot().hosts.length >= 2 ? { label: "Hide this host", icon: "EyeOff", onPress: () => store.toggleHost(host.hostId) } : null,
        // Like Alt+F, for touch screens: only this host is listed; Alt+F or the line under the first row shows all.
        store.getSnapshot().hosts.length >= 2
          ? {
              label: "Show only this host",
              icon: "Focus",
              onPress: () => store.showOnlyHost(host.hostId),
            }
          : null,
        copyText ? { label: "Copy host name", icon: "Copy", onPress: () => copyText?.(host.label) } : null,
      ],
    ];
  });
  return (
    <View>
      <View ref={menu.row}>
        <HostHeading
          theme={theme}
          label={host.label}
          colorName={colorName}
          unread={host.need}
          collapsed={folded}
          onToggleCollapsed={() => toggleNode(foldKey)}
          // The host's icon always shows; it is a drag handle only when there are hosts to reorder.
          before={
            <View style={{ paddingLeft: 4, paddingBottom: 2 }}>
              {drag ? (
                <DragHandle drag={drag} label={host.label}>
                  <Icon name="Server" size={12} color={theme.colors.foregroundMuted} />
                </DragHandle>
              ) : (
                <View style={{ padding: 3 }}>
                  <Icon name="Server" size={12} color={theme.colors.foregroundMuted} />
                </View>
              )}
            </View>
          }
          after={menu.button ? <View style={{ paddingRight: 6 }}>{menu.button}</View> : undefined}
        />
      </View>
      {folded ? null : (
        <View>
          {sortable ? (
            <SortableList items={host.projects} orderKey="projectOrder" theme={theme} render={renderProject} />
          ) : (
            host.projects.map((project) => renderProject(project))
          )}
          {host.projects.length === 0 && host.quiet.length === 0 ? <Text style={muted}>No chats.</Text> : null}
          {host.quiet.length > 0 ? <QuietFold theme={theme} compact={compact} count={host.quiet.length} open={quietOpen} onToggle={() => toggleNode(quietKey)} /> : null}
          {quietOpen ? host.quiet.map((project) => renderProject(project)) : null}
        </View>
      )}
    </View>
  );
}

function HostPill({ theme, label, colorName }: { theme: PluginTheme; label: string; colorName: string | undefined }) {
  const tint = hostColors(colorName, isDark(theme.colors.surface0));
  const fs = useFontScale();
  return (
    <View style={{ paddingHorizontal: 6, paddingVertical: 1, borderRadius: 5, backgroundColor: tint?.background ?? theme.colors.surface2 }}>
      <Text numberOfLines={1} style={{ fontSize: fs(10), fontWeight: "600", color: tint?.text ?? theme.colors.foregroundMuted }}>
        {label}
      </Text>
    </View>
  );
}

function ProjectNode({
  project,
  prefix,
  pinned,
  theme,
  compact,
  toggled,
  hostTag,
  drag,
  projectId,
  children,
}: {
  project: TreeProject;
  prefix: string;
  pinned: boolean;
  theme: PluginTheme;
  compact: boolean;
  toggled: ReadonlySet<string>;
  /** Shown at the right when projects are not grouped by host. */
  hostTag: { label: string; colorName: string | undefined } | undefined;
  /** Present where projects can be reordered: the folder icon is the drag handle. */
  drag: ItemDrag | undefined;
  /** Paseo's id of the project, when one of its workspaces is known; needed for "New workspace". */
  projectId: string | undefined;
  children: ReactNode;
}) {
  const key = `${prefix}project:${project.key}`;
  const folded = toggled.has(key);
  const nav = usePaseoNavigation();
  const styleKey = `project:${project.key}`;
  // While the editor is open the row shows its draft; Cancel drops it.
  const [draft, setDraft] = useState<TreeStyle | null>(null);
  const saved = useTreeStyle(styleKey);
  const look = draft ?? saved;
  const menu = useRowMenu(theme, compact, project.name, () => {
    const store = getStore();
    const chats = project.workspaces.flatMap((workspace) => [...workspace.chats, ...workspace.older]);
    const hostId = project.key.slice(0, project.key.indexOf(":"));
    return [
      [nav && projectId ? { label: "New workspace", icon: "Plus", onPress: () => nav.newWorkspace(hostId, projectId) } : null],
      [
        { label: pinned ? "Unpin project" : "Pin project", icon: pinned ? "PinOff" : "Pin", onPress: () => togglePin(`project:${project.key}`) },
        { label: "Icon and color\u2026", icon: "Palette", onPress: () => setDraft(saved ?? {}) },
        chats.some((row) => row.bucket === "unread")
          ? { label: "Mark all chats read", icon: "CheckCheck", onPress: () => store.markRead(chats.filter((row) => row.bucket === "unread").map((row) => row.key)) }
          : null,
        {
          label: "Collapse its workspaces",
          icon: "ChevronsDownUp",
          onPress: () => {
            const toggledNow = currentViewMode().toggled;
            const add = project.workspaces.map((workspace) => `${prefix}workspace:${workspace.key}`).filter((k) => !toggledNow.includes(k));
            updateViewMode({ toggled: [...toggledNow, ...add] });
          },
        },
      ],
      [copyText ? { label: "Copy project name", icon: "Copy", onPress: () => copyText?.(project.name) } : null],
    ];
  });
  const fs = useFontScale();
  // Like a workspace: full colour while something happens in one of its workspaces, grey otherwise.
  const busy = project.workspaces.some((workspace) => workspace.led !== "idle");
  const fold = {
    accessibilityRole: "button" as const,
    accessibilityLabel: `${folded ? "Show" : "Hide"} ${project.name}`,
    accessibilityState: { expanded: !folded },
    onPress: () => toggleNode(key),
  };
  const tint = treeColor(look, theme);
  const folder = <TreeIcon style={look} fallback="Folder" color={tint ?? theme.colors.foregroundMuted} size={13} />;
  return (
    <View style={{ marginTop: 4 }}>
      <Pressable ref={menu.row} style={{ flexDirection: "row", alignItems: "center", paddingRight: 6, paddingVertical: compact ? 5 : 0 }}>
        <Pressable
          {...fold}
          hitSlop={4}
          style={({ pressed }) => ({ paddingLeft: 10, paddingRight: 6, paddingVertical: 3, opacity: pressed ? 0.6 : 1 })}
        >
          <Icon name={folded ? "ChevronRight" : "ChevronDown"} size={12} color={theme.colors.foregroundMuted} />
        </Pressable>
        {drag ? (
          <DragHandle drag={drag} label={project.name}>
            {folder}
          </DragHandle>
        ) : (
          folder
        )}
        <Pressable
          {...fold}
          onLongPress={menu.longPress}
          style={({ pressed }) => ({ flex: 1, paddingLeft: 6, paddingRight: 10, paddingVertical: compact ? 3 : 3, opacity: pressed ? 0.6 : 1 })}
        >
          <Text
            numberOfLines={1}
            style={{
              fontSize: fs(12),
              fontWeight: "600",
              letterSpacing: 0.6,
              textTransform: "uppercase",
              color: tint ?? (busy ? theme.colors.foreground : theme.colors.foregroundMuted),
            }}
          >
            {project.name}
          </Text>
        </Pressable>
        {hostTag ? (
          <View style={{ marginRight: 6 }}>
            <HostPill theme={theme} label={hostTag.label} colorName={hostTag.colorName} />
          </View>
        ) : null}
        {pinned ? (
          <PinButton theme={theme} compact={compact} pinned label={`project ${project.name}`} onPress={() => togglePin(`project:${project.key}`)} />
        ) : null}
        {menu.button}
      </Pressable>
      {draft ? <StyleEditorFor theme={theme} compact={compact} styleKey={styleKey} draft={draft} setDraft={setDraft} fallbackIcon="Folder" /> : null}
      {folded ? null : <View style={{ paddingLeft: 12 }}>{children}</View>}
    </View>
  );
}

/** Drag of one project or workspace, by its handle. */
interface ItemDrag {
  start(): void;
  move(dy: number): void;
  end(): void;
}

/** Web-only styles that keep a drag from selecting text or scrolling a touch screen. */
const GRAB_WEB = (Platform.OS === "web" ? { cursor: "grab", userSelect: "none", touchAction: "none" } : {}) as ViewStyle;

/** On touch screens a drag starts after holding the handle this long, so a swipe over it still scrolls. */
const TOUCH_HOLD_MS = 350;
/** Moving further than this before the hold is over cancels it. */
const TOUCH_SLOP = 10;

/**
 * Grip around a handle icon. React Native's responder drives it on phones: a long press lifts the item,
 * then it follows the finger. On the web the app's sidebar takes pointer events first, so the handle
 * listens to them itself and starts at once (see web.ts).
 */
function DragHandle({ drag, label, children }: { drag: ItemDrag; label: string; children: ReactNode }) {
  const node = useRef<View>(null);
  const pan = useMemo(() => {
    let hold: ReturnType<typeof setTimeout> | null = null;
    let active = false;
    const stop = () => {
      if (hold !== null) {
        clearTimeout(hold);
        hold = null;
      }
      if (active) drag.end();
      active = false;
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => Platform.OS !== "web",
      // Until the hold is over the list may take the touch to scroll; once lifted, the drag keeps it.
      onPanResponderTerminationRequest: () => !active,
      onPanResponderGrant: () => {
        hold = setTimeout(() => {
          hold = null;
          active = true;
          drag.start();
        }, TOUCH_HOLD_MS);
      },
      onPanResponderMove: (_event, gesture) => {
        if (active) drag.move(gesture.dy);
        else if (Math.abs(gesture.dy) > TOUCH_SLOP || Math.abs(gesture.dx) > TOUCH_SLOP) stop();
      },
      onPanResponderRelease: stop,
      onPanResponderTerminate: stop,
    });
  }, [drag]);
  useEffect(() => attachVerticalDrag(node.current, drag, TOUCH_HOLD_MS), [drag]);
  return (
    <View ref={node} accessibilityLabel={`Drag ${label} to reorder`} {...pan.panHandlers} style={[{ padding: 3 }, GRAB_WEB]}>
      {children}
    </View>
  );
}

/** Height of a heading: drops are decided against headings, not whole (unfolded) items. */
const HEADING_HEIGHT = 26;

/**
 * A list of projects or workspaces that can be reordered by dragging their handle. The others glide out
 * of the way while dragging; the new order is saved in `orderKey` for every device.
 */
function SortableList<Item extends { key: string }>({
  items,
  orderKey,
  theme,
  render,
}: {
  items: readonly Item[];
  orderKey: "projectOrder" | "workspaceOrder" | "hostOrder";
  theme: PluginTheme;
  render(item: Item, drag: ItemDrag): ReactNode;
}) {
  const container = useRef<View>(null);
  const nodes = useRef(new Map<string, View | null>());
  const boxes = useRef(new Map<string, Box>());
  const [drag, setDrag] = useState<{ key: string; dy: number; to: number } | null>(null);
  const latest = useRef(items);
  latest.current = items;

  const handlers = useRef(new Map<string, ItemDrag>());
  const handlersFor = (key: string): ItemDrag => {
    const existing = handlers.current.get(key);
    if (existing) return existing;
    let dy = 0;
    const keys = () => latest.current.map((item) => item.key);
    const target = (offset: number) => {
      const list = keys();
      const from = list.indexOf(key);
      const headings = list.map((candidate) => ({ top: boxes.current.get(candidate)?.top ?? 0, height: HEADING_HEIGHT }));
      const top = boxes.current.get(key)?.top ?? 0;
      return { from, to: listDropIndex(headings, from, top + HEADING_HEIGHT / 2 + offset) };
    };
    const created: ItemDrag = {
      start() {
        dy = 0;
        measureIn(container.current, nodes.current, (fresh) => {
          boxes.current = fresh;
        });
        setDrag({ key, dy: 0, to: keys().indexOf(key) });
      },
      move(offset) {
        dy = offset;
        setDrag({ key, dy: offset, to: target(offset).to });
      },
      end() {
        const { from, to } = target(dy);
        setDrag(null);
        if (from < 0 || to === from) return;
        const shown = keys();
        const order = moveInOrder([], shown, key, to);
        // Where the item lands, from the measured heights: it glides there from where it was let go.
        const firstTop = Math.min(...shown.map((candidate) => boxes.current.get(candidate)?.top ?? 0));
        let landTop = firstTop;
        for (const candidate of order) {
          if (candidate === key) break;
          landTop += boxes.current.get(candidate)?.height ?? 0;
        }
        setLanding({ key, order, from: (boxes.current.get(key)?.top ?? 0) + dy - landTop });
        const store = getStore();
        store.updatePrefs({ [orderKey]: moveInOrder(store.getSnapshot().prefs[orderKey], shown, key, to) });
      },
    };
    handlers.current.set(key, created);
    return created;
  };

  // After a drop the list is drawn in its new order at once, until the saved order arrives, so nothing jumps back.
  const [landing, setLanding] = useState<{ key: string; order: string[]; from: number } | null>(null);
  const itemKeys = items.map((item) => item.key).join("\n");
  useEffect(() => {
    if (!landing) return;
    if (itemKeys === landing.order.join("\n")) {
      const settled = setTimeout(() => setLanding(null), 200);
      return () => clearTimeout(settled);
    }
    const giveUp = setTimeout(() => setLanding(null), 2000);
    return () => clearTimeout(giveUp);
  }, [itemKeys, landing]);
  const byKey = new Map(items.map((item) => [item.key, item]));
  const shown = landing
    ? [
        ...landing.order.flatMap((key) => {
          const item = byKey.get(key);
          return item ? [item] : [];
        }),
        ...items.filter((item) => !landing.order.includes(item.key)),
      ]
    : items;

  // Shuffle: while dragging, the items between the dragged one's old and new place move aside by its height.
  const dragFrom = drag ? items.findIndex((item) => item.key === drag.key) : -1;
  const dragHeight = drag ? (boxes.current.get(drag.key)?.height ?? HEADING_HEIGHT) : 0;
  const shiftOf = (index: number) => {
    if (!drag || index === dragFrom) return 0;
    const other = index < dragFrom ? index : index - 1;
    if (dragFrom < drag.to && other >= dragFrom && other < drag.to) return -dragHeight;
    if (drag.to < dragFrom && other >= drag.to && other < dragFrom) return dragHeight;
    return 0;
  };

  return (
    <View ref={container} style={{ position: "relative" }}>
      {shown.map((item, index) => {
        const dragged = drag?.key === item.key;
        const lands = landing?.key === item.key;
        return (
          <ShiftingItem
            key={item.key}
            shift={shiftOf(index)}
            dragging={drag !== null}
            landFrom={lands ? landing.from : null}
            nodeRef={(node) => {
              nodes.current.set(item.key, node);
            }}
            style={
              dragged
                ? { transform: [{ translateY: drag.dy }], zIndex: 10, opacity: 0.9, backgroundColor: theme.colors.surface1, borderRadius: 8 }
                : lands
                  ? { zIndex: 10 }
                  : null
            }
          >
            {render(item, handlersFor(item.key))}
          </ShiftingItem>
        );
      })}
    </View>
  );
}

/**
 * One item of a sortable list. While a drag is on, it glides to `shift` (out of the dragged item's way).
 * When the drag ends the list is drawn in its new order: the others stand still, and the dropped item
 * glides from where it was let go (`landFrom`, relative to its new place) into place.
 */
function ShiftingItem({
  shift,
  dragging,
  landFrom,
  nodeRef,
  style,
  children,
}: {
  shift: number;
  dragging: boolean;
  landFrom: number | null;
  nodeRef(node: View | null): void;
  style: ViewStyle | null;
  children: ReactNode;
}) {
  const offset = useRef(new Animated.Value(0)).current;
  // Before paint: after a drop the list is drawn in its new order, and every offset must already match it in
  // that first frame, or the moved items show one frame at their old offset (a visible jump).
  useLayoutEffect(() => {
    const glide = (toValue: number) =>
      Animated.timing(offset, { toValue, duration: 140, easing: Easing.out(Easing.quad), useNativeDriver: Platform.OS !== "web" });
    if (landFrom !== null) {
      offset.setValue(landFrom);
      const land = glide(0);
      land.start();
      return () => land.stop();
    }
    if (!dragging) {
      offset.setValue(0);
      return;
    }
    const move = glide(shift);
    move.start();
    return () => move.stop();
  }, [shift, dragging, landFrom, offset]);
  return (
    <Animated.View ref={nodeRef} style={[style, dragging && style ? null : { transform: [{ translateY: offset }] }]}>
      {children}
    </Animated.View>
  );
}

function WorkspaceNode({
  show,
  workspace,
  info,
  prefix,
  pinned,
  theme,
  compact,
  folded,
  showOlder,
  drag,
  renderChat,
}: {
  show: Prefs["projectsShow"];
  workspace: TreeWorkspace;
  info: WorkspaceInfo | undefined;
  prefix: string;
  pinned: boolean;
  theme: PluginTheme;
  compact: boolean;
  folded: boolean;
  showOlder: boolean;
  /** Present where workspaces can be reordered: the grip before the name is the drag handle. */
  drag: ItemDrag | undefined;
  renderChat(row: TriageRow): ReactNode;
}) {
  const chats = showOlder ? [...workspace.chats, ...workspace.older] : workspace.chats;
  const kind = show.kind && info ? KIND_LABEL[info.kind] : undefined;
  const fs = useFontScale();
  const small = { fontSize: fs(10.5), color: theme.colors.foregroundMuted };
  const branch = show.branch && (show.mainBranch || !MAIN_BRANCHES[workspace.branch]) ? workspace.branch : "";
  const name = info?.title ?? workspace.name;
  const foldKey = `${prefix}workspace:${workspace.key}`;
  const [editing, setEditing] = useState(false);
  const workspaceId = workspace.workspaceId;
  const nav = usePaseoNavigation();
  const styleKey = `workspace:${workspace.key}`;
  // While the editor is open the row shows its draft; Cancel drops it.
  const [draft, setDraft] = useState<TreeStyle | null>(null);
  const saved = useTreeStyle(styleKey);
  const look = draft ?? saved;
  const tint = treeColor(look, theme);
  const all = [...workspace.chats, ...workspace.older];
  const menu = useRowMenu(theme, compact, name, () => {
    const store = getStore();
    const newest = [...all].sort((a, b) => b.sortAt - a.sortAt)[0];
    const running = all.some((row) => row.bucket === "running");
    return [
      [
        nav && workspaceId ? { label: "Open workspace", icon: "ExternalLink", onPress: () => nav.openWorkspace(workspace.hostId, workspaceId) } : null,
        nav?.newAgent && workspaceId ? { label: "New agent", icon: "Bot", onPress: () => nav.newAgent?.(workspace.hostId, workspaceId) } : null,
        nav?.newTerminal && workspaceId
          ? { label: "New terminal", icon: "SquareTerminal", onPress: () => nav.newTerminal?.(workspace.hostId, workspaceId) }
          : null,
      ],
      [
        workspaceId ? { label: "Rename", icon: "Pencil", onPress: () => setEditing(true) } : null,
        workspaceId
          ? { label: pinned ? "Unpin workspace" : "Pin workspace", icon: pinned ? "PinOff" : "Pin", onPress: () => togglePin(`workspace:${workspace.key}`) }
          : null,
        workspaceId ? { label: "Icon and color\u2026", icon: "Palette", onPress: () => setDraft(saved ?? {}) } : null,
        all.some((row) => row.bucket === "unread")
          ? { label: "Mark as read", icon: "Check", onPress: () => store.markRead(all.filter((row) => row.bucket === "unread").map((row) => row.key)) }
          : null,
        newest && newest.bucket !== "unread" ? { label: "Mark as unread", icon: "Clock", onPress: () => store.markUnread(newest.key) } : null,
      ],
      [
        copyText && info?.path ? { label: "Copy path", icon: "Copy", onPress: () => copyText?.(info.path) } : null,
        copyText && workspace.branch ? { label: "Copy branch name", icon: "Copy", onPress: () => copyText?.(workspace.branch) } : null,
      ],
      [
        workspaceId
          ? {
              label: "Archive workspace",
              icon: "Archive",
              danger: true,
              confirm: running
                ? "A chat in this workspace is still running. Archiving the workspace stops it."
                : "Archive this workspace and everything in it?",
              onPress: () => store.archiveWorkspace(workspace.hostId, workspaceId),
            }
          : null,
      ],
    ];
  });
  // The workspace's icon, also its drag handle: its own, else one for its kind (a worktree or the folder itself).
  const workspaceIcon = info?.kind === "worktree" ? "GitFork" : "FolderOpen";
  const grip = <TreeIcon style={look} fallback={workspaceIcon} color={tint ?? theme.colors.foregroundMuted} size={12} />;
  return (
    <View style={{ marginBottom: 2, marginLeft: (workspace.depth ?? 0) * 14 }}>
      <Pressable
        ref={menu.row}
        style={{ flexDirection: "row", alignItems: "center", paddingRight: 6, minHeight: compact ? 40 : 26 }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${folded ? "Show" : "Hide"} ${name}`}
          accessibilityState={{ expanded: !folded }}
          onPress={() => toggleNode(foldKey)}
          hitSlop={4}
          style={({ pressed }) => ({ paddingLeft: 10, paddingRight: 4, paddingVertical: 3, opacity: pressed ? 0.6 : 1 })}
        >
          <Icon name={folded ? "ChevronRight" : "ChevronDown"} size={12} color={theme.colors.foregroundMuted} />
        </Pressable>
        {drag ? (
          <DragHandle drag={drag} label={name}>
            {grip}
          </DragHandle>
        ) : (
          <View style={{ padding: 3 }}>{grip}</View>
        )}
        {editing && workspaceId ? (
          <View style={{ flex: 1, paddingHorizontal: 4 }}>
            <RenameField
              theme={theme}
              compact={compact}
              initial={name}
              onSave={(title) => getStore().renameWorkspace(workspace.hostId, workspaceId, title)}
              onClose={() => setEditing(false)}
            />
          </View>
        ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${folded ? "Show" : "Hide"} ${name}`}
          accessibilityState={{ expanded: !folded }}
          onPress={() => toggleNode(foldKey)}
          onLongPress={menu.longPress}
          style={({ pressed }) => ({
            flex: 1,
            flexDirection: "row",
            alignItems: "center",
            gap: 7,
            paddingLeft: 4,
            paddingRight: 6,
            minHeight: compact ? 40 : 26,
            opacity: pressed ? 0.6 : 1,
          })}
        >
          {/* Its own colour; else white while something happens in it (running, asking, unseen), grey otherwise. */}
          <Text
            numberOfLines={1}
            style={{ flex: 1, fontSize: fs(13), color: tint ?? (workspace.led === "idle" ? theme.colors.foregroundMuted : theme.colors.foreground) }}
          >
            {name}
          </Text>
          {show.diff && info?.diff && (info.diff.additions || info.diff.deletions) ? (
            <Text style={small}>
              <Text style={{ color: theme.colors.statusSuccess }}>{`+${shortCount(info.diff.additions)}`}</Text>{" "}
              <Text style={{ color: theme.colors.statusDanger }}>{`\u2212${shortCount(info.diff.deletions)}`}</Text>
            </Text>
          ) : null}
          {kind ? (
            <Text style={[small, { backgroundColor: theme.colors.surface2, borderRadius: 5, paddingHorizontal: 6, paddingVertical: 1 }]}>
              {kind}
            </Text>
          ) : null}
        </Pressable>
        )}
        {workspaceId && pinned ? (
          <PinButton
            theme={theme}
            compact={compact}
            pinned={pinned}
            label={`workspace ${info?.title ?? workspace.name}`}
            onPress={() => togglePin(`workspace:${workspace.key}`)}
          />
        ) : null}
        {editing ? null : menu.button}
      </Pressable>
      {draft ? <StyleEditorFor theme={theme} compact={compact} styleKey={styleKey} draft={draft} setDraft={setDraft} fallbackIcon={workspaceIcon} /> : null}
      {folded ? null : (
        <View style={{ paddingLeft: 12 }}>
          {branch ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, paddingBottom: 2 }}>
              <Icon name="GitBranch" size={11} color={theme.colors.foregroundMuted} />
              <Text numberOfLines={1} style={{ flex: 1, fontSize: fs(11), color: theme.colors.foregroundMuted }}>
                {branch}
              </Text>
            </View>
          ) : null}
          {chats.map(renderChat)}
          {workspace.terminals.map((terminal) => (
            <TerminalRow key={terminal.key} theme={theme} compact={compact} terminal={terminal} />
          ))}
          {workspace.older.length > 0 ? (
            <Pressable accessibilityRole="button" onPress={() => toggleNode(`${prefix}older:${workspace.key}`)}>
              <Text style={{ fontSize: fs(11.5), color: theme.colors.accent, paddingHorizontal: 10, paddingVertical: compact ? 10 : 2 }}>
                {showOlder ? "Show fewer" : `+${workspace.older.length} older`}
              </Text>
            </Pressable>
          ) : null}
        </View>
      )}
    </View>
  );
}

/** The style editor of a project or workspace, writing its draft back to the row that shows it. */
function StyleEditorFor({
  theme,
  compact,
  styleKey,
  draft,
  setDraft,
  fallbackIcon,
}: {
  theme: PluginTheme;
  compact: boolean;
  styleKey: string;
  draft: TreeStyle;
  setDraft(style: TreeStyle | null): void;
  fallbackIcon: string;
}) {
  return (
    <TreeStyleEditor
      theme={theme}
      compact={compact}
      value={draft}
      fallbackIcon={fallbackIcon}
      onChange={setDraft}
      onDone={() => {
        setTreeStyle(styleKey, draft);
        setDraft(null);
      }}
      onCancel={() => setDraft(null)}
      onReset={() => {
        setTreeStyle(styleKey, null);
        setDraft(null);
      }}
    />
  );
}
