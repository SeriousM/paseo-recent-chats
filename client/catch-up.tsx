// Catch up: a small model writes where a chat stands and what comes next (see server/catchup.ts). Started from
// the chat's Catch up pill; the card above the chat's footer bar shows it being written, then the two lines,
// until you close it or the chat moves on. The result is stored on the chat, so every device and the list rows
// see it too. Runs being written are shared on globalThis, so every host's copy shows the same.
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useSyncExternalStore } from "react";
import { Pressable, Text, View } from "react-native";
import type { CatchUp } from "../shared/catchup";
import { useFontScale } from "./font-scale";
import { withAlpha } from "./format";
import { getStore } from "./runtime";
import { chatKey } from "./triage";

// The shape is a contract between plugin versions: change it together with the key.
const KEY = "__paseoRecentChats.catchUpRuns.v1";

type Run = { status: "writing" } | { status: "failed"; error: string };

interface Shared {
  runs: Map<string, Run>;
  /** `${chat key}@${catch-up at}` of cards closed with their ✕. */
  closed: Set<string>;
  listeners: Set<() => void>;
  version: number;
}

function shared(): Shared {
  const holder = globalThis as unknown as Record<string, Shared | undefined>;
  return (holder[KEY] ??= { runs: new Map(), closed: new Set(), listeners: new Set(), version: 0 });
}

function changed(): void {
  const state = shared();
  state.version += 1;
  for (const listener of [...state.listeners]) listener();
}

/** Asks the chat's host for a catch-up; a second press while one is being written does nothing. */
export function startCatchUp(key: string): void {
  const state = shared();
  if (state.runs.get(key)?.status === "writing") return;
  state.runs.set(key, { status: "writing" });
  changed();
  getStore()
    .catchUp(key)
    .then(
      () => state.runs.delete(key),
      (reason: unknown) => state.runs.set(key, { status: "failed", error: reason instanceof Error ? reason.message : String(reason) }),
    )
    .finally(changed);
}

export const isCatchingUp = (key: string): boolean => shared().runs.get(key)?.status === "writing";

function useRuns(): Shared {
  useSyncExternalStore(
    (listener) => {
      const state = shared();
      state.listeners.add(listener);
      return () => void state.listeners.delete(listener);
    },
    () => shared().version,
  );
  return shared();
}

/** Subscribes `listener` to runs starting and ending (the pills' labels). */
export function onCatchUpRuns(listener: () => void): () => void {
  const state = shared();
  state.listeners.add(listener);
  return () => void state.listeners.delete(listener);
}

/** The card above a chat's footer bar; nothing when there is nothing to show. */
export function CatchUpCard({ theme, hostId, agentId }: { theme: PluginTheme; hostId: string; agentId: string }) {
  const key = chatKey(hostId, agentId);
  const state = useRuns();
  const fs = useFontScale(theme);
  const chat = useSyncExternalStore(getStore().subscribe, () => getStore().getSnapshot().chats.find((candidate) => candidate.hostId === hostId && candidate.agentId === agentId));
  const c = theme.colors;
  const run = state.runs.get(key);
  const catchUp: CatchUp | undefined = chat?.catchUp;
  // Once the chat moves on (a newer reply), the catch-up is out of date and the card goes.
  const current = catchUp && catchUp.at >= (chat?.reply?.at ?? 0) ? catchUp : null;
  const closeId = current ? `${key}@${current.at}` : null;
  if (!run && (!current || (closeId && state.closed.has(closeId)))) return null;
  const close = () => {
    if (run) state.runs.delete(key);
    else if (closeId) state.closed.add(closeId);
    changed();
  };
  const label = (text: string) => <Text style={{ color: c.accent, fontWeight: "700", fontSize: fs(10.5) }}>{`${text}  `}</Text>;
  return (
    <View
      style={{
        marginHorizontal: 4,
        marginBottom: 6,
        padding: 9,
        gap: 3,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: withAlpha(c.accent, 0.35),
        backgroundColor: withAlpha(c.accent, 0.08),
      }}
    >
      {run?.status !== "writing" ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close the catch-up"
          onPress={close}
          hitSlop={6}
          style={{ position: "absolute", top: 6, right: 6, zIndex: 1 }}
        >
          <Icon name="X" size={13} color={c.foregroundMuted} />
        </Pressable>
      ) : null}
      {run?.status === "writing" ? (
        <>
          <Text style={{ fontSize: fs(12), color: c.accent }}>{"\u2726 Catching up\u2026"}</Text>
          {chat?.reply ? (
            <Text numberOfLines={2} style={{ fontSize: fs(12), color: c.foregroundMuted }}>
              {label("LAST REPLY")}
              {chat.reply.text}
            </Text>
          ) : null}
        </>
      ) : run?.status === "failed" ? (
        <Text style={{ fontSize: fs(12), color: c.statusDanger, paddingRight: 18 }}>{`Catch up failed: ${run.error}`}</Text>
      ) : current ? (
        <>
          <Text style={{ fontSize: fs(12.5), color: c.foreground, paddingRight: 18 }}>
            {label("LEFT")}
            {current.left}
          </Text>
          <Text style={{ fontSize: fs(12.5), color: c.foreground }}>
            {label("NEXT")}
            {current.next}
          </Text>
        </>
      ) : null}
    </View>
  );
}
