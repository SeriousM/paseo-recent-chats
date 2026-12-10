// Adapted from tliser/paseo-workspace-organizer, MIT
// Catch-up: a very short note of where a chat left off and what comes next, written by a small model you
// pick, on request; and the opening of the agent's last reply, stored when a turn ends. Both live on the
// agent (metadata), so every device sees them. Pure contracts and helpers.
import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

/** Agent metadata key the catch-up is stored under. */
export const CATCH_UP_KEY = "paseo-recent-chats.catchup";
/** Agent metadata key the opening of the last reply is stored under. */
export const REPLY_KEY = "paseo-recent-chats.reply";
/** Longest `left` and `next`, in characters: a glance, not a report. */
export const CATCH_UP_MAX = 80;
/** Longest reply opening kept, in characters (about two list lines). */
export const REPLY_MAX = 160;
/** Label on the hidden helper agents that write catch-ups, so no list of this plugin shows one. */
export const HELPER_LABEL_KEY = "paseo-recent-chats";
export const HELPER_LABEL_VALUE = "catch-up";

const catchUpSchema = z.object({
  /** Where the chat stands. */
  left: z.string(),
  /** The next step and who takes it. */
  next: z.string(),
  /** When it was written, epoch ms. */
  at: z.number(),
});
export interface CatchUp {
  left: string;
  next: string;
  at: number;
}

const lastReplySchema = z.object({ text: z.string().min(1), at: z.number() });
export interface LastReply {
  text: string;
  at: number;
}

const field = (metadata: unknown, key: string): unknown =>
  metadata && typeof metadata === "object" ? (metadata as Record<string, unknown>)[key] : undefined;

/** The catch-up stored on an agent, or null. */
export function readCatchUp(metadata: unknown): CatchUp | null {
  const parsed = catchUpSchema.safeParse(field(metadata, CATCH_UP_KEY));
  return parsed.success ? parsed.data : null;
}

/** The opening of the last reply stored on an agent, or null. */
export function readLastReply(metadata: unknown): LastReply | null {
  const parsed = lastReplySchema.safeParse(field(metadata, REPLY_KEY));
  return parsed.success ? parsed.data : null;
}

/** Writes a catch-up for one chat on the host that runs it. */
export const catchUpRpc = defineRpc({
  name: "catchup.generate",
  input: z.object({
    agentId: z.string().min(1),
    /** `provider/model`, as Paseo takes it. */
    model: z.string().min(1),
  }),
  output: catchUpSchema,
});

/** Turns of the chat the model reads, and how much of their text (the newest is kept). */
export const TRANSCRIPT_TURNS = 8;
const TRANSCRIPT_CHARS = 12_000;

export interface ChatMessage {
  role: "user" | "agent";
  text: string;
}

/** The newest messages as plain text, cut from the front to fit. */
export function transcriptOf(messages: readonly ChatMessage[]): string {
  const text = messages.map((message) => `${message.role === "user" ? "USER" : "AGENT"}: ${message.text.trim()}`).join("\n\n");
  return text.length > TRANSCRIPT_CHARS ? `…${text.slice(-TRANSCRIPT_CHARS)}` : text;
}

/** Plain lines, not JSON: some providers ignore an output schema, but all follow a two-line format. */
export function catchUpPrompt(transcript: string): string {
  return [
    "You write a catch-up note for a user returning to a chat with a coding agent after hours away. Do not use tools or read files.",
    "Answer with exactly two lines, nothing else:",
    `LEFT: <where it stands now, max ${CATCH_UP_MAX} characters>`,
    `NEXT: <the next step and who takes it (you = the user), max ${CATCH_UP_MAX} characters>`,
    "Plain words, no filler, no markdown.",
    "",
    "<chat>",
    transcript,
    "</chat>",
  ].join("\n");
}

function cut(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").replace(/^[*_`"']+|[*_`"']+$/g, "").trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

/** The two fields of the model's answer, each cut to its limit; null when one is missing. */
export function parseCatchUp(answer: string, at: number): CatchUp | null {
  const line = (name: string) => answer.match(new RegExp(`^[\\s*_#>-]*${name}[*_]*\\s*:[*_]*\\s*(.+)$`, "im"))?.[1] ?? "";
  const left = cut(line("LEFT"), CATCH_UP_MAX);
  const next = cut(line("NEXT"), CATCH_UP_MAX);
  return left && next ? { left, next, at } : null;
}

/**
 * The opening of a markdown reply as one line of plain text, at most REPLY_MAX characters. Headings, code,
 * tables and rules are skipped; markdown marks are dropped.
 */
export function replySummary(markdown: string): string {
  const sentences: string[] = [];
  let code = false;
  for (const raw of markdown.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("```") || line.startsWith("~~~")) {
      code = !code;
      continue;
    }
    if (code || !line || /^(#|\||>?\s*$|[-*_]{3,}$|<)/.test(line)) continue;
    const plain = line
      .replace(/^(>\s*)+/, "")
      .replace(/^([-*+]|\d+[.)])\s+/, "")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/`([^`]*)`/g, "$1")
      .replace(/(\*\*|__|\*|_|~~)(\S(?:.*?\S)?)\1/g, "$2")
      .replace(/\$\$?([^$]*)\$\$?/g, "$1")
      .replace(/\s+/g, " ")
      .trim();
    if (!plain) continue;
    sentences.push(plain);
    if (sentences.join(" ").length >= REPLY_MAX) break;
  }
  const text = sentences.join(" ");
  return text.length > REPLY_MAX ? `${text.slice(0, REPLY_MAX - 1).trimEnd()}…` : text;
}
