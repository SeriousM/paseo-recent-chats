// Follows one host's agents and workspaces through owned subscriptions.
// Pattern from the Workspace Navigator plugin: paginate the snapshot, buffer live updates
// while a snapshot loads, replace state on every reconnect snapshot. No classes (Hermes).
import type {
  OwnedSubscription,
  PaseoAgent,
  PaseoAgentListResult,
  PaseoApi,
  PaseoProject,
  PaseoWorkspace,
  PaseoWorkspaceListResult,
  SessionOutboundMessage,
} from "./paseo-types";

const PAGE_SIZE = 200;
/** How many of the most recently updated chats a refresh reads again (see `refresh`). */
const REFRESH_SIZE = 50;
const MAX_PAGES = 100;

export interface HostData {
  agents: PaseoAgent[];
  workspaces: PaseoWorkspace[];
  /** Every project the host knows, also those without a workspace. Empty where the app has no project list. */
  projects: PaseoProject[];
  loading: boolean;
  error: string | null;
}

export interface HostObserver {
  start(): void;
  /**
   * Reads the most recently updated chats again and takes the newer ones. A live subscription can stop
   * delivering without an error (a relay or a phone's connection that went quiet), which left chats with
   * their state and age from hours before.
   */
  refresh(): Promise<void>;
  stop(): void;
}

/**
 * What the lists read from a chat. A running chat sends updates many times a second (its token counts, its
 * updatedAt); one that changes none of this is kept without redrawing the lists. updatedAt is left out on
 * purpose: it moves with every update, and the lists use it only as a fallback time.
 */
