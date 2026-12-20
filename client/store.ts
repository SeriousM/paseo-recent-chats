// One store per plugin copy, shared by that copy's surfaces (sidebar, pill popups, screens). Closure based:
// no classes (Hermes). Observes every online host, and keeps the read marks and view settings in the
// settings documents of every host that runs this plugin, reached through the peer directory.
import { getPaseoClient, type PluginCommandCapabilities, type PluginHostSummary } from "@getpaseo/plugin/client";
import { settingsRpc } from "@getpaseo/plugin";
import { createHostObserver, type HostData, type HostObserver } from "./host-observer";
import { cancelReminder, keepUnread, markRead, markUnread, mergeOverlays, pinChat, pruneOverlay, remindLater, setHidden, unpinChat } from "./overlay";
import type { PaseoAgent, PaseoApi } from "./paseo-types";
import { createPeerDirectory, type Peer, type PeerDirectory } from "./peers";
import { chatKey, isDelegated, keyHost, PARENT_AGENT_LABEL, type ChatInput, type Overlay, type OverlayEntry } from "./triage";
import { appActive, clearDevicePrefs, isWebApp, onAppActiveChange, readDevicePrefs, readHostColorNames } from "./web";
import { agentLabel } from "./format";
import { MARKS_KEY, readMarks, sameMarks, stampMarks, withMarks, type StampedMarks } from "./chat-marks";
import { DEFAULT_PREFS, parseStoredPrefs, withNormalizedLayout } from "./prefs";
import { currentHiddenHosts, setHiddenHosts, subscribeHiddenHosts, toggleHiddenHost } from "./host-filter";
import { overlaySettings, prefsSettings, recentSettings, type Prefs } from "../shared/settings";
import { currentHistory, mergeIntoHistory, stampedEntries, subscribeHistory, type StampedEntry } from "./chat-history";
import type { Section } from "../shared/sections";
import { renameChat, renameWorkspace } from "../shared/rename";
import { checkForUpdate, installedVersionRpc } from "../shared/updates";
import { catchUpRpc, HELPER_LABEL_KEY, HELPER_LABEL_VALUE, readCatchUp, readLastReply, type CatchUp } from "../shared/catchup";
import { requestOf } from "../shared/request";

export type Rpc = PluginCommandCapabilities["rpc"];

/** An answer to what an agent waits for, as the host takes it. */
export type PermissionResponse = Parameters<ReturnType<PaseoApi["agents"]["ref"]>["respondToPermission"]>[0]["response"];

/** A provider a host can run, with the models a catch-up can use (`id` in `provider/model` form). */
export interface ProviderModels {
  provider: string;
  label: string;
  models: { id: string; label: string }[];
}

/** What one host's update check reported. */
export interface UpdateCheck {
  host: string;
  result: string;
  failed: boolean;
}

/** Group name of the workspaces Paseo 0.22 starts without a project, as Paseo's sidebar calls them. */
export const NO_PROJECT = "No project";

/** A workspace as the projects view shows it. */
export interface WorkspaceInfo {
  hostId: string;
  hostLabel: string;
  id: string;
  /** Null for a workspace with no project (Paseo 0.22). */
  projectId: string | null;
  projectName: string;
  /** The project name the tree groups by: the daemon's display name, as the chats carry it. */
  treeProject: string;
  title: string;
  kind: "directory" | "worktree" | "checkout" | "local_checkout";
  branch: string;
  diff: { additions: number; deletions: number } | null;
  /** Folder of the workspace on its host. */
  path: string;
  /** The workspace whose agent created this one, on the same host (Paseo 0.18 and later); null otherwise. */
  parentId: string | null;
}

/** A project as the projects view lists it when it has nothing in it. */
export interface ProjectInfo {
  hostId: string;
  id: string;
  /** The daemon's display name, as the tree groups by. */
  treeProject: string;
}

export interface HostChip {
  id: string;
  label: string;
  /** Switched off in the host filter. */
  hidden: boolean;
}

export interface StoreSnapshot {
  chats: readonly ChatInput[];
  /** Workspaces of the listed hosts, for the projects view. */
  workspaces: readonly WorkspaceInfo[];
  /** Every project of the listed hosts, also those without a workspace (empty where the app has no project list). */
  projects: readonly ProjectInfo[];
  overlay: Overlay;
  prefs: Prefs;
  /** Hosts whose chats are listed: online and not switched off in the host filter. */
  hostCount: number;
  /** Hosts for the filter: the online hosts, including the ones switched off so they can be switched back on. */
  hosts: readonly HostChip[];
  /** Labels of the hosts whose copy of the read marks and settings this device reaches right now. */
  storageHosts: readonly string[];
  /** Labels of the hosts that refused the settings because they run an older Recent Chats. */
  outdatedHosts: readonly string[];
  /** serverId -> colour name chosen for the host in Paseo (web and desktop only). */
  hostColors: Readonly<Record<string, string>>;
  loading: boolean;
  errors: readonly string[];
}

export interface RecentsStore {
  subscribe(listener: () => void): () => void;
  getSnapshot(): StoreSnapshot;
  /** Count a mounted consumer; the store observes hosts while at least one is mounted. */
  retain(): () => void;
  setHosts(hosts: readonly PluginHostSummary[]): void;
  markRead(keys: readonly string[]): void;
  markUnread(key: string): void;
  /** Read now, unread again at `at` (epoch ms). */
  remindLater(key: string, at: number): void;
  cancelReminder(key: string): void;
  /** Hide a chat (the Hidden section) or show it again. */
  setHidden(key: string, hidden: boolean): void;
  /** Keeps a chat unread at its place `at` while it is only browsed (see browse.ts). */
  keepUnread(key: string, at: number): void;
  /** Pin or unpin a chat. Pinned chats get their own section (first by default). */
  setPinned(key: string, pinned: boolean): void;
  /** Change view preferences. Applied at once, then saved to every host that runs this plugin. */
  updatePrefs(patch: Partial<Prefs>): void;
  /** Switch one host on or off in the host filter (this device only). */
  toggleHost(hostId: string): void;
  /** Shows only `hostId` in the host filter (this device only). */
  showOnlyHost(hostId: string): void;
  /** Switches every host back on in the host filter (this device only). */
  showAllHosts(): void;
  /** Switch a section between oldest first and newest first. */
  toggleSort(section: Section): void;
  /** Sets a chat's title, through the plugin copy of the chat's own host. Rejects with a readable reason. */
  renameChat(key: string, title: string): Promise<void>;
  /** Sets a workspace's title, through the plugin copy of the workspace's host. Rejects with a readable reason. */
  renameWorkspace(hostId: string, workspaceId: string, title: string): Promise<void>;
  /** Archives a chat on its host (a running one is stopped). */
  archiveChat(key: string): Promise<void>;
  /** Archives a workspace and everything in it on its host. */
  archiveWorkspace(hostId: string, workspaceId: string): Promise<void>;
  /** True when the chat's host is loaded and no longer has it (archived, or its tab closed); false when unsure. */
  isChatGone(key: string): boolean;
  /** Reopens a chat's session on its host (a running turn is interrupted). */
  reloadChat(key: string): Promise<void>;
  /** Sends a message to a chat on its host; queued behind a running turn. */
  sendToChat(key: string, text: string): Promise<void>;
  /** Asks every reachable host's copy to check for a plugin update now. One entry per host. */
  checkForUpdates(): Promise<UpdateCheck[]>;
  /** Answers a chat's pending permission or question on its host. */
  respondToPermission(key: string, requestId: string, response: PermissionResponse): Promise<void>;
  /**
   * Writes a catch-up for a chat on its own host, with the model chosen for that host, and resolves with it.
   * Rejects with a readable reason (no model chosen, host without a current Recent Chats, model failed).
   */
  catchUp(key: string): Promise<CatchUp>;
  /** Chooses the model (`provider/model`) that writes catch-ups on a host; null clears it. */
  setCatchUpModel(hostId: string, model: string | null): void;
  /** The ready providers of a host and their selectable models, waiting for discovery when it still runs. */
  listModels(hostId: string): Promise<ProviderModels[]>;
  /** What this store sees, for a bug report: hosts, their data, settings and errors. No chat titles or paths. */
  diagnostics(): Record<string, unknown>;
  /** Stops observation and drops every listener. Called when the plugin unloads. */
  dispose(): void;
}

