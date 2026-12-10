// Adapted from tliser/paseo-workspace-organizer, MIT
// Writes a chat's catch-up on the host that runs the chat: reads its latest turns, has a hidden helper
// agent on the model you picked summarise them, and stores the result on the chat. Runs here rather than in
// the app, so a phone that locks while the helper works still gets the result. Also stores the opening of
// each finished turn's reply.
import type { PluginHandlerContext, PluginHookAgent } from "@getpaseo/plugin/server";
import { CATCH_UP_KEY, catchUpPrompt, HELPER_LABEL_KEY, HELPER_LABEL_VALUE, parseCatchUp, readLastReply, REPLY_KEY, replySummary, TRANSCRIPT_TURNS, transcriptOf, type CatchUp, type ChatMessage } from "../shared/catchup";
import { runCli } from "./cli";

type Paseo = PluginHandlerContext["paseo"];
/** The part of a timeline page read here; structural, so it follows the SDK's item union without naming it. */
interface TimelinePage {
  entries: readonly { item: { type: string; text?: string } }[];
}

const HELPER_TIMEOUT_MS = 120_000;

function messagesOf(page: TimelinePage): ChatMessage[] {
  return page.entries.flatMap(({ item }): ChatMessage[] =>
    item.type === "user_message" ? [{ role: "user", text: item.text ?? "" }] : item.type === "assistant_message" ? [{ role: "agent", text: item.text ?? "" }] : [],
  );
}

/** One run per chat at a time: a second press while one runs gets the same result. */
const running = new Map<string, Promise<CatchUp>>();

export function generateCatchUp(paseo: Paseo, input: { agentId: string; model: string }): Promise<CatchUp> {
  const pending = running.get(input.agentId);
  if (pending) return pending;
  const run = write(paseo, input).finally(() => running.delete(input.agentId));
  running.set(input.agentId, run);
  return run;
}

async function write(paseo: Paseo, { agentId, model }: { agentId: string; model: string }): Promise<CatchUp> {
  const chat = paseo.agents.ref(agentId);
  const latest = await chat.timeline.refetch({ direction: "tail", limit: TRANSCRIPT_TURNS, wholeTurns: true, projection: "projected" });
  if (latest.error) throw new Error(latest.error);
  const transcript = transcriptOf(messagesOf(latest));
  if (!transcript) throw new Error("Nothing to catch up on yet");
  const cwd = latest.agent?.cwd ?? (await chat.refresh())?.agent.cwd;
  if (!cwd) throw new Error("This chat is gone");

  // A hidden helper in the chat's own folder, so no new project appears. Deleted afterwards, whatever happened.
  const helper = await paseo.agents.create({
    cwd,
    config: { provider: model },
    title: "Catch-up",
    background: true,
    labels: { [HELPER_LABEL_KEY]: HELPER_LABEL_VALUE },
    prompt: catchUpPrompt(transcript),
  });
  let answer: string;
  try {
    const result = await helper.waitForFinish(HELPER_TIMEOUT_MS);
    if (result.status !== "idle") throw new Error(result.error ?? (result.status === "timeout" ? "The model took too long" : `The model stopped (${result.status})`));
    answer = result.lastMessage ?? "";
  } finally {
    void runCli(["delete", helper.id]).catch((error: unknown) => console.error("Recent Chats: deleting the catch-up helper failed", error));
  }
  const catchUp = parseCatchUp(answer, Date.now());
  if (!catchUp) throw new Error(`The model did not answer in the expected format: ${answer.slice(0, 200)}`);
  await chat.setMetadata({ [CATCH_UP_KEY]: { ...catchUp } });
  return catchUp;
}

/**
 * When a top-level chat ends a turn, stores the opening of its last reply on it. The agent is loaded right
 * then; reading its history later, once closed, would start it again.
 */
export async function storeLastReply(paseo: Paseo, agent: PluginHookAgent, turnId: string | null): Promise<void> {
  if (agent.background || agent.parentAgentId) return;
  const chat = paseo.agents.ref(agent.id);
  const page = await chat.timeline.refetch({ direction: "tail", limit: 1, wholeTurns: true, projection: "projected" });
  const replies = page.entries.filter((entry) => !turnId || !("turnId" in entry) || entry.turnId === turnId);
  const last = messagesOf({ entries: replies }).filter((message) => message.role === "agent").pop();
  const text = last ? replySummary(last.text) : "";
  if (!text || readLastReply(agent.metadata)?.text === text) return;
  await chat.setMetadata({ [REPLY_KEY]: { text, at: Date.now() } });
}
