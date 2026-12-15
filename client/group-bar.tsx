// The group choice under the sidebar's first row, opened by its group button like the search box: All chats
// and each of your groups with its count, + for a new group, and for the chosen one: a message to all its
// chats, rename and delete.
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import type { ChatGroup } from "./chat-groups";
import { useFontScale } from "./font-scale";
import { RenameField } from "./rename-field";

export function GroupBar({
  theme,
  compact,
  groups,
  counts,
  total,
  chosen,
  onChoose,
  onCreate,
  onRename,
  onDelete,
  members,
  onSend,
  onSent,
}: {
  theme: PluginTheme;
  compact: boolean;
  groups: readonly ChatGroup[];
  /** Group id -> its listed chats. */
  counts: Readonly<Record<string, number>>;
  /** Every listed chat (All chats). */
  total: number;
  /** The chosen group; null: All chats. */
  chosen: ChatGroup | null;
  onChoose(id: string | null): void;
  onCreate(name: string): void;
  onRename(id: string, name: string): void;
  onDelete(id: string): void;
  /** The chosen group's listed chats, with their titles: a message goes to each of them. */
  members: readonly { key: string; title: string }[];
  /** Sends `text` to one chat. */
  onSend(key: string, text: string): Promise<void>;
  /** These chats got the message (they count as written in by hand). */
  onSent(keys: readonly string[]): void;
}) {
  const fs = useFontScale(theme);
  const c = theme.colors;
  const [field, setField] = useState<"new" | "rename" | "send" | null>(null);
  // Delete asks once: the first press arms it, the second deletes.
  const [deleting, setDeleting] = useState(false);
  const chip = (on: boolean) => ({
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: compact ? 7 : 3,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: on ? c.accent : c.border,
    backgroundColor: on ? c.surface2 : "transparent",
  });
  const label = (text: string, count: number, on: boolean) => (
    <Text numberOfLines={1} style={{ fontSize: fs(12), color: on ? c.foreground : c.foregroundMuted, fontWeight: on ? "600" : "400" }}>
      {text}
      <Text style={{ color: c.foregroundMuted, fontWeight: "400" }}>{` ${count}`}</Text>
    </Text>
  );
  const iconButton = (name: string, what: string, onPress: () => void, color = c.foregroundMuted) => (
    <Pressable accessibilityRole="button" accessibilityLabel={what} onPress={onPress} hitSlop={4} style={chip(false)}>
      <Icon name={name} size={12} color={color} />
    </Pressable>
  );
  if (field === "send" && chosen) {
    return (
      <View style={{ paddingHorizontal: 8, paddingBottom: 6 }}>
        <GroupMessage
          theme={theme}
          compact={compact}
          label={`Message to the ${members.length} chats in ${chosen.name}`}
          members={members}
          onSend={onSend}
          onSent={onSent}
          onClose={() => setField(null)}
        />
      </View>
    );
  }
  if (field === "new" || field === "rename") {
    return (
      <View style={{ flexDirection: "row", paddingHorizontal: 8, paddingBottom: 6 }}>
        <RenameField
          theme={theme}
          compact={compact}
          label={field === "new" ? "New group name" : "Group name"}
          initial={field === "rename" ? (chosen?.name ?? "") : ""}
          onSave={async (name) => {
            if (field === "new") onCreate(name);
            else if (chosen) onRename(chosen.id, name);
          }}
          onClose={() => setField(null)}
        />
      </View>
    );
  }
  return (
    <View accessibilityRole="tablist" style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, paddingHorizontal: 8, paddingBottom: 6 }}>
      <Pressable accessibilityRole="tab" accessibilityState={{ selected: !chosen }} onPress={() => onChoose(null)} style={chip(!chosen)}>
        {label("All chats", total, !chosen)}
      </Pressable>
      {groups.map((group) => {
        const on = group.id === chosen?.id;
        return (
          <Pressable
            key={group.id}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            onPress={() => {
              setDeleting(false);
              onChoose(on ? null : group.id);
            }}
            style={chip(on)}
          >
            {label(group.name, counts[group.id] ?? 0, on)}
          </Pressable>
        );
      })}
      {iconButton("Plus", "New group", () => setField("new"))}
      {chosen ? (
        <>
          {members.length > 0 ? iconButton("Send", `Message to every chat in ${chosen.name}`, () => setField("send"), c.accent) : null}
          {iconButton("Pencil", `Rename ${chosen.name}`, () => setField("rename"))}
          {iconButton(
            "Trash",
            deleting ? `Press again to delete ${chosen.name}` : `Delete ${chosen.name}`,
            () => {
              if (!deleting) return setDeleting(true);
              setDeleting(false);
              onDelete(chosen.id);
            },
            deleting ? c.statusDanger : c.foregroundMuted,
          )}
        </>
      ) : null}
      {groups.length === 0 ? (
        <Text style={{ fontSize: fs(11.5), color: c.foregroundMuted, alignSelf: "center" }}>Add chats with a row's menu, Groups.</Text>
      ) : null}
    </View>
  );
}

