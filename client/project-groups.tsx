// The heading of a project in the project list: a bar in the project's colour, its icon (Paseo's project logo or
// lettered square on Paseo 0.21, else a folder, unless you chose one), name, how many
// chats it has and how many need you, fold, and + for a new workspace. Hold or right-click it for its icon
// and colour (prefs.treeStyles, synced). Layout after tliser/paseo-workspace-organizer.
import type { PluginTheme } from "@getpaseo/plugin";
import type { ProjectIconProps } from "@getpaseo/plugin/client/ui";
import { Icon } from "@getpaseo/plugin/client/ui";
import * as pluginUi from "@getpaseo/plugin/client/ui";
import { useRef, useState, type ComponentType } from "react";
import { Pressable, Text, View } from "react-native";
import type { ProjectGroup } from "./by-project";
import { useFontScale } from "./font-scale";
import { usePaseoNavigation, useProjectRefs } from "./navigation";
import { useContextMenu } from "./row-menu";
import { setTreeStyle, TreeIcon, treeColor, TreeStyleEditor, useTreeStyle, type TreeStyle } from "./tree-style";

// Paseo 0.21 renders a project's own icon; older apps lack it, so the folder stays there.
const PaseoProjectIcon: ComponentType<ProjectIconProps> | null =
  "ProjectIcon" in pluginUi && typeof pluginUi.ProjectIcon === "function" ? (pluginUi.ProjectIcon as ComponentType<ProjectIconProps>) : null;

export function ProjectHeading({
  theme,
  compact,
  group,
  projectId,
  showHost,
  folded,
  onToggle,
  preview = false,
}: {
  theme: PluginTheme;
  compact: boolean;
  group: ProjectGroup;
  /** Paseo's id of the project, when a workspace of it is known; needed for "New workspace". */
  projectId: string | undefined;
  /** Several hosts are listed: the host's name follows the project's. */
  showHost: boolean;
  folded: boolean;
  onToggle(): void;
  /** In the settings preview: the heading does nothing when pressed or held. */
  preview?: boolean;
}) {
  const fs = useFontScale(theme);
  const nav = usePaseoNavigation();
  const styleKey = `project:${group.key}`;
  const saved = useTreeStyle(styleKey);
  // While the editor is open the heading shows its draft; Cancel drops it.
  const [draft, setDraft] = useState<TreeStyle | null>(null);
  const look = draft ?? saved;
  const tint = treeColor(look, theme);
  const projectRef = useProjectRefs().find((ref) => ref.hostId === group.hostId && ref.id === projectId);
  const node = useRef<View>(null);
  useContextMenu(node, () => {
    if (!preview) setDraft(saved ?? {});
  });
  const c = theme.colors;
  const size = compact ? 32 : 22;
  return (
    <View style={{ marginTop: 6 }}>
      <Pressable
        ref={node}
        accessibilityRole="button"
        accessibilityLabel={`${group.name}, ${group.rows.length} chats${group.unread ? `, ${group.unread} need you` : ""}. ${folded ? "Show" : "Hide"} its chats.`}
        accessibilityState={{ expanded: !folded }}
        accessibilityHint="Long press for its icon and colour"
        onPress={onToggle}
        onLongPress={preview ? undefined : () => setDraft(saved ?? {})}
        style={({ pressed }) => ({
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingLeft: 9,
          paddingRight: 6,
          paddingVertical: compact ? 8 : 5,
          borderLeftWidth: 3,
          borderLeftColor: tint ?? c.border,
          borderTopWidth: 1,
          borderTopColor: c.border,
          backgroundColor: c.surface1,
          opacity: pressed ? 0.7 : 1,
        })}
      >
        {PaseoProjectIcon && projectRef && !look?.icon && !look?.emoji ? (
          <PaseoProjectIcon project={projectRef} size={Math.round(fs(14))} displayName={group.name} />
        ) : (
          <TreeIcon style={look} fallback="Folder" color={tint ?? c.foregroundMuted} size={fs(13)} />
        )}
        <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: fs(13), fontWeight: "600", color: c.foreground }}>
          {group.name}
        </Text>
        {showHost ? (
          <Text numberOfLines={1} style={{ flexShrink: 2, fontSize: fs(11), color: c.foregroundMuted }}>
            {group.hostLabel}
          </Text>
        ) : null}
        <View style={{ paddingHorizontal: 6, borderRadius: 9, backgroundColor: c.surface2 }}>
          <Text style={{ fontSize: fs(11), fontWeight: "600", color: c.foregroundMuted }}>{group.rows.length}</Text>
        </View>
        <View style={{ flex: 1 }} />
        {group.unread > 0 ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
            <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: c.accent }} />
            <Text style={{ fontSize: fs(12), fontWeight: "600", color: c.accent }}>{group.unread}</Text>
          </View>
        ) : null}
        <Icon name={folded ? "ChevronRight" : "ChevronDown"} size={13} color={c.foregroundMuted} />
        {nav && projectId ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`New workspace in ${group.name}`}
            onPress={() => void nav.newWorkspace(group.hostId, projectId)}
            hitSlop={4}
            style={({ pressed }) => ({ width: size, height: size, alignItems: "center", justifyContent: "center", borderRadius: 6, opacity: pressed ? 0.5 : 1 })}
          >
            <Icon name="Plus" size={14} color={c.foregroundMuted} />
          </Pressable>
        ) : null}
      </Pressable>
      {draft ? (
        <TreeStyleEditor
          theme={theme}
          compact={compact}
          value={draft}
          // With Paseo's own icon as the default no pick is marked until you choose one.
          fallbackIcon={PaseoProjectIcon && projectRef ? "" : "Folder"}
          onChange={setDraft}
          onDone={() => {
            setTreeStyle(styleKey, draft);
            setDraft(null);
          }}
          onCancel={() => setDraft(null)}
          onReset={() => {
            setTreeStyle(styleKey, null);
            setDraft(null);
          }}
        />
      ) : null}
    </View>
  );
}
