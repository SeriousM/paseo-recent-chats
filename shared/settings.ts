import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { DEFAULT_LAYOUT, ROW_TOKEN_IDS, rowTokenSchema } from "./layout";
import { DEFAULT_SECTION_SORT, SECTIONS } from "./sections";

/** This plugin's composer pills, in their default order. */
export const PILL_IDS = ["inbox", "later", "host"] as const;
export type PillId = (typeof PILL_IDS)[number];

/** The saved pill order made complete: every pill once, those missing from it after, in their default order. */
export const pillsInOrder = (order: readonly PillId[]): PillId[] => [...new Set([...order, ...PILL_IDS])];

/**
 * Drops list entries a newer version of this plugin knows and this one does not (a new row item, a new
 * section), so settings written by a newer version stay readable here instead of becoming invalid.
 */
function knownOnly(known: readonly string[], idOf: (entry: unknown) => unknown) {
  return (value: unknown) => (Array.isArray(value) ? value.filter((entry) => known.includes(idOf(entry) as string)) : value);
}

/**
 * User-facing view options. Every host that runs this plugin keeps a copy, and the client writes each
 * change to all of them, so every device and every host shows the same view. `updatedAt` decides which
 * copy is current when they differ (a host was offline during a change). Written through the store.
 */
export const prefsSettings = defineSettings({
  id: "prefs",
  scope: "host",
  version: 1,
  schema: z.object({
    maxUnread: z.number().int().min(1).max(50).default(6),
    maxRunning: z.number().int().min(0).max(50).default(3),
    maxInactive: z.number().int().min(0).max(50).default(4),
    /** Inactive chats whose last message is older than this are left out of the capped list. */
    inactiveWindowDays: z.number().int().min(1).max(365).default(14),
    /** Unread chats waiting longer than this fall back to inactive so a stale item cannot own the top. */
    unreadExpiryDays: z.number().int().min(1).max(365).default(7),
    groupHeadings: z.boolean().default(true),
    sidebarExpanded: z.boolean().default(true),
    /** Order of the Pinned, Needs you, Running and Inactive sections; each listed exactly once. */
    sectionOrder: z
      .preprocess(knownOnly(SECTIONS, (entry) => entry), z.array(z.enum(SECTIONS)))
      .refine((order) => order.length === SECTIONS.length && SECTIONS.every((section) => order.includes(section)), {
        message: "every section exactly once",
      })
      .default(() => [...SECTIONS]),
    /**
     * Order of the chats inside each section. Pinned sorts on the age its rows show, Needs you on when it
     * started waiting, Running on when its turn started, Inactive on its last message. Limits keep the first.
     */
    sectionSort: z
      .object({
        pinned: z.enum(["oldest", "newest"]).default(DEFAULT_SECTION_SORT.pinned),
        unread: z.enum(["oldest", "newest"]).default(DEFAULT_SECTION_SORT.unread),
        running: z.enum(["oldest", "newest"]).default(DEFAULT_SECTION_SORT.running),
        inactive: z.enum(["oldest", "newest"]).default(DEFAULT_SECTION_SORT.inactive),
      })
      .default(() => ({ ...DEFAULT_SECTION_SORT })),
    /** Each host checks GitHub for a newer version of this plugin every few hours and installs it. */
    autoUpdate: z.boolean().default(true),
    /** Newest version of this plugin installed on any host; a host with an older one updates itself at once. */
    latestVersion: z.object({ commit: z.string(), installedAt: z.number() }).nullable().default(null),
    /** Share of the window height the sidebar list takes, in percent. Phone drawer and wide sidebar apart. */
    sidebarHeightPhone: z.number().int().min(15).max(85).default(40),
    sidebarHeightDesktop: z.number().int().min(15).max(85).default(50),
    /** What the Later pill does after marking a chat unread. */
    laterBehavior: z.enum(["jump", "stay"]).default("stay"),
    showInboxPill: z.boolean().default(true),
    showLaterPill: z.boolean().default(true),
    /** A pill with the chat's host, in the host's colour. Off by default. */
    showHostPill: z.boolean().default(false),
    /** Desktop and web: your own messages in a chat get a tinted bubble, so they are easy to find when scrolling. */
    colorOwnMessages: z.boolean().default(true),
    /** A bar under each chat with back and forward to the previous and next visited chat (Paseo 0.20.3 and later). */
    showHistoryBar: z.boolean().default(true),
    /** Running and read rows are dimmed (their status symbol stays bright), so what needs you stands out. */
    dimQuietRows: z.boolean().default(true),
    /** Order of this plugin's composer pills; ones a newer version adds and this list lacks follow. */
    pillOrder: z.preprocess(knownOnly(PILL_IDS, (id) => id), z.array(z.enum(PILL_IDS))).default([...PILL_IDS]),
    /** What each list row shows, in which order and how long. See shared/layout.ts. */
    layout: z
      .preprocess(
        knownOnly(ROW_TOKEN_IDS, (entry) => (typeof entry === "object" && entry !== null && "id" in entry ? entry.id : undefined)),
        z.array(rowTokenSchema),
      )
      .default(() => DEFAULT_LAYOUT.map((token) => ({ ...token }))),
    /** Show the card with full names while hovering or long-pressing a row. */
    showTooltip: z.boolean().default(true),
    /** How see-through the full-names card is, in percent. 0 = solid. */
    tooltipTransparency: z.number().int().min(0).max(90).default(0),
    /** When these settings were last changed (ms). The newest copy across the hosts wins; 0 = never synced. */
    updatedAt: z.number().default(0),
    /** Show a heading per host and keep each host's chats together. Caps then apply per host. */
    groupByHost: z.boolean().default(false),
    /**
     * Projects and workspaces pinned in the Projects view: `project:<host>:<project>` and
     * `workspace:<host>:<workspace id>`. Chats are pinned through the read marks, as in every list.
     */
    treePins: z.array(z.string()).default([]),
    /**
     * Own icon and colour of projects and workspaces, keyed like treePins (`project:<host>:<name>`,
     * `workspace:<host>:<workspace id>`). `icon` is a Lucide icon name, `emoji` wins over it; `color` is a
     * name from Paseo's host palette.
     */
    treeStyles: z
      .record(z.string(), z.object({ color: z.string().optional(), icon: z.string().optional(), emoji: z.string().optional() }))
      .default({}),
    /** Projects view: group the tree by host. Off: one list of projects, each with its host's tag. */
    projectsGroupByHost: z.boolean().default(true),
    /** Project keys (`<host>:<project>`) in the order dragged in the Projects view; the rest follow by name. */
    projectOrder: z.array(z.string()).default([]),
    /** Workspace keys (`<host>:<workspace id>`) in the order dragged inside their project; the rest follow by activity. */
    workspaceOrder: z.array(z.string()).default([]),
    /** Host ids in the order dragged (Projects) or moved (Triage) while grouped by host; the rest follow. */
    hostOrder: z.array(z.string()).default([]),
    /** Projects view: chats listed per workspace before "+N older"; chats that need you, run or are pinned always show. */
    chatsPerWorkspace: z.number().int().min(1).max(20).default(3),
    /** Projects view: the cleanup filter lists chats with nothing newer than this many days. */
    staleDays: z.number().int().min(7).max(365).default(30),
    /** What the Projects tree shows around its chats. Each switch is on by default except the agent. */
    projectsShow: z
      .object({
        branch: z.boolean().default(true),
        /** Also show the branch when it is main or master. */
        mainBranch: z.boolean().default(true),
        kind: z.boolean().default(true),
        diff: z.boolean().default(true),
        hostTag: z.boolean().default(true),
        age: z.boolean().default(true),
        agent: z.boolean().default(false),
      })
      .default(() => ({ branch: true, mainBranch: true, kind: true, diff: true, hostTag: true, age: true, agent: false })),
    /**
     * serverId -> the colour name given to the host in Paseo. Only desktop and web apps can read it (from the
     * app's own host list); they copy it here so phones, which cannot, show the same colours.
     */
    hostColorNames: z.record(z.string(), z.string()).default({}),
  }),
});

export type Prefs = z.output<typeof prefsSettings.schema>;

/**
 * Read/unread overlay on top of the daemon's own attention flag. Keys are
 * "<serverId>:<agentId>". Written by the client store, never by the user.
 * `unreadAt` is set by "Later"; `dismissedAt` by opening or "mark read".
 */
/**
 * The back and forward history, kept on this device (the app stores device settings itself, also on phones),
 * so it survives an app restart. Written by the chat footer and the sidebar; see history-store.tsx.
 */
export const historySettings = defineSettings({
  id: "history",
  scope: "device",
  version: 1,
  schema: z.object({
    entries: z.array(z.string()).default([]),
    index: z.number().default(-1),
  }),
});

export const overlaySettings = defineSettings({
  id: "overlay",
  scope: "host",
  version: 1,
  schema: z.object({
    entries: z
      .record(
        z.string(),
        z.object({
          unreadAt: z.number().optional(),
          dismissedAt: z.number().optional(),
          pinnedAt: z.number().optional(),
          remindAt: z.number().optional(),
          hiddenAt: z.number().optional(),
        }),
      )
      .default({}),
  }),
});