const EMIT_DELAY_MS = 250;

/**
 * The last complete agents and workspaces of each host, kept while the app runs. Shown while a host loads
 * again (the list was closed for a while, the host reconnects, or the sidebar moves to another host's copy of
 * the plugin, whose store starts empty), so the list does not fall back to "Loading chats". On globalThis so
 * every copy shares it; like peers.ts, change the key with the shape.
 */
const HOST_CACHE_KEY = "__paseoRecentChats.hostCache.v1";
const hostCache = (): Map<string, HostData> =>
  ((globalThis as Record<string, unknown>)[HOST_CACHE_KEY] ??= new Map<string, HostData>()) as Map<string, HostData>;

/**
 * Ids of a host's chats as last loaded by any copy of the plugin (not archived), the most recently updated
 * first, at most `limit`; empty until one has loaded.
 */
export const knownAgentIds = (hostId: string, limit = Infinity): string[] =>
  [...(hostCache().get(hostId)?.agents ?? [])]
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, limit)
    .map((agent) => agent.id);
/** True when the chat is a sub-agent, as its host was last loaded by any copy of the plugin. */
export const isSubAgent = (hostId: string, agentId: string): boolean =>
  isDelegated(hostCache().get(hostId)?.agents.find((agent) => agent.id === agentId)?.labels);
const RECONCILE_MS = 15_000;
/**
 * Another device's change shows up here within this time. Only while a surface is mounted and the app is in
 * front. Phones read less often: each read asks every host, and changes made on the phone itself show at once.
 */
const OVERLAY_REFRESH_MS = isWebApp ? 5_000 : 20_000;
/** How long listing a host's models waits for its provider discovery. */
const PROVIDERS_READY_MS = 30_000;
const PREFS_REFRESH_MS = 30_000;
/** The other devices' recent chats are read this often; a visit here is written a moment after it. */
const RECENT_REFRESH_MS = isWebApp ? 10_000 : 20_000;
const RECENT_SAVE_DELAY_MS = 2_000;
/**
 * The one store in this app that keeps the recent chats in step with the hosts (every host's copy of the plugin
 * has a store; the history is one for the whole app). Like peers.ts, change the key with the shape.
 */
const RECENT_SYNC_KEY = "__paseoRecentChats.recentSync.v1";
/** Each host's most recent chats are read again this often, in case its live updates went quiet. */
const AGENTS_REFRESH_MS = isWebApp ? 30_000 : 60_000;
/** Chats whose queue is followed: running ones, and those active this recently (newest QUEUE_MAX per host). */
const QUEUE_WINDOW_MS = 6 * 60 * 60_000;
const QUEUE_MAX = 30;

type PaseoApiQueue = {
  subscribe(listener: (state: { items: readonly unknown[] }) => void, options?: { onError?: (error: unknown) => void }): () => void;
};
const STOP_GRACE_MS = 5_000;
const WRITE_ATTEMPTS = 4;

const PREFS_SAVE_DELAY_MS = 500;
/**
 * Stamp of settings that were settled on once but never changed since. A device copy from before the
 * settings moved to the hosts beats it, because that copy is a choice the user made; any real change wins.
 */
const SETTLED_STAMP = 1;

const overlayContracts = settingsRpc(overlaySettings.id);
const prefsContracts = settingsRpc(prefsSettings.id);
const recentContracts = settingsRpc(recentSettings.id);

const sameEntries = (a: readonly StampedEntry[], b: readonly StampedEntry[]) =>
  a.length === b.length && a.every((entry, at) => entry.key === b[at]!.key && entry.at === b[at]!.at);

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** A change to some chats' marks. `keys` names every chat `apply` may touch, so it can be routed to their hosts. */
interface OverlayOp {
  keys: readonly string[];
  apply(overlay: Overlay): Overlay;
}

export interface StoreOptions {
  /** This host's settings RPC. */
  rpc: Rpc;
  /** This host's serverId, under which the store registers in the peer directory. */
  resolveSelf(): Promise<string>;
  directory?: PeerDirectory;
}

const epoch = (iso: string | null | undefined): number | null => {
  if (!iso) return null;
  const value = Date.parse(iso);
  return Number.isNaN(value) ? null : value;
};

function baseName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

interface WorkspaceNames {
  project: string;
  workspace: string;
  branch: string;
}

function toChat(
  host: PluginHostSummary,
  agent: PaseoAgent,
  workspaces: ReadonlyMap<string, WorkspaceNames>,
): ChatInput {
  const updatedAt = epoch(agent.updatedAt) ?? 0;
  const names = agent.workspaceId ? workspaces.get(agent.workspaceId) : undefined;
  const reply = readLastReply(agent.metadata);
  const catchUp = readCatchUp(agent.metadata);
  const request = agent.pendingPermissions?.length ? requestOf(agent.pendingPermissions[0]) : undefined;
  const errorText = agent.lastError?.trim();
  // As Paseo counts it (getAgentWaitingOn): the daemon's number from 0.21, running background work before.
  const waitingOn = agent.waitingOn ?? agent.backgroundWork?.runningCount ?? agent.backgroundWork?.count ?? 0;
  return {
    hostId: host.serverId,
    hostLabel: host.label,
    agentId: agent.id,
    workspaceId: agent.workspaceId ?? null,
    projectName: names?.project ?? "",
    workspaceName: names?.workspace || baseName(agent.cwd),
    branch: names?.branch ?? "",
    agentName: agentLabel(agent.model, agent.provider),
    title: agent.title,
    provider: agent.provider,
    status: agent.status,
    startedAt: epoch(agent.activeTurn?.startedAt),
    lastUserMessageAt: epoch(agent.lastUserMessageAt),
    updatedAt,
    attention: agent.requiresAttention
      ? { reason: agent.attentionReason ?? null, at: epoch(agent.attentionTimestamp) ?? updatedAt }
      : null,
    pendingPermissions: agent.pendingPermissions?.length ?? 0,
    failed: Boolean(agent.lastError),
    parentAgentId: agent.labels?.[PARENT_AGENT_LABEL]?.trim() || undefined,
    ...(waitingOn > 0 ? { waitingOn } : null),
    ...(reply ? { reply } : null),
    ...(catchUp ? { catchUp } : null),
    ...(request ? { request } : null),
    ...(errorText ? { errorText } : null),
  };
}

