// Own icon and colour of a project or workspace (prefs.treeStyles), and the panel that picks them, opened
// from the item's ⋮ menu. Idea from Paseo's Project Groups plugin. Synced like pins.
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useMemo, useState, useSyncExternalStore } from "react";
import { knownIcon, searchIcons } from "./icon-search";
import * as pluginClient from "@getpaseo/plugin/client";
import { Pressable, Text, TextInput, View } from "react-native";
import type { Prefs } from "../shared/settings";
import { hostColors, TREE_COLORS } from "./format";
import { useFontScale } from "./font-scale";
import { getStore } from "./runtime";
import { isDark } from "./triage-list";

export type TreeStyle = Prefs["treeStyles"][string];

/** Lucide icons offered for projects and workspaces. */
const ICONS = [
  "Folder", "FolderGit2", "Code", "Terminal", "Globe", "Server", "Database", "Smartphone", "Monitor", "Package",
  "Rocket", "FlaskConical", "BookOpen", "FileText", "PenTool", "Palette", "Briefcase", "Building2", "House", "Users",
  "Heart", "Star", "Zap", "Bot", "Brain", "GraduationCap", "Shield", "Cloud", "Gamepad2", "Music", "Camera", "Leaf",
  "Anchor", "Waves", "Flag", "Lightbulb", "GitBranch", "Bug", "Wrench", "ShoppingCart", "Mail", "Calendar",
  "Video", "Image", "Mic", "Headphones", "Cpu", "HardDrive", "Wifi", "Key", "Lock", "Map", "MapPin", "Truck", "Car",
  "Plane", "Coffee", "Trophy", "Target", "Sparkles", "Flame", "Sun", "Moon", "Bell", "Bookmark", "Tag", "Puzzle",
  "Layers", "Box", "Hammer", "Scissors", "Megaphone", "MessageCircle", "Phone", "Clock", "ChartBar", "DollarSign",
  "Gift", "Dog", "Cat",
] as const;

const LUCIDE_URL = "https://lucide.dev/icons";


// Paseo 0.18 opens links in the system browser for plugins; older apps lack it, so the link is left out there.
const openLink: ((url: string) => Promise<void>) | null =
  "openExternalUrl" in pluginClient && typeof pluginClient.openExternalUrl === "function" ? pluginClient.openExternalUrl : null;

/** The colour of an item's name and icon; undefined keeps the default. */
export function treeColor(style: TreeStyle | undefined, theme: PluginTheme): string | undefined {
  return hostColors(style?.color, isDark(theme.colors.surface0))?.text;
}

/** An item's icon: its emoji, its own icon or the default one, in its colour. */
export function TreeIcon({ style, fallback, color, size }: { style: TreeStyle | undefined; fallback: string; color: string; size: number }) {
  if (style?.emoji) return <Text style={{ fontSize: size, lineHeight: size + 3 }}>{style.emoji}</Text>;
  return <Icon name={style?.icon ?? fallback} size={size} color={color} />;
}

export function setTreeStyle(key: string, style: TreeStyle | null): void {
  const store = getStore();
  const next = { ...store.getSnapshot().prefs.treeStyles };
  if (style && (style.color || style.icon || style.emoji)) next[key] = style;
  else delete next[key];
  store.updatePrefs({ treeStyles: next });
}

/**
 * Colour, icon and emoji for one item. The item's own row shows the draft as it changes; Done saves it,
 * Cancel drops it, Reset goes back to the default.
 */
/** Quick-pick icons shown on a phone before you search: two rows, so the editor fits the Inbox popup. */
const PHONE_PICKS = 16;

