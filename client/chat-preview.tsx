// A sketch of the bottom of a chat for the settings' Chat tab: your last message, the composer with Recent Chats'
// pills in their order, the catch-up card and the back and forward bar, each shown as its setting is on.
// Drawn from sample text; nothing in it can be pressed.
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import { pillsInOrder, type PillId, type Prefs } from "../shared/settings";
import { withAlpha } from "./format";

const PILLS: Record<PillId, { icon: string; label: string }> = {
  inbox: { icon: "Inbox", label: "2 waiting \u00B7 1\u25B6" },
  later: { icon: "Pin", label: "\u2713 Read" },
  catchup: { icon: "Sparkles", label: "Catch up" },
  host: { icon: "Server", label: "laptop" },
};

const SHOWN: Record<PillId, keyof Prefs> = { inbox: "showInboxPill", later: "showLaterPill", catchup: "showCatchUpPill", host: "showHostPill" };

export function ChatPreview({ theme, prefs, catchUpReady }: { theme: PluginTheme; prefs: Prefs; catchUpReady: boolean }) {
  const c = theme.colors;
  const pills = pillsInOrder(prefs.pillOrder).filter((pill) => prefs[SHOWN[pill]] === true && (pill !== "catchup" || catchUpReady));
  const label = (text: string) => <Text style={{ color: c.accent, fontWeight: "700", fontSize: 10.5 }}>{`${text}  `}</Text>;
  return (
    <View style={{ borderRadius: 10, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface0, padding: 8, gap: 8 }}>
      <View
        style={{
          alignSelf: "flex-end",
          maxWidth: "85%",
          paddingHorizontal: 10,
          paddingVertical: 7,
          borderRadius: 10,
          backgroundColor: prefs.colorOwnMessages ? "rgba(56, 139, 253, 0.28)" : c.surface2,
        }}
      >
        <Text style={{ color: c.foreground, fontSize: 12.5 }}>Round once at the end, then run the checkout tests.</Text>
      </View>
      <View style={{ borderRadius: 10, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface1, padding: 8, gap: 8 }}>
        <Text style={{ color: c.foregroundMuted, fontSize: 12.5 }}>{"Message the agent\u2026"}</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {pills.length === 0 ? <Text style={{ color: c.foregroundMuted, fontSize: 11 }}>No Recent Chats pill is on.</Text> : null}
          {pills.map((pill) => (
            <View
              key={pill}
              style={{ flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 12, borderWidth: 1, borderColor: c.border }}
            >
              <Icon name={PILLS[pill].icon} size={12} color={c.foregroundMuted} />
              <Text style={{ color: c.foreground, fontSize: 11.5 }}>{PILLS[pill].label}</Text>
            </View>
          ))}
        </View>
      </View>
      {catchUpReady ? (
        <View style={{ padding: 9, gap: 3, borderRadius: 10, borderWidth: 1, borderColor: withAlpha(c.accent, 0.35), backgroundColor: withAlpha(c.accent, 0.08) }}>
          <Text style={{ color: c.foreground, fontSize: 12 }}>
            {label("LEFT")}
            Rounding fixed; asked to run the test suite.
          </Text>
          <Text style={{ color: c.foreground, fontSize: 12 }}>
            {label("NEXT")}
            Allow the test run, then review the diff
          </Text>
        </View>
      ) : null}
      {prefs.showHistoryBar ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 4 }}>
          {(["Export invoices as CSV", "Update the contributing guide"] as const).map((title, index) => (
            <View key={title} style={{ flex: 1, minWidth: 0, flexDirection: index === 0 ? "row" : "row-reverse", alignItems: "center", gap: 6, paddingHorizontal: 8, minHeight: 28 }}>
              <Icon name={index === 0 ? "ArrowLeft" : "ArrowRight"} size={14} color={c.foregroundMuted} />
              <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 12, color: c.foregroundMuted }}>
                {title}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}