export function agentSignature(agent: PaseoAgent): string {
  const extra = agent as { metadata?: unknown; labels?: unknown };
  return JSON.stringify([
    agent.title,
    agent.status,
    agent.activeTurn?.startedAt ?? null,
    agent.lastUserMessageAt,
    agent.requiresAttention ?? null,
    agent.attentionReason ?? null,
    agent.attentionTimestamp ?? null,
    // Ids, not just the count: the lists show the first request itself (its buttons and questions).
    agent.pendingPermissions?.map((request) => request.id) ?? [],
    agent.lastError ?? null,
    agent.archivedAt ?? null,
    agent.workspaceId ?? null,
    agent.cwd,
    agent.model,
    agent.provider,
    extra.labels ?? null,
    extra.metadata ?? null,
  ]);
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function createHostObserver(api: PaseoApi, publish: (data: HostData) => void): HostObserver {
  let stopped = false;
  let cleanups: (() => void)[] = [];
  const refreshers: (() => Promise<void>)[] = [];
  let agents = new Map<string, PaseoAgent>();
  let workspaces = new Map<string, PaseoWorkspace>();
  let projects = new Map<string, PaseoProject>();
  const pending = new Set(["agents", "workspaces"]);
  const failures = new Map<string, string>();

  function emit() {
    if (stopped) return;
    publish({
      agents: [...agents.values()],
      workspaces: [...workspaces.values()],
      projects: [...projects.values()],
      loading: pending.size > 0,
      error: failures.size ? [...failures.values()].join("; ") : null,
    });
  }

  function fail(name: string, error: unknown) {
    pending.delete(name);
    failures.set(name, `${name}: ${message(error)}`);
    emit();
  }

  function track(subscription: Pick<OwnedSubscription<unknown>, "release">) {
    const release = () => {
      void subscription.release().catch(() => {});
    };
    if (stopped) release();
    else cleanups.push(release);
  }

  async function startDirectory<
    T,
    Result extends { pageInfo: { nextCursor: string | null; hasMore: boolean } },
  >(options: {
    name: string;
    list(): Promise<Result & { subscription: OwnedSubscription<Result> }>;
    page(cursor: string): Promise<Result>;
    entries(result: Result): T[];
    key(item: T): string;
    replace(items: Map<string, T>): void;
    /** Applies a live update; false when nothing the lists show changed (no redraw then). */
    update(event: SessionOutboundMessage, items: Map<string, T>): boolean | void;
    /** The newest items again, for `refresh`; with `newer`, which of two copies of an item to keep. */
    recent?(): Promise<Result>;
    newer?(fresh: T, held: T): boolean;
  }): Promise<void> {
    let generation = 0;
    let loading = false;
    let items = new Map<string, T>();
    let buffered: SessionOutboundMessage[] = [];
    const { recent, newer } = options;
    if (recent && newer) {
      refreshers.push(async () => {
        if (loading || stopped) return;
        const current = generation;
        const result = await recent();
        // A new snapshot meanwhile replaced the items; it is newer than this read.
        if (loading || stopped || current !== generation) return;
        let changed = false;
        for (const item of options.entries(result)) {
          const held = items.get(options.key(item));
          if (held && !newer(item, held)) continue;
          items.set(options.key(item), item);
          changed = true;
        }
        if (!changed) return;
        options.replace(items);
        emit();
      });
    }
    try {
      const first = await options.list();
      track(first.subscription);
      if (stopped) return;
      cleanups.push(
        first.subscription.subscribe({
          snapshot: (snapshot) => {
            const current = ++generation;
            loading = true;
            buffered = [];
            pending.add(options.name);
            void (async () => {
              const next = new Map(options.entries(snapshot).map((item) => [options.key(item), item]));
              let page: Result = snapshot;
              const seen = new Set<string>();
              for (let count = 1; page.pageInfo.hasMore; count++) {
                const cursor = page.pageInfo.nextCursor;
                if (!cursor || seen.has(cursor) || count >= MAX_PAGES)
                  throw new Error(`${options.name}: directory is incomplete`);
                seen.add(cursor);
                page = await options.page(cursor);
                if (stopped || current !== generation) return;
                for (const item of options.entries(page)) next.set(options.key(item), item);
              }
              if (stopped || current !== generation) return;
              for (const event of buffered) options.update(event, next);
              buffered = [];
              loading = false;
              items = next;
              options.replace(items);
              pending.delete(options.name);
              failures.delete(options.name);
              emit();
            })().catch((error) => {
              if (stopped || current !== generation) return;
              loading = false;
              buffered = [];
              fail(options.name, error);
            });
          },
          update: (event) => {
            if (loading) buffered.push(event);
            else {
              const changed = options.update(event, items);
              options.replace(items);
              if (changed !== false) emit();
            }
          },
          error: (error) => fail(options.name, error),
        }),
      );
    } catch (error) {
      fail(options.name, error);
    }
  }

  /** The project list: read once, then kept current from project updates. Optional: older apps lack it. */
  async function startProjects(): Promise<void> {
    const actions = (api as Partial<PaseoApi>).projects;
    if (typeof actions?.list !== "function" || typeof actions.subscribe !== "function") return;
    cleanups.push(
      actions.subscribe((update) => {
        if (update.kind === "upsert") projects.set(update.project.projectId, update.project);
        else projects.delete(update.projectId);
        emit();
      }),
    );
    try {
      const result = await actions.list();
      if (stopped) return;
      projects = new Map(result.projects.map((project) => [project.projectId, project]));
      emit();
    } catch (error) {
      // Without the list only projects that have a workspace show; chats are unaffected.
      console.warn(`Recent Chats: project list failed: ${message(error)}`);
    }
  }

  return {
    start() {
      void startProjects();
      void startDirectory<PaseoWorkspace, PaseoWorkspaceListResult>({
        name: "workspaces",
        list: () => api.workspaces.list({ page: { limit: PAGE_SIZE }, subscribe: {} }),
        page: (cursor) => api.workspaces.list({ page: { limit: PAGE_SIZE, cursor } }),
        entries: (result) => result.entries,
        key: (workspace) => workspace.id,
        replace: (items) => {
          workspaces = items;
        },
        update: (event, items) => {
          if (event.type !== "workspace_update") return;
          if (event.payload.kind === "upsert") items.set(event.payload.workspace.id, event.payload.workspace);
          else items.delete(event.payload.id);
        },
      });
      void startDirectory<PaseoAgent, PaseoAgentListResult>({
        name: "agents",
        list: () =>
          api.agents.list({
            filter: { includeArchived: false },
            sort: [{ key: "updated_at", direction: "desc" }],
            page: { limit: PAGE_SIZE },
            subscribe: {},
          }),
        page: (cursor) =>
          api.agents.list({
            filter: { includeArchived: false },
            sort: [{ key: "updated_at", direction: "desc" }],
            page: { limit: PAGE_SIZE, cursor },
          }),
        entries: (result) => result.entries.map((entry) => entry.agent),
        key: (agent) => agent.id,
        replace: (items) => {
          agents = items;
        },
        update: (event, items) => {
          if (event.type !== "agent_update") return;
          const update = event.payload;
          if (update.kind === "upsert" && !update.agent.archivedAt) {
            const before = items.get(update.agent.id);
            items.set(update.agent.id, update.agent);
            return !before || agentSignature(before) !== agentSignature(update.agent);
          }
          items.delete(update.kind === "remove" ? update.agentId : update.agent.id);
          return true;
        },
        recent: () =>
          api.agents.list({
            filter: { includeArchived: false },
            sort: [{ key: "updated_at", direction: "desc" }],
            page: { limit: REFRESH_SIZE },
          }),
        // Archived chats are not listed here, so a refresh never brings one back.
        newer: (fresh, held) => Date.parse(fresh.updatedAt) > Date.parse(held.updatedAt),
      });
    },
    async refresh() {
      await Promise.all(refreshers.map((refresher) => refresher().catch(() => {})));
    },
    stop() {
      stopped = true;
      for (const cleanup of cleanups.reverse()) cleanup();
      cleanups = [];
    },
  };
}