export function TreeStyleEditor({
  theme,
  compact,
  value,
  fallbackIcon,
  onChange,
  onDone,
  onCancel,
  onReset,
}: {
  theme: PluginTheme;
  compact: boolean;
  value: TreeStyle;
  fallbackIcon: string;
  onChange(style: TreeStyle): void;
  onDone(): void;
  onCancel(): void;
  onReset(): void;
}) {
  const fs = useFontScale(theme);
  // The name field starts with the item's own icon when it is not one of the quick picks.
  const [typed, setTyped] = useState(() => (value.icon && !(ICONS as readonly string[]).includes(value.icon) ? value.icon : ""));
  const found = useMemo(() => searchIcons(typed, ICONS), [typed]);
  const dark = isDark(theme.colors.surface0);
  const tint = treeColor(value, theme) ?? theme.colors.foreground;
  const cell = compact ? 36 : 28;
  const choice = (on: boolean) => ({
    width: cell,
    height: cell,
    borderRadius: 8,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    borderWidth: 1,
    borderColor: on ? theme.colors.accent : "transparent",
    backgroundColor: on ? theme.colors.surface2 : "transparent",
  });
  const button = (label: string, onPress: () => void, primary = false) => (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={{ paddingHorizontal: 12, height: compact ? 40 : 30, borderRadius: 8, justifyContent: "center", backgroundColor: primary ? theme.colors.accent : "transparent" }}
    >
      <Text style={{ fontSize: fs(12), fontWeight: primary ? "600" : "400", color: primary ? theme.colors.accentForeground : theme.colors.foregroundMuted }}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={{ margin: 6, padding: 10, gap: 8, borderRadius: 10, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1 }}>
      {/* The buttons come first: on a phone the editor is taller than the popup, and its end may be out of reach. */}
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        {button("Reset", onReset)}
        <View style={{ flex: 1 }} />
        {button("Cancel", onCancel)}
        {button("Done", onDone, true)}
      </View>
      <Text style={{ fontSize: fs(11), color: theme.colors.foregroundMuted }}>Color</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
        <Pressable accessibilityRole="radio" accessibilityLabel="No color" accessibilityState={{ selected: !value.color }} onPress={() => onChange({ ...value, color: undefined })} style={choice(!value.color)}>
          <Icon name="Ban" size={14} color={theme.colors.foregroundMuted} />
        </Pressable>
        {TREE_COLORS.map((color) => (
          <Pressable key={color} accessibilityRole="radio" accessibilityLabel={color} accessibilityState={{ selected: value.color === color }} onPress={() => onChange({ ...value, color })} style={choice(value.color === color)}>
            <View style={{ width: cell - 14, height: cell - 14, borderRadius: (cell - 14) / 2, backgroundColor: hostColors(color, dark)?.text }} />
          </Pressable>
        ))}
      </View>
      <Text style={{ fontSize: fs(11), color: theme.colors.foregroundMuted }}>Icon</Text>
      {/* Any Lucide icon by name; the ↗ button opens the full list in the browser. */}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <TextInput
          value={typed}
          onChangeText={(text) => {
            setTyped(text);
            // Taken as soon as it names an icon; until then the lists below narrow down.
            const name = knownIcon(text);
            if (name) onChange({ ...value, icon: name, emoji: undefined });
          }}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="Search all icons (for example camera)"
          placeholderTextColor={theme.colors.foregroundMuted}
          style={{ flex: 1, minWidth: 0, height: compact ? 40 : 30, paddingHorizontal: 8, borderRadius: 8, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface0, color: theme.colors.foreground, fontSize: fs(13) }}
        />
        {openLink ? (
          <Pressable accessibilityRole="link" accessibilityLabel="Browse all Lucide icons" onPress={() => void openLink(LUCIDE_URL)} hitSlop={4} style={choice(false)}>
            <Icon name="ExternalLink" size={14} color={theme.colors.accent} />
          </Pressable>
        ) : null}
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 2 }}>
        {(compact && !typed.trim() ? found.picks.slice(0, PHONE_PICKS) : found.picks).map((icon) => {
          const on = !value.emoji && (value.icon ?? fallbackIcon) === icon;
          return (
            <Pressable
              key={icon}
              accessibilityRole="radio"
              accessibilityLabel={icon}
              accessibilityState={{ selected: on }}
              onPress={() => {
                setTyped("");
                onChange({ ...value, icon, emoji: undefined });
              }}
              style={choice(on)}
            >
              <Icon name={icon} size={14} color={tint} />
            </Pressable>
          );
        })}
      </View>
      {found.more.length > 0 ? (
        <>
          <Text style={{ fontSize: fs(11), color: theme.colors.foregroundMuted }}>More icons</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 2 }}>
            {found.more.map((icon) => {
              const on = !value.emoji && value.icon === icon;
              return (
                <Pressable
                  key={icon}
                  accessibilityRole="radio"
                  accessibilityLabel={icon}
                  accessibilityState={{ selected: on }}
                  onPress={() => onChange({ ...value, icon, emoji: undefined })}
                  style={choice(on)}
                >
                  <Icon name={icon} size={14} color={tint} />
                </Pressable>
              );
            })}
          </View>
        </>
      ) : typed.trim() && found.picks.length === 0 ? (
        <Text style={{ fontSize: fs(11), color: theme.colors.foregroundMuted }}>No icon matches.</Text>
      ) : null}
      <TextInput
        value={value.emoji ?? ""}
        onChangeText={(text) => onChange({ ...value, emoji: Array.from(text.trim()).slice(0, 2).join("") || undefined })}
        placeholder={"Or type an emoji (for example \u{1F680})"}
        placeholderTextColor={theme.colors.foregroundMuted}
        style={{ height: compact ? 40 : 30, paddingHorizontal: 8, borderRadius: 8, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface0, color: theme.colors.foreground, fontSize: fs(13) }}
      />
    </View>
  );
}

/** An item's style, following the synced settings. */
export function useTreeStyle(key: string): TreeStyle | undefined {
  const store = getStore();
  return useSyncExternalStore(store.subscribe, () => store.getSnapshot().prefs.treeStyles[key]);
}