/** Background and internal agents (Paseo hides them; our catch-up helpers among them) are never chats. */
const isHelper = (agent: PaseoAgent): boolean =>
  agent.background === true || agent.internal === true || agent.labels?.[HELPER_LABEL_KEY] === HELPER_LABEL_VALUE;

/** A question or permission request is open, or the daemon flags the agent as waiting for permission. */
const asksYou = (agent: PaseoAgent): boolean =>
  (agent.pendingPermissions?.length ?? 0) > 0 || (agent.requiresAttention === true && agent.attentionReason === "permission");

export function createStore({ rpc, resolveSelf, directory = createPeerDirectory() }: StoreOptions): RecentsStore {
  const listeners = new Set<() => void>();
  const observers = new Map<string, { api: PaseoApi; observer: HostObserver }>();
  /** The Paseo API of a connected host, for actions on its chats and workspaces. */
  const hostApi = (hostId: string): PaseoApi => {
    const api = observers.get(hostId)?.api;
    if (!api) throw new Error("That host is not connected.");
    return api;
  };
  const hostData = new Map<string, HostData>();
  const hostErrors = new Map<string, string>();
  /** Passed with this store's change notices, so it does not re-read what it just wrote. */
  const origin = {};
  let hosts: readonly PluginHostSummary[] = [];
  let selfId: string | null = null;
  let selfError: string | null = null;
  let resolving = false;
  let unregister: (() => void) | null = null;
  let prefs: Prefs = DEFAULT_PREFS;
  let prefsEdited = false;
  /** A stored copy has been read (or the user has chosen settings), so defaults may not overwrite it. */
  let prefsLoaded = false;
  /** Edits made before any stored copy could be read; applied on top of it once one is. */
  let unsavedPatch: Partial<Prefs> = {};
  let prefsSyncing = false;
  let prefsAgain = false;
  let prefsError: string | null = null;
  let prefsTimer: ReturnType<typeof setTimeout> | undefined;
  let overlay: Overlay = {};
  /** Marks this store wrote into chats' metadata, until the hosts report them (see metadataMarks). */
  const marksWritten = new Map<string, StampedMarks>();
  /** Hosts that refused chat metadata (before Paseo 0.19): their chats keep their marks in the documents only. */
  const marksUnsupported = new Set<string>();
  /** serverId -> that host's copy of the read marks, as last read or written. */
  const docs = new Map<string, { revision: string; entries: Overlay }>();
  const docErrors = new Map<string, string>();
  /** Hosts that refused the settings because they run an older Recent Chats (serverIds). */
  const outdated = new Set<string>();
  let hostColors: Record<string, string> = {};
  let pendingOps: OverlayOp[] = [];
  /** The batch being written; still shown as applied until the write is done. */
  let inFlight: OverlayOp[] = [];
  let flushing = false;
  let reading = false;
  let readAgain = false;
  /** Counts saved writes, so a read that a write overtook does not bring back older copies. */
  let saves = 0;
  let started = false;
  let consumers = 0;
  let reconcileTimer: ReturnType<typeof setInterval> | undefined;
  let overlayTimer: ReturnType<typeof setInterval> | undefined;
  let prefsRefreshTimer: ReturnType<typeof setInterval> | undefined;
  let recentTimer: ReturnType<typeof setInterval> | undefined;
  let recentSaveTimer: ReturnType<typeof setTimeout> | undefined;
  let stopRecentWatch: (() => void) | null = null;
  let recentSyncing = false;
  let recentAgain = false;
  let agentsRefreshTimer: ReturnType<typeof setInterval> | undefined;
  /** chat key -> its queue subscription's stop, and its number of queued messages (only when there are any). */
  const queueWatchers = new Map<string, () => void>();
  const queued = new Map<string, number>();
  let stopTimer: ReturnType<typeof setTimeout> | undefined;
  let emitTimer: ReturnType<typeof setTimeout> | undefined;
  let snapshot: StoreSnapshot = buildSnapshot();
  const unsubscribe = directory.subscribe((change, from) => {
    if (!started || from === origin) return;
    if (change !== "prefs") void readOverlay();
    if (change !== "overlay") void syncPrefs();
  });
  void ensureSelf();

  function buildSnapshot(): StoreSnapshot {
    const chats: ChatInput[] = [];
    const workspaces: WorkspaceInfo[] = [];
    const projects: ProjectInfo[] = [];
    let loading = false;
    const errors: string[] = [];
    // A host switched off in the filter stays hidden only while another online host is listed: with one host
    // left (another went offline, or the switch-off was synced from a device with more hosts) nothing could
    // switch it back on, because the host filter only shows with two or more hosts.
    // Online hosts in the user's order (hostOrder); hosts not in it keep Paseo's order after them.
    const rank = (id: string) => {
      const index = prefs.hostOrder.indexOf(id);
      return index < 0 ? Number.MAX_SAFE_INTEGER : index;
    };
    const online = hosts.filter((host) => host.status === "online").sort((a, b) => rank(a.serverId) - rank(b.serverId));
    const hiddenHosts = currentHiddenHosts();
    const hiddenOnline = online.filter((host) => hiddenHosts.includes(host.serverId));
    const hidden = (id: string) => hiddenOnline.length < online.length && hiddenHosts.includes(id);
    for (const host of hosts) {
      const reconnecting = host.status === "connecting" || host.status === "idle";
      if ((host.status !== "online" && !reconnecting) || hidden(host.serverId)) continue;
      const live = host.status === "online" ? hostData.get(host.serverId) : undefined;
      // Until a fresh load is complete, the last one stands in.
      const data = live && !live.loading ? live : (hostCache().get(host.serverId) ?? live);
      if (!data) {
        if (!reconnecting) loading = true;
        continue;
      }
      if (data.loading) loading = true;
      if (data.error) errors.push(`${host.label}: ${data.error}`);
      const names = new Map(
        data.workspaces.map((workspace) => [
          workspace.id,
          {
            project: workspace.projectDisplayName ?? NO_PROJECT,
            workspace: workspace.name,
            branch: workspace.gitRuntime?.currentBranch ?? "",
          },
        ]),
      );
      // Sub-agents are left out, except one that asks you something: it blocks its parent, so it shows under it.
      // The running ones that are left out are counted on their parent's row.
      const runningSubs = new Map<string, number>();
      for (const agent of data.agents) {
        if (isHelper(agent) || !isDelegated(agent.labels) || asksYou(agent) || agent.status !== "running" || agent.archivedAt) continue;
        const parent = agent.labels?.[PARENT_AGENT_LABEL]?.trim() ?? "";
        runningSubs.set(parent, (runningSubs.get(parent) ?? 0) + 1);
      }
      for (const agent of data.agents) {
        if (isHelper(agent) || (isDelegated(agent.labels) && !asksYou(agent))) continue;
        const chat = toChat(host, agent, names);
        const subs = runningSubs.get(agent.id);
        const waiting = queued.get(chatKey(host.serverId, agent.id));
        chats.push(subs || waiting ? { ...chat, ...(subs ? { runningSubAgents: subs } : null), ...(waiting ? { queued: waiting } : null) } : chat);
      }
      for (const workspace of data.workspaces) {
        if (workspace.internal || workspace.background) continue;
        workspaces.push({
          hostId: host.serverId,
          hostLabel: host.label,
          id: workspace.id,
          projectId: workspace.projectId,
          projectName: workspace.projectCustomName || (workspace.projectDisplayName ?? NO_PROJECT),
          treeProject: workspace.projectDisplayName ?? NO_PROJECT,
          title: workspace.title || workspace.name,
          kind: workspace.workspaceKind,
          branch: workspace.gitRuntime?.currentBranch ?? "",
          diff: workspace.diffStat ?? null,
          path: workspace.workspaceDirectory ?? workspace.projectRootPath ?? "",
          parentId: workspace.parentWorkspaceId ?? null,
        });
      }
      for (const project of data.projects) projects.push({ hostId: host.serverId, id: project.projectId, treeProject: project.projectDisplayName });
    }
    const label = (hostId: string) => hosts.find((host) => host.serverId === hostId)?.label ?? hostId;
    for (const [hostId, error] of hostErrors) errors.push(`${label(hostId)}: ${error}`);
    if (selfError) errors.push(`Read state: this host is not known yet: ${selfError}`);
    for (const [hostId, error] of docErrors) errors.push(`Read state: ${label(hostId)}: ${error}`);
    if (prefsError) errors.push(`Settings: ${prefsError}`);
    return {
      chats,
      workspaces,
      projects,
      overlay,
      prefs,
      hostCount: online.filter((host) => !hidden(host.serverId)).length,
      hosts: online.map((host) => ({
        id: host.serverId,
        label: host.label,
        hidden: hidden(host.serverId),
      })),
      storageHosts: [...docs.keys()].map(label),
      outdatedHosts: [...outdated].map(label),
      // This device's own reading wins; the synced copy fills in where it has none (phones).
      hostColors: { ...prefs.hostColorNames, ...hostColors },
      loading,
      errors,
    };
  }

  function emitNow() {
    if (emitTimer !== undefined) {
      clearTimeout(emitTimer);
      emitTimer = undefined;
    }
    snapshot = buildSnapshot();
    watchQueues();
    for (const listener of [...listeners]) listener();
  }

  /**
   * Queued messages live on the host from Paseo 0.19; each chat's queue is followed on its own. Only chats
   * that can have one are followed (running, or active within QUEUE_WINDOW_MS, the newest QUEUE_MAX per host),
   * only while the store runs and the app is in front.
   */
  function watchQueues() {
    const wanted = new Map<string, { hostId: string; agentId: string }>();
    if (started && appActive()) {
      const now = Date.now();
      const perHost = new Map<string, number>();
      const candidates = snapshot.chats
        .filter((chat) => chat.status === "running" || now - chat.updatedAt < QUEUE_WINDOW_MS)
        .sort((a, b) => b.updatedAt - a.updatedAt);
      for (const chat of candidates) {
        const count = perHost.get(chat.hostId) ?? 0;
        if (count >= QUEUE_MAX) continue;
        perHost.set(chat.hostId, count + 1);
        wanted.set(chatKey(chat.hostId, chat.agentId), { hostId: chat.hostId, agentId: chat.agentId });
      }
    }
    for (const [key, stop] of queueWatchers) {
      if (wanted.has(key)) continue;
      stop();
      queueWatchers.delete(key);
      if (queued.delete(key)) scheduleEmit();
    }
    for (const [key, { hostId, agentId }] of wanted) {
      if (queueWatchers.has(key)) continue;
      try {
        const queue = (hostApi(hostId).agents.ref(agentId) as { queue?: Partial<PaseoApiQueue> }).queue;
        // A host or app before 0.19 has no queue to follow.
        if (typeof queue?.subscribe !== "function") {
          queueWatchers.set(key, () => {});
          continue;
        }
        queueWatchers.set(
          key,
          queue.subscribe(
            (state) => {
              const count = state.items.length;
              if ((queued.get(key) ?? 0) === count) return;
              if (count) queued.set(key, count);
              else queued.delete(key);
              scheduleEmit();
            },
            { onError: () => {} },
          ),
        );
      } catch {
        queueWatchers.set(key, () => {});
      }
    }
  }

  function scheduleEmit() {
    if (!emitTimer) emitTimer = setTimeout(emitNow, EMIT_DELAY_MS);
  }

  // The host filter lives on this device (host-filter.ts); a change there, from any host's copy, re-lists.
  const stopHiddenHosts = subscribeHiddenHosts(emitNow);

  // Back in front: read everything again at once (the timers were off), and start the timers again.
  const stopAppState = onAppActiveChange((active) => {
    if (!started) return;
    if (!active) {
      stopTimers();
      watchQueues();
      return;
    }
    reconcile();
    for (const entry of observers.values()) void entry.observer.refresh();
    startTimers();
  });

  function observeHost(hostId: string) {
    try {
      const api = getPaseoClient(hostId);
      const existing = observers.get(hostId);
      // A host whose subscription failed is started again on the next reconcile.
      if (existing?.api === api && !hostData.get(hostId)?.error) return;
      existing?.observer.stop();
      const observer = createHostObserver(api, (data) => {
        if (observers.get(hostId)?.observer !== observer) return;
        hostData.set(hostId, data);
        // Marks in the chats' metadata come with the agents.
        overlay = applyPending(stored());
        if (!data.loading && !data.error) hostCache().set(hostId, data);
        scheduleEmit();
      });
      observers.set(hostId, { api, observer });
      hostErrors.delete(hostId);
      observer.start();
    } catch (error) {
      hostErrors.set(hostId, error instanceof Error ? error.message : String(error));
    }
  }

  function reconcile() {
    hostColors = readHostColorNames();
    // Colours read here are shared through the synced settings, for phones that cannot read them.
    const known = prefs.hostColorNames;
    if (Object.entries(hostColors).some(([id, name]) => known[id] !== name)) updatePrefs({ hostColorNames: { ...known, ...hostColors } });
    for (const [hostId, entry] of observers) {
      if (!hosts.some((host) => host.serverId === hostId && host.status === "online")) {
        entry.observer.stop();
        observers.delete(hostId);
        hostData.delete(hostId);
      }
    }
    for (const host of hosts) {
      if (host.status === "online") observeHost(host.serverId);
      else hostErrors.delete(host.serverId);
    }
    if (!selfId) void ensureSelf();
    else if (!prefsLoaded) void syncPrefs();
    emitNow();
  }

  /** Learns this host's serverId and offers this host's settings to the other plugin copies. */
  async function ensureSelf(): Promise<void> {
    if (selfId || resolving) return;
    resolving = true;
    try {
      const id = await resolveSelf();
      selfId = id;
      selfError = null;
      unregister = directory.register({ serverId: id, rpc });
      void flush();
      if (started) {
        void readOverlay();
        void syncPrefs();
        void syncRecent();
      }
    } catch (error) {
      selfError = message(error);
    } finally {
      resolving = false;
    }
    emitNow();
  }

  /** This host and every online host whose plugin copy is loaded in this app. */
  function reachablePeers(): Peer[] {
    return directory
      .list()
      .filter((peer) => peer.serverId === selfId || hosts.some((host) => host.serverId === peer.serverId && host.status === "online"));
  }

  /** A chat's marks live on the chat's own host; on this host while that one cannot be reached. */
  function targetOf(key: string): string | null {
    const owner = keyHost(key);
    return reachablePeers().some((peer) => peer.serverId === owner) ? owner : selfId;
  }

  /** Keys of hosts whose chats are not loaded are kept; vanished chats on loaded hosts are pruned. */
  function liveKeys(candidate: Overlay): ReadonlySet<string> {
    const live = new Set<string>();
    const settled = new Set<string>();
    for (const [hostId, data] of hostData) {
      if (data.loading || data.error) continue;
      settled.add(hostId);
      for (const agent of data.agents) live.add(chatKey(hostId, agent.id));
    }
    for (const key of Object.keys(candidate)) {
      if (!settled.has(keyHost(key))) live.add(key);
    }
    return live;
  }

  /**
   * Marks in the chats' own metadata (chat-marks.ts), newest of what the hosts report and what this store
   * wrote (a write shows before the host's update arrives).
   */
  function metadataMarks(): Map<string, StampedMarks> {
    const marks = new Map<string, StampedMarks>();
    for (const [hostId, data] of hostData) {
      for (const agent of data.agents) {
        const found = readMarks((agent as { metadata?: unknown }).metadata);
        if (found) marks.set(chatKey(hostId, agent.id), found);
      }
    }
    for (const [key, written] of marksWritten) {
      const reported = marks.get(key);
      if (!reported || written.at > reported.at) marks.set(key, written);
    }
    return marks;
  }

  const stored = (): Overlay => withMarks(mergeOverlays([...docs.values()].map((doc) => doc.entries)), metadataMarks());

  /** The agent handle that can store this chat's marks, or null (an app or host before Paseo 0.19). */
  function marksHandle(key: string): { setMetadata(patch: Record<string, unknown>): Promise<void> } | null {
    const hostId = keyHost(key);
    if (marksUnsupported.has(hostId)) return null;
    try {
      const handle = hostApi(hostId).agents.ref(key.slice(key.indexOf(":") + 1)) as { setMetadata?: unknown };
      return typeof handle.setMetadata === "function" ? (handle as { setMetadata(patch: Record<string, unknown>): Promise<void> }) : null;
    } catch {
      return null;
    }
  }

  /**
   * Writes the marks of `keys` into each chat's metadata, next to the documents (older copies of the plugin
   * still read those). A host that refuses metadata (before 0.19) is left to the documents from then on.
   * Marks move into a chat's metadata with its next change, not all at once: a metadata write also moves the
   * chat's updatedAt, which Paseo's own sidebar may sort by. For the same reason nothing is written when the
   * marks did not change.
   */
  async function writeMarks(keys: readonly string[], after: Overlay): Promise<void> {
    const now = Date.now();
    await Promise.all(
      keys.map(async (key) => {
        const handle = marksHandle(key);
        if (!handle) return;
        const marks = stampMarks(after[key], now);
        const current = metadataMarks().get(key);
        if (current && sameMarks(current, marks)) return;
        marksWritten.set(key, marks);
        try {
          await handle.setMetadata({ [MARKS_KEY]: marks });
        } catch (error) {
          if (/metadata/i.test(message(error))) marksUnsupported.add(keyHost(key));
          marksWritten.delete(key);
        }
      }),
    );
  }

  const applyPending = (base: Overlay): Overlay =>
    [...inFlight, ...pendingOps].reduce((current, op) => op.apply(current), base);

  async function readDoc(peer: Peer): Promise<void> {
    const result = await fetchDoc(peer);
    if (typeof result === "string") docErrors.set(peer.serverId, result);
    else {
      docs.set(peer.serverId, result);
      docErrors.delete(peer.serverId);
    }
  }

  async function fetchDoc(peer: Peer): Promise<{ revision: string; entries: Overlay } | string> {
    try {
      const result = await peer.rpc(overlayContracts.read, {});
      if (result.status !== "ready") return result.error;
      return { revision: result.revision, entries: overlaySettings.schema.parse(result.values).entries };
    } catch (error) {
      return message(error);
    }
  }

  /** Reads every reachable host's copy. While a write is under way the periodic read waits. */
  async function readOverlay(): Promise<void> {
    if (!selfId) return;
    // One read at a time: an overlapping read with an older list of hosts would drop newer copies.
    if (reading) {
      readAgain = true;
      return;
    }
    reading = true;
    try {
      do {
        readAgain = false;
        await readOverlayOnce();
      } while (readAgain);
    } finally {
      reading = false;
    }
  }

  async function readOverlayOnce(): Promise<void> {
    if (flushing) return;
    const peers = reachablePeers();
    const before = saves;
    const results = await Promise.all(peers.map(fetchDoc));
    // A write finished meanwhile and left newer copies than these reads: read again.
    if (saves !== before) {
      readAgain = true;
      return;
    }
    if (flushing) return;
    peers.forEach((peer, index) => {
      const result = results[index];
      if (typeof result === "string") docErrors.set(peer.serverId, result);
      else if (result) {
        docs.set(peer.serverId, result);
        docErrors.delete(peer.serverId);
      }
    });
    for (const hostId of [...docs.keys(), ...docErrors.keys()]) {
      if (!peers.some((peer) => peer.serverId === hostId)) {
        docs.delete(hostId);
        docErrors.delete(hostId);
      }
    }
    overlay = applyPending(stored());
    emitNow();
    // Marks kept on another host than the chat's own (left from an outage, or from before marks moved
    // to the chat's host) move to the chat's host now that both are reachable.
    const strays = [...docs].flatMap(([hostId, doc]) =>
      Object.keys(doc.entries).filter((key) => keyHost(key) !== hostId && docs.has(keyHost(key))),
    );
    if (strays.length) mutate({ keys: strays, apply: (current) => current });
  }

  /**
   * Writes the batch's keys into one host's copy: the merged state for keys that live there, removal for
   * keys that live elsewhere. Retries on a revision conflict. False when the copy could not be saved.
   */
  async function writeDoc(hostId: string, batch: readonly OverlayOp[], keys: readonly string[]): Promise<boolean> {
    const peer = directory.get(hostId);
    if (!peer) {
      docErrors.set(hostId, "not reachable");
      return false;
    }
    try {
      for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
        if (!docs.has(hostId)) await readDoc(peer);
        const doc = docs.get(hostId);
        if (!doc) return false;
        const after = batch.reduce((current, op) => op.apply(current), stored());
        const next: Record<string, OverlayEntry> = { ...doc.entries };
        for (const key of keys) {
          const entry = after[key];
          if (entry && targetOf(key) === hostId) next[key] = entry;
          else delete next[key];
        }
        const values = { entries: { ...pruneOverlay(next, liveKeys(next), Date.now()) } };
        const result = await peer.rpc(overlayContracts.write, { revision: doc.revision, values });
        if (result.status === "saved") {
          docs.set(hostId, { revision: result.revision, entries: overlaySettings.schema.parse(result.values).entries });
          docErrors.delete(hostId);
          saves += 1;
          return true;
        }
        if (result.status === "invalid") {
          docErrors.set(hostId, result.error);
          return false;
        }
        docs.delete(hostId); // conflict: another client saved first; read its copy and write again
      }
      docErrors.set(hostId, "could not save");
    } catch (error) {
      docErrors.set(hostId, message(error));
      docs.delete(hostId);
    }
    return false;
  }

  async function flush(): Promise<void> {
    if (flushing || !selfId) return;
    flushing = true;
    try {
      while (pendingOps.length) {
        const batch = pendingOps;
        inFlight = batch;
        pendingOps = [];
        const keys = [...new Set(batch.flatMap((op) => op.keys))];
        const owners = new Set(keys.flatMap((key) => targetOf(key) ?? []));
        // Copies of these chats on other hosts are removed only once the chats' own hosts have saved them.
        const holders = [...docs]
          .filter(([hostId, doc]) => !owners.has(hostId) && keys.some((key) => key in doc.entries))
          .map(([hostId]) => hostId);
        let saved = true;
        await writeMarks(keys, batch.reduce((current, op) => op.apply(current), stored()));
        for (const hostId of owners) saved = (await writeDoc(hostId, batch, keys)) && saved;
        if (saved) for (const hostId of holders) await writeDoc(hostId, batch, keys);
        inFlight = [];
        // A batch that could not be saved stays visible until the next read shows what the hosts hold.
        overlay = applyPending(saved ? stored() : batch.reduce((current, op) => op.apply(current), stored()));
        emitNow();
        directory.notify("overlay", origin);
      }
    } finally {
      flushing = false;
    }
  }

  function mutate(op: OverlayOp) {
    pendingOps.push(op);
    overlay = op.apply(overlay);
    emitNow();
    void flush();
  }

  interface PrefsCopy {
    peer: Peer;
    revision: string;
    /** Null when the stored copy is invalid: it is only overwritten once the user changes a setting. */
    prefs: Prefs | null;
  }

  async function readPrefsCopy(peer: Peer): Promise<PrefsCopy | string> {
    try {
      const result = await peer.rpc(prefsContracts.read, {});
      if (result.status !== "ready") return { peer, revision: result.revision, prefs: null };
      const parsed = prefsSettings.schema.safeParse(result.values);
      return { peer, revision: result.revision, prefs: parsed.success ? withNormalizedLayout(parsed.data) : null };
    } catch (error) {
      return message(error);
    }
  }

  /**
   * Brings the view settings and every reachable host's copy to the newest version. The first time, it
   * settles on one copy: the newest changed one, else this device's copy from before settings moved to
   * the hosts, else this host's copy.
   */
  async function syncPrefsOnce(): Promise<void> {
    const results = await Promise.all(reachablePeers().map(readPrefsCopy));
    const copies = results.filter((result): result is PrefsCopy => typeof result !== "string");
    const failures = results.filter((result): result is string => typeof result === "string");
    if (!copies.length) {
      prefsError = failures[0] ?? null;
      return;
    }
    let newest: Prefs | null = null;
    for (const copy of copies) {
      if (copy.prefs && (!newest || copy.prefs.updatedAt > newest.updatedAt)) newest = copy.prefs;
    }
    const deviceRaw = readDevicePrefs();
    if (!prefsLoaded) {
      const device = parseStoredPrefs(deviceRaw);
      let base: Prefs;
      let stamp: number;
      if (device && (newest?.updatedAt ?? 0) <= SETTLED_STAMP) {
        base = device;
        stamp = Date.now();
      } else if (newest && newest.updatedAt > 0) {
        base = newest;
        stamp = newest.updatedAt;
      } else {
        base = copies.find((copy) => copy.peer.serverId === selfId)?.prefs ?? newest ?? DEFAULT_PREFS;
        stamp = SETTLED_STAMP;
      }
      if (prefsEdited) stamp = Date.now();
      prefs = withNormalizedLayout({ ...base, ...unsavedPatch, updatedAt: stamp });
      unsavedPatch = {};
      prefsLoaded = true;
    } else if (newest && newest.updatedAt > prefs.updatedAt) {
      prefs = newest;
    }
    // A host that refuses the settings runs an older Recent Chats that does not know a newer option
    // (a new row item, say). Not an error: it keeps its previous settings until it has updated.
    const error: string | null = failures[0] ?? null;
    let wrote = false;
    for (const copy of copies) {
      if (copy.prefs ? copy.prefs.updatedAt === prefs.updatedAt : !prefsEdited) continue;
      const result = await copy.peer.rpc(prefsContracts.write, { revision: copy.revision, values: { ...prefs } });
      if (result.status === "saved") {
        wrote = true;
        outdated.delete(copy.peer.serverId);
      } else if (result.status === "conflict") prefsAgain = true;
      else nudgeOutdated(copy.peer);
    }
    prefsError = error;
    // The hosts hold the settings now; the copy earlier versions kept on this device is no longer needed.
    if (deviceRaw !== null && !error) clearDevicePrefs();
    if (wrote) directory.notify("prefs", origin);
  }

  /**
   * Merges every reachable host's copy of the recent chats into this device's history, then writes the result
   * to each copy that differs. Hosts on a Recent Chats without the copy are skipped.
   */
  async function syncRecentOnce(): Promise<void> {
    const copies = await Promise.all(
      reachablePeers().map(async (peer) => {
        try {
          const result = await peer.rpc(recentContracts.read, {});
          if (result.status !== "ready") return null;
          const parsed = recentSettings.schema.safeParse(result.values);
          return { peer, revision: result.revision, entries: parsed.success ? parsed.data.entries : [] };
        } catch {
          return null;
        }
      }),
    );
    for (const copy of copies) if (copy) mergeIntoHistory(copy.entries);
    const mine = stampedEntries(currentHistory());
    for (const copy of copies) {
      if (!copy || sameEntries(copy.entries, mine)) continue;
      try {
        const result = await copy.peer.rpc(recentContracts.write, { revision: copy.revision, values: { entries: mine } });
        // Another device saved first: read its copy and merge again.
        if (result.status === "conflict") recentAgain = true;
      } catch {
        // Unreachable for now: the next round writes it.
      }
    }
  }

  async function syncRecent(): Promise<void> {
    if (!selfId || (globalThis as Record<string, unknown>)[RECENT_SYNC_KEY] !== origin) return;
    if (recentSyncing) {
      recentAgain = true;
      return;
    }
    recentSyncing = true;
    try {
      do {
        recentAgain = false;
        await syncRecentOnce();
      } while (recentAgain);
    } finally {
      recentSyncing = false;
    }
  }

  /** This store keeps the recent chats in step while no other store in the app does. */
  function startRecentSync() {
    const holder = globalThis as unknown as Record<string, object | undefined>;
    if (holder[RECENT_SYNC_KEY] && holder[RECENT_SYNC_KEY] !== origin) return;
    holder[RECENT_SYNC_KEY] = origin;
    recentTimer = setInterval(() => void syncRecent(), RECENT_REFRESH_MS);
    stopRecentWatch = subscribeHistory(() => {
      if (recentSaveTimer !== undefined) clearTimeout(recentSaveTimer);
      recentSaveTimer = setTimeout(() => void syncRecent(), RECENT_SAVE_DELAY_MS);
    });
    void syncRecent();
  }

  function stopRecentSync() {
    const holder = globalThis as unknown as Record<string, object | undefined>;
    if (holder[RECENT_SYNC_KEY] === origin) delete holder[RECENT_SYNC_KEY];
    if (recentTimer !== undefined) {
      clearInterval(recentTimer);
      recentTimer = undefined;
    }
    if (recentSaveTimer !== undefined) {
      clearTimeout(recentSaveTimer);
      recentSaveTimer = undefined;
    }
    stopRecentWatch?.();
    stopRecentWatch = null;
  }

  /** Asks a host that runs an older Recent Chats to update itself, once per app session. */
  function nudgeOutdated(peer: Peer) {
    if (outdated.has(peer.serverId)) return;
    outdated.add(peer.serverId);
    emitNow();
    void peer.rpc(checkForUpdate, {}).catch(() => {
      // Too old for "check now": its own scheduled check, or `paseo plugin update`, brings it up to date.
    });
  }

  async function syncPrefs(): Promise<void> {
    if (!selfId) return;
    if (prefsSyncing) {
      prefsAgain = true;
      return;
    }
    prefsSyncing = true;
    try {
      do {
        prefsAgain = false;
        try {
          await syncPrefsOnce();
        } catch (error) {
          prefsError = message(error);
        }
        emitNow();
      } while (prefsAgain);
    } finally {
      prefsSyncing = false;
    }
    await publishLatestVersion();
  }

  /**
   * Records the newest version installed on any reachable host in the synced settings. Each host's
   * plugin watches that value and updates itself when it is newer than its own. Hosts on an older
   * version of this plugin do not answer and are skipped.
   */
  async function publishLatestVersion(): Promise<void> {
    if (!prefsLoaded) return;
    const versions = await Promise.all(
      reachablePeers().map((peer) => peer.rpc(installedVersionRpc, {}).catch(() => null)),
    );
    let newest = prefs.latestVersion;
    for (const version of versions) {
      if (version && version.installedAt > (newest?.installedAt ?? 0)) newest = version;
    }
    if (newest && newest !== prefs.latestVersion) updatePrefs({ latestVersion: newest });
  }

  function updatePrefs(patch: Partial<Prefs>) {
    prefsEdited = true;
    if (!prefsLoaded) unsavedPatch = { ...unsavedPatch, ...patch };
    prefs = withNormalizedLayout({ ...prefs, ...patch, updatedAt: Date.now() });
    if (prefsTimer !== undefined) clearTimeout(prefsTimer); // React Native's clearTimeout type rejects undefined
    prefsTimer = setTimeout(() => void syncPrefs(), PREFS_SAVE_DELAY_MS);
    emitNow();
  }

  function start() {
    started = true;
    reconcile();
    startTimers();
  }

  /**
   * The timers that read the hosts again. They run only while the app is in front: a phone keeps the plugin
   * loaded in the background, where these reads would cost battery for a list nobody sees.
   */
  function startTimers() {
    if (reconcileTimer !== undefined || !appActive()) return;
    reconcileTimer = setInterval(reconcile, RECONCILE_MS);
    overlayTimer = setInterval(() => void readOverlay(), OVERLAY_REFRESH_MS);
    prefsRefreshTimer = setInterval(() => void syncPrefs(), PREFS_REFRESH_MS);
    agentsRefreshTimer = setInterval(() => {
      for (const entry of observers.values()) void entry.observer.refresh();
    }, AGENTS_REFRESH_MS);
    void readOverlay();
    void syncPrefs();
    startRecentSync();
  }

  function stopTimers() {
    stopRecentSync();
    if (reconcileTimer !== undefined) {
      clearInterval(reconcileTimer);
      reconcileTimer = undefined;
    }
    if (overlayTimer !== undefined) {
      clearInterval(overlayTimer);
      overlayTimer = undefined;
    }
    if (prefsRefreshTimer !== undefined) {
      clearInterval(prefsRefreshTimer);
      prefsRefreshTimer = undefined;
    }
    if (agentsRefreshTimer !== undefined) {
      clearInterval(agentsRefreshTimer);
      agentsRefreshTimer = undefined;
    }
  }

  function stop() {
    stopTimers();
    for (const entry of observers.values()) entry.observer.stop();
    for (const stopWatching of queueWatchers.values()) stopWatching();
    queueWatchers.clear();
    queued.clear();
    observers.clear();
    hostData.clear();
    started = false;
  }

  function isChatGone(key: string): boolean {
    const data = hostData.get(keyHost(key));
    if (!data || data.loading || data.error) return false;
    const agentId = key.slice(key.indexOf(":") + 1);
    return !data.agents.some((agent) => agent.id === agentId);
  }

  return {
    isChatGone,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    retain() {
      if (stopTimer !== undefined) {
        clearTimeout(stopTimer);
        stopTimer = undefined;
      }
      // Re-retained inside the grace period: the observers and timers are still running.
      if (++consumers === 1 && !started) start();
      let released = false;
      return () => {
        if (released) return;
        released = true;
        if (--consumers === 0) stopTimer = setTimeout(stop, STOP_GRACE_MS);
      };
    },
    setHosts(next) {
      const same =
        next.length === hosts.length &&
        next.every((host, i) => {
          const old = hosts[i];
          return old && old.serverId === host.serverId && old.status === host.status && old.label === host.label;
        });
      if (same) return;
      hosts = next;
      if (consumers === 0) {
        emitNow();
        return;
      }
      reconcile();
      // Which hosts' copies are reachable may have changed.
      void readOverlay();
      void syncPrefs();
    },
    markRead: (keys) => mutate({ keys, apply: (current) => markRead(current, keys, Date.now()) }),
    markUnread: (key) => mutate({ keys: [key], apply: (current) => markUnread(current, key, Date.now()) }),
    keepUnread: (key, at) => mutate({ keys: [key], apply: (current) => keepUnread(current, key, at) }),
    remindLater: (key, at) => mutate({ keys: [key], apply: (current) => remindLater(current, key, at, Date.now()) }),
    cancelReminder: (key) => mutate({ keys: [key], apply: (current) => cancelReminder(current, key) }),
    setHidden: (key, hidden) => mutate({ keys: [key], apply: (current) => setHidden(current, key, hidden, Date.now()) }),
    setPinned: (key, pinned) =>
      mutate({ keys: [key], apply: (current) => (pinned ? pinChat(current, key, Date.now()) : unpinChat(current, key)) }),
    updatePrefs,
    toggleHost: (hostId) =>
      setHiddenHosts(toggleHiddenHost(currentHiddenHosts(), hostId, hosts.map((host) => host.serverId))),
    showOnlyHost: (hostId) => setHiddenHosts(hosts.map((host) => host.serverId).filter((id) => id !== hostId)),
    showAllHosts: () => setHiddenHosts([]),
    toggleSort: (section) =>
      updatePrefs({ sectionSort: { ...prefs.sectionSort, [section]: prefs.sectionSort[section] === "oldest" ? "newest" : "oldest" } }),
    async renameChat(key, title) {
      const peer = directory.get(keyHost(key));
      // Only that host's plugin can rename its chat; an older version there has no rename yet.
      if (!peer) throw new Error("That chat's host does not run a current Recent Chats.");
      await peer.rpc(renameChat, { agentId: key.slice(key.indexOf(":") + 1), title });
    },
    async renameWorkspace(hostId, workspaceId, title) {
      const peer = directory.get(hostId);
      if (!peer) throw new Error("That workspace's host does not run a current Recent Chats.");
      await peer.rpc(renameWorkspace, { workspaceId, title });
    },
    async archiveChat(key) {
      await hostApi(keyHost(key)).agents.ref(key.slice(key.indexOf(":") + 1)).archive();
    },
    async archiveWorkspace(hostId, workspaceId) {
      await hostApi(hostId).workspaces.ref(workspaceId).archive();
    },
    async reloadChat(key) {
      await hostApi(keyHost(key)).agents.ref(key.slice(key.indexOf(":") + 1)).reload();
    },
    async sendToChat(key, text) {
      await hostApi(keyHost(key)).agents.ref(key.slice(key.indexOf(":") + 1)).send(text, { activeTurnBehavior: "queue" });
    },
    diagnostics() {
      return {
        selfId,
        selfError,
        hosts: hosts.map((host) => {
          const data = hostData.get(host.serverId);
          return {
            serverId: host.serverId,
            label: host.label,
            status: host.status,
            switchedOff: currentHiddenHosts().includes(host.serverId),
            data: data
              ? {
                  loading: data.loading,
                  error: data.error,
                  agents: data.agents.length,
                  subAgents: data.agents.filter((agent) => isDelegated(agent.labels)).length,
                  archived: data.agents.filter((agent) => agent.archivedAt).length,
                  workspaces: data.workspaces.length,
                  projects: data.projects.length,
                }
              : null,
            observerError: hostErrors.get(host.serverId) ?? null,
            settingsError: docErrors.get(host.serverId) ?? null,
            settingsStored: docs.has(host.serverId),
            outdated: outdated.has(host.serverId),
          };
        }),
        // Counts only: the keys carry project names.
        prefs: { ...prefs, treeStyles: Object.keys(prefs.treeStyles).length },
        prefsLoaded,
        prefsError,
        snapshot: {
          chats: snapshot.chats.length,
          workspaces: snapshot.workspaces.length,
          hostCount: snapshot.hostCount,
          loading: snapshot.loading,
          errors: snapshot.errors,
          overlayEntries: Object.keys(overlay).length,
        },
      };
    },
    async checkForUpdates() {
      const label = (hostId: string) => hosts.find((host) => host.serverId === hostId)?.label ?? hostId;
      return Promise.all(
        reachablePeers().map(async (peer) => {
          try {
            const { result } = await peer.rpc(checkForUpdate, {});
            return { host: label(peer.serverId), result, failed: false };
          } catch (error) {
            return { host: label(peer.serverId), result: message(error), failed: true };
          }
        }),
      );
    },
    async respondToPermission(key, requestId, response) {
      await hostApi(keyHost(key)).agents.ref(key.slice(key.indexOf(":") + 1)).respondToPermission({ requestId, response });
    },
    async catchUp(key) {
      const hostId = keyHost(key);
      const model = prefs.catchUpModels[hostId];
      if (!model) {
        const label = hosts.find((host) => host.serverId === hostId)?.label ?? hostId;
        throw new Error(`Pick a catch-up model for ${label} in Settings`);
      }
      // The chat's own host writes it, so the result arrives even when this device sleeps meanwhile.
      const peer = directory.get(hostId);
      if (!peer) throw new Error("That chat's host does not run a current Recent Chats.");
      return peer.rpc(catchUpRpc, { agentId: key.slice(key.indexOf(":") + 1), model });
    },
    setCatchUpModel(hostId, model) {
      const { [hostId]: _previous, ...others } = prefs.catchUpModels;
      updatePrefs({ catchUpModels: model ? { ...others, [hostId]: model } : others });
    },
    async listModels(hostId) {
      const providers = (hostApi(hostId) as Partial<PaseoApi>).providers;
      if (typeof providers?.snapshot !== "function") throw new Error("That host's Paseo cannot list its models; update Paseo there.");
      let entries = snapshotEntries(await providers.snapshot());
      // Paseo discovers providers lazily: wait for the ones still loading, once.
      if (entries.some((entry) => entry.enabled !== false && entry.status === "loading") && typeof providers.waitForReady === "function") {
        entries = snapshotEntries(await providers.waitForReady({ timeoutMs: PROVIDERS_READY_MS }));
      }
      return entries
        .filter((entry) => entry.enabled !== false && entry.status === "ready")
        .map((entry) => ({
          provider: entry.provider,
          label: entry.label ?? entry.provider,
          models: (entry.models ?? [])
            .filter((model) => model.isSelectable !== false)
            .map((model) => ({ id: `${entry.provider}/${model.id}`, label: model.label })),
        }))
        .filter((entry) => entry.models.length > 0);
    },
    dispose() {
      stopHiddenHosts();
      stopAppState();
      if (stopTimer !== undefined) {
        clearTimeout(stopTimer);
        stopTimer = undefined;
      }
      if (emitTimer !== undefined) {
        clearTimeout(emitTimer);
        emitTimer = undefined;
      }
      if (prefsTimer !== undefined) {
        clearTimeout(prefsTimer);
        prefsTimer = undefined;
      }
      stop();
      unsubscribe();
      unregister?.();
      listeners.clear();
    },
  };
}

interface ProviderEntry {
  provider: string;
  label?: string;
  enabled?: boolean;
  status: string;
  models?: readonly { id: string; label: string; isSelectable?: boolean }[];
}

/**
 * The provider entries of a snapshot. Hosts may answer with a compact snapshot: `entries` is then empty and
 * the data is in `compactSnapshot` (its models point into shared thinking sets, which are not needed here).
 */
function snapshotEntries(payload: { entries?: readonly ProviderEntry[]; compactSnapshot?: { entries: readonly ProviderEntry[] } | null }): readonly ProviderEntry[] {
  return payload.compactSnapshot?.entries ?? payload.entries ?? [];
}