/**
 * A message for every chat of a group: Send (or Ctrl+Enter) sends it, queued behind running turns. When some
 * chats could not get it, the field stays open with their names, and the next Send goes to those only.
 */
function GroupMessage({
  theme,
  compact,
  label,
  members,
  onSend,
  onSent,
  onClose,
}: {
  theme: PluginTheme;
  compact: boolean;
  label: string;
  members: readonly { key: string; title: string }[];
  onSend(key: string, text: string): Promise<void>;
  onSent(keys: readonly string[]): void;
  onClose(): void;
}) {
  const fs = useFontScale(theme);
  const c = theme.colors;
  const [value, setValue] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The chats still to get the message: all of them, or those that failed last time. */
  const [left, setLeft] = useState<readonly string[] | null>(null);
  const text = value.trim();
  const send = async () => {
    if (!text || sending) return;
    const targets = members.filter((member) => left === null || left.includes(member.key));
    setSending(true);
    setError(null);
    const results = await Promise.allSettled(targets.map((member) => onSend(member.key, text)));
    setSending(false);
    const sent = targets.filter((_, at) => results[at]!.status === "fulfilled");
    onSent(sent.map((member) => member.key));
    const failed = targets.filter((_, at) => results[at]!.status === "rejected");
    if (failed.length === 0) return onClose();
    const reason = results.find((result): result is PromiseRejectedResult => result.status === "rejected")?.reason;
    setLeft(failed.map((member) => member.key));
    setError(
      `Not sent to ${failed.map((member) => member.title).join(", ")}: ${reason instanceof Error ? reason.message : String(reason)}. Send again to retry those.`,
    );
  };
  const button = { width: compact ? 36 : 28, height: compact ? 36 : 28, borderRadius: 7, alignItems: "center" as const, justifyContent: "center" as const };
  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 6 }}>
        <TextInput
          accessibilityLabel={label}
          placeholder={label}
          placeholderTextColor={c.foregroundMuted}
          value={value}
          onChangeText={setValue}
          autoFocus
          multiline
          editable={!sending}
          onKeyPress={(event) => {
            const key = event.nativeEvent as { key: string; ctrlKey?: boolean; metaKey?: boolean };
            if (key.key === "Escape") onClose();
            else if (key.key === "Enter" && (key.ctrlKey || key.metaKey)) void send();
          }}
          style={{
            flex: 1,
            minWidth: 0,
            minHeight: compact ? 40 : 32,
            maxHeight: 140,
            fontSize: fs(13),
            paddingVertical: 6,
            paddingHorizontal: 8,
            borderRadius: 6,
            borderWidth: 1,
            borderColor: c.accent,
            color: c.foreground,
            backgroundColor: c.surface0,
          }}
        />
        {sending ? (
          <ActivityIndicator size="small" color={c.foregroundMuted} />
        ) : (
          <>
            <Pressable accessibilityRole="button" accessibilityLabel="Send to every chat" disabled={!text} onPress={() => void send()} style={[button, { opacity: text ? 1 : 0.4 }]}>
              <Icon name="Send" size={14} color={c.accent} />
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Cancel the message" onPress={onClose} style={button}>
              <Icon name="X" size={14} color={c.foregroundMuted} />
            </Pressable>
          </>
        )}
      </View>
      {error ? <Text style={{ fontSize: fs(11), color: c.statusDanger }}>{error}</Text> : null}
    </View>
  );
}
