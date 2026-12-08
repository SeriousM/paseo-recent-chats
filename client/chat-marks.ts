// A chat's marks (read, Later, pin, reminder, hidden) kept in Paseo's own metadata of the chat (Paseo 0.19
// and later), so every device and host sees them without this plugin passing them around. The settings
// documents (overlay) stay as the fallback for hosts that cannot store metadata and for older copies of the
// plugin; once a chat has marks in its metadata, those win over the documents.
import type { Overlay, OverlayEntry } from "./triage";

/** The chat metadata key; its value is the chat's marks plus `at`, when they were written. */
export const MARKS_KEY = "paseo-recent-chats.marks";

export type StampedMarks = OverlayEntry & { at: number };

const FIELDS = ["unreadAt", "dismissedAt", "pinnedAt", "remindAt", "hiddenAt"] as const;

/** The marks in a chat's metadata, or null when it has none (or they are unreadable). */
export function readMarks(metadata: unknown): StampedMarks | null {
  if (typeof metadata !== "object" || metadata === null) return null;
  const value = (metadata as Record<string, unknown>)[MARKS_KEY];
  if (typeof value !== "object" || value === null) return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.at !== "number") return null;
  const marks: StampedMarks = { at: raw.at };
  for (const field of FIELDS) if (typeof raw[field] === "number") marks[field] = raw[field];
  return marks;
}

/** What is written for `entry`: its fields and the time. An empty entry is written too, so it beats an older settings entry. */
export function stampMarks(entry: OverlayEntry | undefined, at: number): StampedMarks {
  const marks: StampedMarks = { at };
  for (const field of FIELDS) if (entry?.[field] !== undefined) marks[field] = entry[field];
  return marks;
}

/** `base` (the documents) with every chat in `marks` taking its metadata marks instead. */
export function withMarks(base: Overlay, marks: ReadonlyMap<string, StampedMarks>): Overlay {
  if (marks.size === 0) return base;
  const next: Record<string, OverlayEntry> = { ...base };
  for (const [key, { at: _at, ...entry }] of marks) {
    if (Object.keys(entry).length === 0) delete next[key];
    else next[key] = entry;
  }
  return next;
}

/** The same marks, whenever they were written. */
export const sameMarks = (a: StampedMarks, b: StampedMarks): boolean => FIELDS.every((field) => a[field] === b[field]);
