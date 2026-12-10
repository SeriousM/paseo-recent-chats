// Sample rows for the settings previews. Invented names only, never data from a real host. The values are long on
// purpose, so the effect of each cut and of each line is visible.
import type { TriageRow } from "./triage";

export const PREVIEW_HOST_COLORS: Readonly<Record<string, string>> = {
  "preview-laptop": "violet",
  "preview-buildbox": "teal",
};

const MIN = 60_000;
const now = Date.now();
const base = { provider: "omp", released: false, failed: false } as const;

/** Three chats in three states, for the row layout and Triage previews. */
export const PREVIEW_ROWS: readonly TriageRow[] = [
  {
    ...base,
    key: "preview-laptop:1",
    hostId: "preview-laptop",
    hostLabel: "laptop",
    agentId: "preview-1",
    workspaceId: "checkout",
    projectName: "Acme Storefront",
    workspaceName: "Checkout redesign",
    branch: "feature/checkout-redesign-cart-summary",
    agentName: "opus-5.5",
    provider: "claude",
    title: "Fix cart total rounding and add regression tests",
    bucket: "unread",
    pinned: false,
    led: "permission",
    sortAt: now - 4 * MIN,
    reply: { text: "The total was rounded per line instead of once at the end. May I run the full checkout test suite?", at: now - 4 * MIN },
  },
  {
    ...base,
    key: "preview-buildbox:2",
    hostId: "preview-buildbox",
    hostLabel: "buildbox-eu",
    agentId: "preview-2",
    workspaceId: "invoices",
    projectName: "Billing Service",
    workspaceName: "Invoice export",
    branch: "task-4821-export-invoices-as-csv-with-locale-dates",
    agentName: "sonnet-5-5",
    title: "Export invoices as CSV with locale-aware dates",
    bucket: "running",
    pinned: false,
    led: "running",
    sortAt: now - 12 * MIN,
    reply: { text: "Dates now follow the invoice's locale; next I add a column for the tax rate.", at: now - 15 * MIN },
  },
  {
    ...base,
    key: "preview-laptop:3",
    hostId: "preview-laptop",
    hostLabel: "laptop",
    agentId: "preview-3",
    workspaceId: "typos",
    projectName: "Docs Site",
    workspaceName: "Typo sweep",
    branch: "main",
    agentName: "sonnet-5-5",
    title: "Update the contributing guide",
    bucket: "inactive",
    pinned: true,
    led: "idle",
    released: true,
    sortAt: now - 3 * 24 * 60 * MIN,
    reply: { text: "Fixed 14 typos in the contributing guide.", at: now - 3 * 24 * 60 * MIN },
    catchUp: { left: "Typos in the guide are fixed and pushed.", next: "Review the README links", at: now - 3 * 24 * 60 * MIN + MIN },
  },
];
