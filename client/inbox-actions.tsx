// What a chat in the Inbox popup waits for, answerable right there: the permission's buttons (allow, deny, or
// the provider's own) or the options of a single question; a failed chat's error; a catch-up's two lines.
// Adapted from tliser/paseo-workspace-organizer, MIT.
import type { PluginTheme } from "@getpaseo/plugin";
import { useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import type { AgentRequest } from "../shared/request";
import { useFontScale } from "./font-scale";
import { withAlpha } from "./format";
import { getStore } from "./runtime";
import type { PermissionResponse } from "./store";
import type { TriageRow } from "./triage";

const MONO = Platform.select({ ios: "Menlo", android: "monospace", default: "ui-monospace, Menlo, Consolas, monospace" });

/** The single question a chat asks, when one tap answers it; null when the chat must be opened. */
function oneTapQuestion(request: AgentRequest) {
  const [question, ...more] = request.questions;
  return question && more.length === 0 && !question.multiSelect && question.options.length > 0 ? question : null;
}

interface Choice {
  id: string;
  label: string;
  tone: "primary" | "danger" | "plain";
  response: PermissionResponse;
}

function choicesOf(request: AgentRequest): Choice[] {
  const question = oneTapQuestion(request);
  if (question) {
    return question.options.map((option, index) => ({
      id: `option-${index}`,
      label: option.label,
      tone: "plain",
      response: { behavior: "allow", updatedInput: { ...request.input, answers: { [question.header]: option.label } } },
    }));
  }
  return request.actions.map((action) => ({
    id: action.id,
    label: action.label,
    tone: action.variant === "danger" || action.behavior === "deny" ? "danger" : action.variant === "primary" ? "primary" : "plain",
    response:
      action.behavior === "allow"
        ? { behavior: "allow", selectedActionId: action.id }
        : { behavior: "deny", selectedActionId: action.id, message: "Denied by user" },
  }));
}

function Answers({ theme, compact, row, request }: { theme: PluginTheme; compact: boolean; row: TriageRow; request: AgentRequest }) {
  const c = theme.colors;
  const fs = useFontScale(theme);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const question = oneTapQuestion(request);
  const choices = choicesOf(request);
  const text = question ? question.question : request.description;
  const respond = (choice: Choice) => {
    setBusy(choice.id);
    setError(null);
    getStore()
      .respondToPermission(row.key, request.id, choice.response)
      .catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : String(reason));
        setBusy(null);
      });
  };
  return (
    <View style={{ gap: 6 }}>
      <Text numberOfLines={1} style={{ color: c.foreground, fontSize: fs(12.5), fontWeight: "600" }}>
        {question ? question.header : request.title}
      </Text>
      {text ? (
        <Text numberOfLines={3} style={{ color: c.foregroundMuted, fontSize: fs(12), fontFamily: question ? undefined : MONO }}>
          {text}
        </Text>
      ) : null}
      {choices.length > 0 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {choices.map((choice) => {
            const fill = choice.tone === "primary" ? c.accent : choice.tone === "danger" ? "transparent" : c.surface2;
            const ink = choice.tone === "primary" ? c.accentForeground : choice.tone === "danger" ? c.statusDanger : c.foreground;
            return (
              <Pressable
                key={choice.id}
                accessibilityRole="button"
                accessibilityLabel={`${choice.label}, answers ${row.title ?? "the chat"}`}
                accessibilityState={{ disabled: busy !== null, busy: busy === choice.id }}
                disabled={busy !== null}
                onPress={() => respond(choice)}
                style={({ pressed }) => ({
                  minHeight: compact ? 36 : 26,
                  justifyContent: "center",
                  paddingHorizontal: 12,
                  borderRadius: 7,
                  borderWidth: choice.tone === "danger" ? 1 : 0,
                  borderColor: c.statusDanger,
                  backgroundColor: fill,
                  opacity: busy !== null && busy !== choice.id ? 0.5 : pressed ? 0.8 : 1,
                })}
              >
                <Text style={{ color: ink, fontSize: fs(12.5), fontWeight: "600" }}>{busy === choice.id ? "Sending\u2026" : choice.label}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : (
        <Text style={{ color: c.foregroundMuted, fontSize: fs(12), fontStyle: "italic" }}>Open the chat to answer.</Text>
      )}
      {error ? <Text style={{ color: c.statusDanger, fontSize: fs(12) }}>{`Could not answer: ${error}`}</Text> : null}
    </View>
  );
}

/** The card under a chat in the Inbox popup; null when there is nothing beyond what its row shows. */
export function InboxCard({ theme, compact, row }: { theme: PluginTheme; compact: boolean; row: TriageRow }) {
  const c = theme.colors;
  const fs = useFontScale(theme);
  if (row.bucket !== "unread") return null;
  let body: React.ReactNode = null;
  let tint = c.surface1;
  if (row.request && row.led === "permission") {
    body = <Answers theme={theme} compact={compact} row={row} request={row.request} />;
    tint = withAlpha(c.statusWarning, 0.12);
  } else if (row.errorText && row.led === "error") {
    body = (
      <Text numberOfLines={4} style={{ color: c.statusDanger, fontSize: fs(12), fontFamily: MONO }}>
        {row.errorText}
      </Text>
    );
    tint = withAlpha(c.statusDanger, 0.1);
  } else if (row.catchUp && row.catchUp.at >= (row.reply?.at ?? 0)) {
    // The row shows the next step already; the card adds where it stands.
    body = (
      <Text style={{ color: c.foregroundMuted, fontSize: fs(12) }}>
        <Text style={{ color: c.accent, fontWeight: "700", fontSize: fs(10.5) }}>{"LEFT  "}</Text>
        {row.catchUp.left}
      </Text>
    );
  }
  if (!body) return null;
  return <View style={{ marginLeft: 28, marginRight: 8, marginBottom: 6, padding: 8, borderRadius: 8, backgroundColor: tint }}>{body}</View>;
}
