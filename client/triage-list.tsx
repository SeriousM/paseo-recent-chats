import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { cloneElement, createContext, Fragment, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentType, type ReactElement, type ReactNode } from "react";
import * as pluginUi from "@getpaseo/plugin/client/ui";
import { Animated, Easing, PanResponder, Platform, Pressable, Text, View, type ViewStyle } from "react-native";
import { chatTitle, formatReminder, hostColors, reminderChoices, withAlpha } from "./format";
import { groupByProject } from "./by-project";
import { ProjectHeading } from "./project-groups";
import { InboxCard } from "./inbox-actions";
import { columnChars, phoneLines, shownNext, tokenMono, tokenText, tokenValue, visibleLines } from "./row-layout";
import { openPluginSettings } from "./runtime";
import type { Led, TriageResult, TriageRow } from "./triage";
import type { RowToken, RowTokenId } from "../shared/layout";
import type { StoreSnapshot } from "./store";
import { hostGroupKey, sectionGroupKey, toggleCollapsed, useCollapsed } from "./collapsed";
import { useOpenChat } from "./open-chat";
import { RenameField } from "./rename-field";
import { addGroup, toggleInGroup } from "./chat-groups";
import { useFontScale } from "./font-scale";
import { useHasDraft } from "./drafts";
import { useRevealRequest } from "./reveal";
import { setTreeStyle, TreeIcon, TreeStyleEditor, treeColor, useTreeStyle, type TreeStyle } from "./tree-style";
import type { Section } from "../shared/sections";
import { PROVIDER_ICONS } from "./provider-icons";
import { copyText, MenuButton, MenuView, useContextMenu, type MenuGroups } from "./row-menu";
import { getStore } from "./runtime";
import { moveInOrder } from "./order";
import { useNumberedChats, useNumbersShown } from "./numbered";
import { usePaseoNavigation } from "./navigation";

/** Hover this long on a row before its full-names card shows. */
const CARD_DELAY_MS = 450;
/** A phone swipe this far marks read (left) or Later (right); the row slides at most SWIPE_MAX. */
const SWIPE_DONE = 72;
const SWIPE_MAX = 120;

type ListSection = Section | "hidden";

const HEADINGS: Record<ListSection, string> = {
  hidden: "Hidden",
  pinned: "Pinned",
  unread: "Needs you",
  running: "Running",
  inactive: "Inactive",
};

/** How strongly a quiet row (running, read, hidden) recedes. */
const DIM_OPACITY = 0.55;

const MONO = Platform.select({ ios: "Menlo", android: "monospace", default: "ui-monospace, Menlo, Consolas, monospace" });

/** The native animation driver does not exist on web; react-native-web would warn and fall back anyway. */
const NATIVE_DRIVER = Platform.OS !== "web";

/** Hex surface colour -> true when it is a dark theme. Unparseable values count as dark. */
export function isDark(hex: string): boolean {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match?.[1]) return true;
  const value = parseInt(match[1], 16);
  const luminance = 0.2126 * ((value >> 16) & 255) + 0.7152 * ((value >> 8) & 255) + 0.0722 * (value & 255);
  return luminance < 140;
}

/**
 * Paseo's own sidebar status-dot colours (`statusDot*` in the app's styles/theme.ts, mapped by its
 * getStatusDotColor). The plugin theme does not carry them, so they are copied here per light and dark.
 */
const STATUS_DOT = {
  light: { asking: "#b37824", failed: "#f12e2f", running: "#268ae0", ready: "#299f51" },
  dark: { asking: "#db932e", failed: "#f7796d", running: "#5caaf6", ready: "#35c264" },
} as const;

/** As in Paseo: asking (a question or permission) amber, failed red, running blue, ready (finished, unseen) green; inactive grey. */
export function ledColor(theme: PluginTheme, led: Led): string {
  const dots = STATUS_DOT[isDark(theme.colors.surface0) ? "dark" : "light"];
  switch (led) {
    case "permission":
      return dots.asking;
    case "error":
      return dots.failed;
    case "running":
    case "waiting":
      return dots.running;
    case "finished":
      return dots.ready;
    default:
      return theme.colors.foregroundMuted;
  }
}

/** Paseo's running ring: one turn in 0.9 s, as in its session tabs (app components/status-ring). */
const RING_PERIOD_MS = 900;
/** The "?" of a chat asking you fades out and back in this slowly. */
const ASK_PULSE_MS = 900;

// Done and failed as 12x12 SVG paths. Done is a plain tick: bold while the agent is loaded, thin once released.
// Failed: a filled triangle with the "!" cut out (even-odd) while loaded, outlined once released.
const GLYPHS = {
  done: {
    loaded: (c: string) =>
      `<path d="M2 6.4 4.8 9.2 10 3.4" fill="none" stroke="${c}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`,
    released: (c: string) =>
      `<path d="M2.3 6.4 4.8 8.9 9.7 3.6" fill="none" stroke="${c}" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/>`,
  },
  failed: {
    loaded: (c: string) =>
      `<path fill="${c}" fill-rule="evenodd" d="M6 .6 11.5 10.9H.5ZM5.25 4.2h1.5v3.4h-1.5ZM6 8.25a.8.8 0 1 0 0 1.6a.8.8 0 1 0 0-1.6Z"/>`,
    released: (c: string) =>
      `<path d="M6 1.3 11 10.5H1Z" fill="none" stroke="${c}" stroke-width="1.2" stroke-linejoin="round"/><path d="M6 4.6V7.1" stroke="${c}" stroke-width="1.3" stroke-linecap="round"/><circle cx="6" cy="8.8" r=".75" fill="${c}"/>`,
  },
} as const;

function useLoop(active: boolean, duration: number, run: (value: Animated.Value) => Animated.CompositeAnimation) {
  const value = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!active) return;
    value.setValue(0);
    const loop = Animated.loop(run(value));
    loop.start();
    return () => loop.stop();
    // `run` only builds the animation; the loop restarts when the state or its timing changes.
  }, [active, duration, value]);
  return value;
}

/**
 * A chat's state as a symbol: Paseo's turning ring while it runs, a pulsing "?" while it asks you (a
 * question or permission request), a check when done, a warning triangle when failed. Done and failed are
 * filled while the agent is in memory and outlined once Paseo has released it. Inactive chats show how
 * they last ended, in grey.
 */
export function LedDot({
  led,
  theme,
  size = 12,
  released = false,
  failed = false,
  subAgentsRunning = false,
}: {
  led: Led;
  theme: PluginTheme;
  size?: number;
  released?: boolean;
  failed?: boolean;
  /** Its turn ended but sub-agents still run: a small blue dot on the symbol, as it is not really done. */
  subAgentsRunning?: boolean;
}) {
  const color = ledColor(theme, led);
  const spin = useLoop(led === "running", RING_PERIOD_MS, (value) =>
    Animated.timing(value, { toValue: 1, duration: RING_PERIOD_MS, easing: Easing.linear, useNativeDriver: NATIVE_DRIVER }),
  );
  const pulse = useLoop(led === "permission", ASK_PULSE_MS, (value) =>
    Animated.sequence([
      Animated.timing(value, { toValue: 1, duration: ASK_PULSE_MS, easing: Easing.inOut(Easing.ease), useNativeDriver: NATIVE_DRIVER }),
      Animated.timing(value, { toValue: 0, duration: ASK_PULSE_MS, easing: Easing.inOut(Easing.ease), useNativeDriver: NATIVE_DRIVER }),
    ]),
  );
  const glyph = led === "error" || (led === "idle" && failed) ? "failed" : "done";
  const svg = useMemo(
    () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12">${GLYPHS[glyph][released ? "released" : "loaded"](color)}</svg>`,
    [glyph, released, color],
  );
  const box = { width: size, height: size, alignItems: "center" as const, justifyContent: "center" as const };

  if (led === "running") {
    // Paseo's proportions: a centre dot of half the size, a faint track, and a brighter quarter turning on it.
    const stroke = size / 8;
    const circle = { position: "absolute" as const, width: size, height: size, borderRadius: size / 2, borderWidth: stroke };
    return (
      <View style={box}>
        <View style={[circle, { borderColor: color, opacity: 0.3 }]} />
        <Animated.View
          style={[
            circle,
            {
              borderColor: "transparent",
              borderTopColor: color,
              opacity: 0.9,
              transform: [{ rotate: spin.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] }) }],
            },
          ]}
        />
        <View style={{ width: size / 2, height: size / 2, borderRadius: size / 4, backgroundColor: color }} />
      </View>
    );
  }
  if (led === "waiting") {
    // The running ring standing still: busy on what it started, its own turn over.
    const stroke = size / 8;
    return (
      <View style={box}>
        <View style={{ position: "absolute", width: size, height: size, borderRadius: size / 2, borderWidth: stroke, borderColor: color, opacity: 0.55 }} />
        <View style={{ width: size / 2, height: size / 2, borderRadius: size / 4, backgroundColor: color, opacity: 0.55 }} />
      </View>
    );
  }
  if (led === "permission") {
    return (
      <View style={box}>
        <Animated.Text
          style={{
            color,
            fontSize: size + 2,
            lineHeight: size + 2,
            fontWeight: "800",
            opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 0.5] }),
          }}
        >
          ?
        </Animated.Text>
      </View>
    );
  }
  const dot = Math.max(5, Math.round(size * 0.5));
  return (
    <View style={box}>
      <View style={led === "idle" ? { opacity: 0.7 } : null}>
        <Icon icon={{ svg }} size={size} color={color} />
      </View>
      {subAgentsRunning ? (
        <View
          style={{
            position: "absolute",
            top: -dot / 3,
            right: -dot / 3,
            width: dot,
            height: dot,
            borderRadius: dot / 2,
            borderWidth: 1,
            borderColor: theme.colors.surface0,
            backgroundColor: ledColor(theme, "running"),
          }}
        />
      ) : null}
    </View>
  );
}

const MIN_FLEX_WIDTH = 56;
const BRANCH_ICON_SIZE = 11;
const BRANCH_ICON_GAP = 4;
const BRANCH_ICON_SPACE = BRANCH_ICON_SIZE + BRANCH_ICON_GAP;

/** Rough pixel width of `chars` characters; monospace tokens are exact, the others an average. */
function columnPixels(mono: boolean, chars: number, fontSize: number): number {
  return Math.ceil(chars * fontSize * (mono ? 0.6 : 0.56));
}

/** The harness icon of an agent's provider, as Paseo draws it; Paseo's Bot fallback for other providers. */
// Paseo 0.19 draws its own provider icons for plugins, also of providers this plugin does not know (plugin
// providers); older apps lack it, and then this plugin's own set stands in.
const PaseoProviderIcon: ComponentType<{ provider: string; hostId?: string; size?: number; color?: string }> | null =
  "ProviderIcon" in pluginUi && typeof pluginUi.ProviderIcon === "function" ? (pluginUi.ProviderIcon as never) : null;

export function ProviderIcon({ provider, hostId, size, color }: { provider: string; hostId?: string; size: number; color: string }) {
  if (PaseoProviderIcon) return <PaseoProviderIcon provider={provider} hostId={hostId} size={size} color={color} />;
  return <OwnProviderIcon provider={provider} size={size} color={color} />;
}

function OwnProviderIcon({ provider, size, color }: { provider: string; size: number; color: string }) {
  const markup = PROVIDER_ICONS[provider];
  const svg = useMemo(() => markup?.replaceAll("currentColor", color), [markup, color]);
  return svg ? <Icon icon={{ svg }} size={size} color={color} /> : <Icon name="Bot" size={size} color={color} />;
}

/** Card with the untruncated names of a row. Shown under the row while it is hovered or long-pressed. */
export function FullNamesCard({
  row,
  theme,
  showHost,
  transparency,
  floating = true,
}: {
  row: TriageRow;
  theme: PluginTheme;
  showHost: boolean;
  /** 0 = solid, 90 = almost see-through. */
  transparency: number;
  /** False lays the card out in the flow (settings preview, card layer) instead of floating under a row. */
  floating?: boolean;
}) {
  const title = chatTitle(row.title, row.provider, row.agentId);
  const alpha = 1 - Math.min(90, Math.max(0, transparency)) / 100;
  const fs = useFontScale(theme);
  const muted = theme.colors.foregroundMuted;
  const small = { fontSize: fs(11.5), color: muted };
  const style = useMemo(
    () => ({
      ...(floating
        ? { position: "absolute" as const, top: "100%" as const, left: 18, right: 6, zIndex: 30, elevation: 6, marginTop: 2 }
        : null),
      paddingVertical: 8,
      paddingHorizontal: 10,
      gap: 5,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: withAlpha(theme.colors.border, alpha),
      backgroundColor: withAlpha(theme.colors.surface2, alpha),
    }),
    [theme, alpha, floating],
  );
  const place = [row.projectName, row.workspaceName].filter(Boolean).join(" \u203A ");
  return (
    <View pointerEvents="none" style={style}>
      <Text style={{ fontSize: fs(13), fontWeight: "600", color: theme.colors.foreground }}>{title}</Text>
      {place || showHost ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Icon name="Folder" size={11} color={muted} />
          <Text style={[small, { flex: 1 }]}>{place || "-"}</Text>
          {showHost ? <Text style={[small, { fontWeight: "600" }]}>{row.hostLabel}</Text> : null}
        </View>
      ) : null}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <ProviderIcon provider={row.provider} hostId={row.hostId} size={11} color={muted} />
        <Text numberOfLines={1} style={[small, { flexShrink: 0 }]}>
          {row.agentName}
        </Text>
        {row.branch ? (
          <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 4 }}>
            <Icon name="GitBranch" size={11} color={muted} />
            <Text numberOfLines={1} style={[small, { flexShrink: 1, fontFamily: MONO }]}>
              {row.branch}
            </Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

interface CardLayerApi {
  /** "card": under the row, nearly its width. "tip": a small label under the owner, its right edge aligned. */
  show(owner: View, card: ReactNode, place?: "card" | "tip"): void;
  hide(owner: View): void;
  /** Opens a row's ⋮ menu under `anchor` (its button, or the row for a right-click or long press). */
  openMenu(anchor: View, menu: { theme: PluginTheme; compact: boolean; title: string; groups: MenuGroups }): void;
}

const CardLayerContext = createContext<CardLayerApi | null>(null);

/** Opens a row's menu, or null outside a CardLayer (no menus there, e.g. the settings previews). */
export function useMenuOpener(): CardLayerApi["openMenu"] | null {
  return useContext(CardLayerContext)?.openMenu ?? null;
}

/** Rough height of an open menu, to decide whether it opens below or above its anchor. */
function menuHeight(groups: MenuGroups): number {
  const visible = groups.map((group) => group.filter(Boolean)).filter((group) => group.length > 0);
  return visible.reduce((sum, group) => sum + group.length * 30, 0) + visible.length * 9 + 8;
}

/**
 * Draws the full-names card of a hovered row, button tooltips and row menus above everything in the list.
 * React Native Web gives every view its own stacking order, so a card inside its row is covered by whatever
 * comes after the row's section or workspace. Wrap the whole surface in this, outside its scroll area, so a
 * menu is not cut off where the list ends; an inner layer then uses the outer one.
 */
export function CardLayer({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  const outer = useContext(CardLayerContext);
  const container = useRef<View>(null);
  const size = useRef({ width: 0, height: 0 });
  const [card, setCard] = useState<{ owner: View; node: ReactNode; style: ViewStyle } | null>(null);
  const [menu, setMenu] = useState<{ props: Parameters<CardLayerApi["openMenu"]>[1]; style: ViewStyle } | null>(null);
  const closeMenu = useMemo(() => () => setMenu(null), []);
  const api = useMemo<CardLayerApi>(
    () => ({
      show(owner, node, place = "card") {
        const root = container.current;
        if (!root) return;
        owner.measureLayout(
          root,
          (x, y, width, height) =>
            setCard({
              owner,
              node,
              style:
                place === "tip"
                  ? { top: y + height + 4, right: Math.max(0, size.current.width - x - width) }
                  : { top: y + height + 2, left: x + 18, width: Math.max(160, width - 24) },
            }),
          () => {},
        );
      },
      hide(owner) {
        setCard((current) => (current?.owner === owner ? null : current));
      },
      openMenu(anchor, props) {
        setCard(null);
        const root = container.current;
        if (!root) return;
        anchor.measureLayout(
          root,
          (x, y, width, height) => {
            const right = Math.max(4, size.current.width - x - width);
            const tall = menuHeight(props.groups);
            // Below the anchor when it fits, else above it, so the end of the list does not cut it off.
            const below = y + height + 2 + tall <= size.current.height || y < tall;
            setMenu({ props, style: below ? { top: y + height + 2, right } : { top: Math.max(0, y - tall - 2), right } });
          },
          () => setMenu({ props, style: { top: 0, right: 4 } }),
        );
      },
    }),
    [],
  );
  if (outer) return <>{children}</>;
  return (
    <CardLayerContext.Provider value={api}>
      <View
        ref={container}
        style={style}
        onLayout={(event) => {
          size.current = { width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height };
        }}
      >
        {children}
        {card ? (
          <View pointerEvents="none" style={[{ position: "absolute", zIndex: 30 }, card.style]}>
            {card.node}
          </View>
        ) : null}
        {menu ? (
          <View style={[{ position: "absolute", zIndex: 40 }, menu.style]}>
            <MenuView {...menu.props} onClose={closeMenu} />
          </View>
        ) : null}
      </View>
    </CardLayerContext.Provider>
  );
}

/** Hover this long before a tooltip shows. */
const TIP_DELAY_MS = 600;

/**
 * An icon button whose label appears as a tooltip after the pointer rests on it (web and desktop). The
 * label is also its accessibility label. Needs a CardLayer around it for the tooltip.
 */
export function TipButton({
  theme,
  compact,
  icon,
  label,
  onPress,
}: {
  theme: PluginTheme;
  compact: boolean;
  icon: string;
  label: string;
  onPress(): void;
}) {
  const node = useRef<View>(null);
  const layer = useContext(CardLayerContext);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fs = useFontScale(theme);
  const hide = () => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (node.current) layer?.hide(node.current);
  };
  useEffect(() => hide, []);
  const tip = (
    <View style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface2 }}>
      <Text numberOfLines={1} style={{ fontSize: fs(11), color: theme.colors.foreground }}>
        {label}
      </Text>
    </View>
  );
  return (
    <Pressable
      ref={node}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => {
        hide();
        onPress();
      }}
      onHoverIn={() => {
        hide();
        timer.current = setTimeout(() => {
          if (node.current) layer?.show(node.current, tip, "tip");
        }, TIP_DELAY_MS);
      }}
      onHoverOut={hide}
      hitSlop={4}
      style={({ pressed }) => ({ padding: compact ? 8 : 4, borderRadius: 6, opacity: pressed ? 0.6 : 1 })}
    >
      <Icon name={icon} size={compact ? 14 : 12} color={theme.colors.foregroundMuted} />
    </Pressable>
  );
}

export interface RowViewProps {
  row: TriageRow;
  theme: PluginTheme;
  compact: boolean;
  showHost: boolean;
  /** Colour name the user picked for this row's host in Paseo; undefined when none. */
  hostColor: string | undefined;
  /** Enabled tokens per line, in display order. */
  lines: readonly (readonly RowToken[])[];
  /** Column widths in characters for capped tokens (see columnChars). */
  columns: Partial<Record<RowTokenId, number>>;
  current: boolean;
  /** Hover and long press reveal the full names. Off in the settings preview, which has no room for the card. */
  fullNames?: boolean;
  /** How see-through the full-names card is, 0-90 percent. */
  cardTransparency?: number;
  onOpen(row: TriageRow): void;
  onMarkRead(keys: readonly string[]): void;
  /** Later: mark an inactive chat unread. */
  onMarkUnread(key: string): void;
  /** Pin or unpin the chat. */
  onSetPinned(key: string, pinned: boolean): void;
  /** Present where chats can be renamed: Rename in the row's ⋮ menu opens a title field. */
  onRename?: (key: string, title: string) => Promise<void>;
  /** A row inside the Projects tree, under its workspace: its menu leaves out what the workspace row offers. */
  inTree?: boolean;
  /** Paseo's narrow (phone) layout: names on the second line, swipes instead of the read, Later and pin buttons. */
  narrow?: boolean;
  /** Its place in Needs you (1-9): shown on the row while Alt+Shift is held, see numbered.ts. */
  number?: number;
  /** Chosen with the arrow keys in a popup's list: framed in the accent colour. */
  selected?: boolean;
  /** Opens the title field when this changes to a new request id (Alt+R); undefined for none. */
  renameNow?: number;
  /** The title field closed (saved or cancelled). */
  onRenameEnd?: () => void;
}

type SwipeChoice = StoreSnapshot["prefs"]["swipeLeft"];
interface SwipeAction {
  run(): void;
  icon: string;
  label: string;
  color: string;
}

/** A chat's row, followed by its sub-agents that ask you something, each indented under it. */
export function TriageRowView(props: RowViewProps) {
  const children = props.row.children;
  if (!children?.length) return <ChatRow {...props} />;
  return (
    <View>
      <ChatRow {...props} />
      {children.map((child) => (
        <View key={child.key} style={{ flexDirection: "row", alignItems: "center", paddingLeft: 12 }}>
          <Icon name="CornerDownRight" size={12} color={props.theme.colors.foregroundMuted} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <ChatRow {...props} row={child} current={false} nested />
          </View>
        </View>
      ))}
    </View>
  );
}

function ChatRow({
  row,
  theme,
  compact,
  showHost,
  hostColor,
  lines: layoutLines,
  columns,
  current,
  fullNames = true,
  cardTransparency = 0,
  onOpen,
  onMarkRead,
  onMarkUnread,
  onSetPinned,
  onRename: renameChat,
  nested = false,
  inTree = false,
  narrow = false,
  number,
  selected = false,
  renameNow,
  onRenameEnd,
}: RowViewProps & {
  /** A sub-agent listed under its parent: no pin, read or Later buttons, no renaming. */
  nested?: boolean;
}) {
  const onRename = nested ? undefined : renameChat;
  const numbersShown = useNumbersShown();
  const draft = useHasDraft(row.key);
  const lines = useMemo(() => (narrow ? phoneLines(layoutLines) : layoutLines), [narrow, layoutLines]);
  // Phones swipe instead of pressing small buttons; what each direction does is a setting. The ⋮ menu offers it too.
  const swipeLeftChoice = useSyncExternalStore(getStore().subscribe, () => getStore().getSnapshot().prefs.swipeLeft);
  const swipeRightChoice = useSyncExternalStore(getStore().subscribe, () => getStore().getSnapshot().prefs.swipeRight);
  // A held chat (opened and read, kept grey in Needs you until another chat opens) is read: it offers Later.
  const unread = row.bucket === "unread" && row.led !== "idle";
  const swipeAction = (choice: SwipeChoice): SwipeAction | null => {
    switch (choice) {
      case "read":
        return unread ? { run: () => onMarkRead([row.key]), icon: "Check", label: "Read", color: ledColor(theme, "finished") } : null;
      case "later":
        return unread ? null : { run: () => onMarkUnread(row.key), icon: "Clock", label: "Later", color: theme.colors.foregroundMuted };
      case "pin":
        return { run: () => onSetPinned(row.key, !row.pinned), icon: row.pinned ? "PinOff" : "Pin", label: row.pinned ? "Unpin" : "Pin", color: theme.colors.accent };
      case "hide":
        return { run: () => getStore().setHidden(row.key, !row.parked), icon: row.parked ? "Eye" : "EyeOff", label: row.parked ? "Show" : "Hide", color: theme.colors.foregroundMuted };
      default:
        return null;
    }
  };
  const leftAction = swipeAction(swipeLeftChoice);
  const rightAction = swipeAction(swipeRightChoice);
  const swipeLeft = leftAction?.run ?? null;
  const swipeRight = rightAction?.run ?? null;
  const swipeActions = useRef({ left: swipeLeft, right: swipeRight });
  swipeActions.current = { left: swipeLeft, right: swipeRight };
  const [swipe, setSwipe] = useState(0);
  const swiper = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_event, gesture) => Math.abs(gesture.dx) > 14 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 2,
        onPanResponderTerminationRequest: () => false,
        onPanResponderMove: (_event, gesture) => {
          const { left, right } = swipeActions.current;
          setSwipe(Math.max(left ? -SWIPE_MAX : 0, Math.min(right ? SWIPE_MAX : 0, gesture.dx)));
        },
        onPanResponderRelease: (_event, gesture) => {
          const { left, right } = swipeActions.current;
          if (gesture.dx <= -SWIPE_DONE) left?.();
          else if (gesture.dx >= SWIPE_DONE) right?.();
          setSwipe(0);
        },
        onPanResponderTerminate: () => setSwipe(0),
      }),
    [],
  );
  const hostTint = hostColors(hostColor, isDark(theme.colors.surface0));
  const title = chatTitle(row.title, row.provider, row.agentId);
  const fs = useFontScale(theme);
  const fontSize = fs(compact ? 14 : 13);
  const smallFont = fs(compact ? 12 : 11);
  const gap = compact ? 8 : 6;
  const styles = useMemo(
    () => ({
      row: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap,
        minHeight: compact ? 48 : 32,
        paddingVertical: 3,
        paddingLeft: compact ? 10 : 8,
        paddingRight: 6,
        borderRadius: 8,
        // The open chat gets a faint accent wash: no line, so it does not compete with the Needs you frame.
        backgroundColor: current ? withAlpha(theme.colors.accent, 0.14) : "transparent",
      },
      body: { flex: 1, minWidth: 0, gap: 2 },
      line: { flexDirection: "row" as const, flexWrap: "wrap" as const, alignItems: "center" as const, columnGap: gap, rowGap: 2 },
      host: { paddingVertical: 1, paddingHorizontal: 5, borderRadius: 5, alignItems: "center" as const },
      hostText: { fontSize: fs(10), fontWeight: "600" as const },
      // Plain icons, the size of the tree's pin buttons: no outline, so they do not compete with the row.
      check: {
        width: compact ? 32 : 20,
        height: compact ? 32 : 20,
        alignItems: "center" as const,
        justifyContent: "center" as const,
      },
    }),
    [theme, compact, current, gap, fs],
  );
  const state = row.bucket === "unread" ? "unread" : row.bucket === "running" ? (row.led === "waiting" ? "waiting" : "running") : "inactive";
  // The full names appear while the pointer rests on the row (desktop) or after a long press (touch, where
  // long press renames instead when renaming is offered).
  const [showFull, setShowFull] = useState(false);
  // The card waits a moment, so moving the pointer across the list does not flash cards.
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelHover = () => {
    if (hoverTimer.current !== null) {
      clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
    }
  };
  useEffect(() => cancelHover, []);
  // The title field (Rename), or the name field of a new group holding this chat.
  const [editing, setEditing] = useState<"title" | "group" | null>(null);
  // The chat's own icon and colour (synced, like a project's); while the editor is open the row shows its draft.
  const styleKey = `chat:${row.key}`;
  const savedStyle = useTreeStyle(styleKey);
  const [styleDraft, setStyleDraft] = useState<TreeStyle | null>(null);
  const look = styleDraft ?? savedStyle;
  const rowNode = useRef<View>(null);
  // Alt+J: the row of the chat on screen scrolls into view, once the list unfolded it.
  const reveal = useRevealRequest();
  useEffect(() => {
    if (!reveal || reveal.key !== row.key) return;
    const timer = setTimeout(
      () => (rowNode.current as unknown as { scrollIntoView?(options: object): void } | null)?.scrollIntoView?.({ block: "center" }),
      80,
    );
    return () => clearTimeout(timer);
  }, [reveal?.id]);
  // Running and read rows recede (the status symbol stays bright), so what needs you stands out.
  const dimQuiet = useSyncExternalStore(getStore().subscribe, () => getStore().getSnapshot().prefs.dimQuietRows);
  const dim = dimQuiet && (row.bucket !== "unread" || row.led === "idle");
  useEffect(() => {
    if (renameNow === undefined || !onRename) return;
    setEditing("title");
    // A row further down the popup's list is scrolled to, once the popup has its size (web and desktop).
    const timer = setTimeout(
      () => (rowNode.current as unknown as { scrollIntoView?(options: object): void } | null)?.scrollIntoView?.({ block: "nearest" }),
      100,
    );
    return () => clearTimeout(timer);
  }, [renameNow, onRename]);
  // The row chosen with the arrow keys is scrolled into view, so the choice stays visible (web and desktop).
  useEffect(() => {
    if (!selected) return;
    (rowNode.current as unknown as { scrollIntoView?(options: object): void } | null)?.scrollIntoView?.({ block: "nearest" });
  }, [selected]);
  const layer = useContext(CardLayerContext);
  const cardShown = showFull && fullNames === true && !editing;
  // In a card layer the card is drawn on top of the whole list; without one (settings preview) under the row.
  useEffect(() => {
    const owner = rowNode.current;
    if (!layer || !owner) return;
    if (!cardShown) {
      layer.hide(owner);
      return;
    }
    layer.show(owner, <FullNamesCard row={row} theme={theme} showHost={showHost} transparency={cardTransparency} floating={false} />);
    return () => layer.hide(owner);
  }, [layer, cardShown, row, theme, showHost, cardTransparency]);
  // The ⋮ menu (button, right-click, long press) holds every action on the chat, Rename included.
  const openMenuAt = useMenuOpener();
  const nav = usePaseoNavigation();
  const menuButton = useRef<View>(null);
  const openMenu = openMenuAt && !nested
    ? (anchor: View | null) => {
        cancelHover();
        setShowFull(false);
        const at = anchor ?? rowNode.current;
        if (!at) return;
        const store = getStore();
        // The keys act on the chat on screen (desktop and web); shown here so they can be found.
        const keys = Platform.OS === "web" && !compact;
        const shortcut = (combo: string) => (keys ? { hint: combo } : null);
        openMenuAt(at, {
          theme,
          compact,
          title,
          groups: [
            [
              { label: "Open", icon: "ExternalLink", onPress: () => onOpen(row) },
              nav && row.workspaceId && !inTree
                ? { label: "Open workspace", icon: "FolderOpen", onPress: () => nav.openWorkspace(row.hostId, row.workspaceId as string) }
                : null,
              onRename ? { label: "Rename", icon: "Pencil", onPress: () => setEditing("title"), ...shortcut("Alt+R") } : null,
              { label: "Icon and color\u2026", icon: "Palette", onPress: () => setStyleDraft(savedStyle ?? {}) },
              {
                label: "Groups",
                icon: "Tags",
                submenu: [
                  store.getSnapshot().prefs.chatGroups.map((group) => ({
                    label: group.name,
                    icon: group.chats.includes(row.key) ? "SquareCheck" : "Square",
                    onPress: () => store.updatePrefs({ chatGroups: toggleInGroup(store.getSnapshot().prefs.chatGroups, group.id, row.key) }),
                  })),
                  [{ label: "New group\u2026", icon: "Plus", onPress: () => setEditing("group") }],
                ],
              },
            ],
            [
              { label: row.pinned ? "Unpin" : "Pin", icon: row.pinned ? "PinOff" : "Pin", onPress: () => onSetPinned(row.key, !row.pinned), ...shortcut("Alt+P") },
              unread
                ? { label: "Mark as read", icon: "Check", onPress: () => onMarkRead([row.key]) }
                : { label: "Later (mark unread)", icon: "Clock", onPress: () => onMarkUnread(row.key), ...shortcut("Alt+L") },
            ],
            [
              // Remind me: read now, back in Needs you at the chosen time.
              {
                label: "Remind me",
                icon: "AlarmClock",
                hint: row.remindAt !== undefined ? formatReminder(row.remindAt, Date.now()) : undefined,
                submenu: [
                  reminderChoices(Date.now()).map((choice) => ({
                    label: choice.label,
                    icon: "AlarmClock",
                    onPress: () => store.remindLater(row.key, choice.at),
                  })),
                  [row.remindAt !== undefined ? { label: "Cancel reminder", icon: "AlarmClockOff", onPress: () => store.cancelReminder(row.key) } : null],
                ],
              },
              row.parked
                ? { label: "Unhide", icon: "Eye", onPress: () => store.setHidden(row.key, false) }
                : { label: "Hide", icon: "EyeOff", onPress: () => store.setHidden(row.key, true) },
            ],
            [
              {
                label: "Reload session",
                icon: "RotateCw",
                hint: row.bucket === "running" ? "stops the turn" : undefined,
                onPress: () => store.reloadChat(row.key),
              },
              copyText ? { label: "Copy title", icon: "Copy", onPress: () => copyText?.(title) } : null,
              copyText ? { label: "Copy agent id", icon: "FingerprintPattern", onPress: () => copyText?.(row.agentId) } : null,
            ],
            [
              {
                label: "Archive chat",
                icon: "Archive",
                danger: true,
                confirm: row.bucket === "running" ? "This chat is still running. Archiving it stops the agent." : undefined,
                onPress: () => store.archiveChat(row.key),
              },
            ],
          ],
        });
      }
    : null;
  const latestMenu = useRef(openMenu);
  latestMenu.current = openMenu;
  useContextMenu(rowNode, () => latestMenu.current?.(null));
  const renderToken = (token: RowToken): ReactElement | null => {
    if (token.id === "led")
      return (
        <LedDot
          key="led"
          led={row.ownLed ?? row.led}
          released={row.released}
          failed={row.failed}
          subAgentsRunning={(row.runningSubAgents ?? 0) > 0}
          theme={theme}
        />
      );
    if (token.id === "host" && !showHost) return null;
    const text = tokenText(row, token);
    const mono = tokenMono(token);
    const chars = columns[token.id];
    if (chars === 0) return null;
    if (token.id === "host") {
      return (
        <View
          key="host"
          style={[
            styles.host,
            {
              backgroundColor: hostTint?.background ?? theme.colors.surface2,
              ...(chars ? { width: Math.ceil(chars * 6.2) + 10 } : null),
            },
          ]}
        >
          <Text
            numberOfLines={1}
            style={[styles.hostText, { color: hostTint?.text ?? theme.colors.foregroundMuted, fontFamily: mono ? MONO : undefined }]}
          >
            {text}
          </Text>
        </View>
      );
    }
    // Unlimited text takes the rest of the line but never less than MIN_FLEX_WIDTH: below that it wraps to
    // the next visual line instead of vanishing.
    const fixed =
      chars === undefined
        ? { flexGrow: 1, flexShrink: 1, flexBasis: MIN_FLEX_WIDTH, minWidth: 0 }
        : { width: columnPixels(mono, chars, smallFont) };
    const isTitle = token.id === "title";
    // Branch and agent carry an icon (git branch, the agent's harness) before their text.
    const lead =
      token.id === "branch" ? (
        <Icon name="GitBranch" size={BRANCH_ICON_SIZE} color={theme.colors.foregroundMuted} />
      ) : token.id === "agent" ? (
        <ProviderIcon provider={row.provider} hostId={row.hostId} size={BRANCH_ICON_SIZE} color={theme.colors.foregroundMuted} />
      ) : null;
    if (lead) {
      // No value: no icon. A capped column keeps its width so the tokens after it stay in column.
      if (text.length === 0) {
        return chars === undefined ? null : (
          <View key={token.id} style={{ width: columnPixels(mono, chars, smallFont) + BRANCH_ICON_SPACE }} />
        );
      }
      return (
        <View
          key={token.id}
          style={[
            chars === undefined ? fixed : { width: columnPixels(mono, chars, smallFont) + BRANCH_ICON_SPACE },
            { flexDirection: "row", alignItems: "center", gap: BRANCH_ICON_GAP },
          ]}
        >
          {lead}
          <Text
            numberOfLines={1}
            style={{ flex: 1, minWidth: 0, fontSize: smallFont, fontFamily: mono ? MONO : undefined, color: theme.colors.foregroundMuted }}
          >
            {text}
          </Text>
        </View>
      );
    }
    // A catch-up's next step carries a "Next" tag, so it is not mistaken for the agent's own words.
    if (token.id === "reply" && shownNext(row) !== null) {
      return (
        <View key="reply" style={[fixed, { flexDirection: "row", alignItems: "center", gap: 5 }]}>
          <Text style={{ fontSize: smallFont - 1.5, fontWeight: "700", letterSpacing: 0.4, color: theme.colors.accent }}>NEXT</Text>
          <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, fontSize: smallFont, color: theme.colors.foregroundMuted }}>
            {text}
          </Text>
        </View>
      );
    }
    // A waiting chat counts all it waits on (sub-agents, background work, PR watches), others their running sub-agents.
    const waitingOn = isTitle && (row.ownLed ?? row.led) === "waiting" ? (row.waitingOn ?? 0) : 0;
    const subs = waitingOn || (isTitle ? (row.runningSubAgents ?? 0) : 0);
    const drafted = isTitle && draft;
    const waiting = isTitle ? (row.queued ?? 0) : 0;
    const reminder = isTitle ? row.remindAt : undefined;
    // Its own icon after the title, in its colour (an emoji keeps its own).
    const marked = isTitle && look !== undefined && Boolean(look.icon || look.emoji || look.color);
    const textNode = (
      <Text
        key={token.id}
        numberOfLines={1}
        style={[
          subs > 0 || drafted || marked || waiting > 0 || reminder !== undefined ? { flexShrink: 1, minWidth: 0 } : fixed,
          {
            fontSize: isTitle ? fontSize : smallFont,
            fontFamily: mono ? MONO : undefined,
            // White while the chat waits for you (unread); grey once read, also the open chat held in Needs you.
            // Only the chat's own unread light counts: not a sub-agent's question, not its own running.
            color: isTitle && row.bucket === "unread" && !["idle", "running", "waiting"].includes(row.ownLed ?? row.led) ? theme.colors.foreground : theme.colors.foregroundMuted,
          },
        ]}
      >
        {text}
      </Text>
    );
    if (subs === 0 && !drafted && !marked && waiting === 0 && reminder === undefined) return textNode;
    // A pencil after the title while its composer holds unsent text; running sub-agents that are not
    // listed: a blue "+N".
    return (
      <View key={token.id} style={[fixed, { flexDirection: "row", alignItems: "center", gap: 6 }]}>
        {textNode}
        {marked ? (
          <View style={{ flexShrink: 0 }}>
            <TreeIcon style={look} fallback="MessageSquare" color={treeColor(look, theme) ?? theme.colors.foregroundMuted} size={smallFont + 1} />
          </View>
        ) : null}
        {reminder !== undefined ? (
          <View accessible accessibilityLabel={`Reminder at ${formatReminder(reminder, Date.now())}`} style={{ flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 3 }}>
            <Icon name="AlarmClock" size={smallFont} color={theme.colors.foregroundMuted} />
            <Text style={{ fontSize: smallFont, color: theme.colors.foregroundMuted }}>{formatReminder(reminder, Date.now())}</Text>
          </View>
        ) : null}
        {waiting > 0 ? (
          <View accessible accessibilityLabel={`${waiting} queued message${waiting === 1 ? "" : "s"}`} style={{ flexShrink: 0 }}>
            <Icon name="Layers" size={smallFont} color={theme.colors.accent} />
          </View>
        ) : null}
        {drafted ? (
          <View accessible accessibilityLabel="Unsent draft" style={{ flexShrink: 0 }}>
            <Icon name="PencilLine" size={smallFont} color={theme.colors.statusWarning} />
          </View>
        ) : null}
        {subs > 0 ? (
        <Text
          accessibilityLabel={waitingOn ? `Waiting on ${subs} task${subs === 1 ? "" : "s"}` : `${subs} running sub-agent${subs === 1 ? "" : "s"}`}
          style={{ fontSize: smallFont, fontWeight: "600", color: ledColor(theme, "running") }}
        >
          {`+${subs}`}
        </Text>
        ) : null}
      </View>
    );
  };

  // Lines after the first start under the first line's leading host tag and light, so text stays in column.
  const first = lines[0] ?? [];
  let indent = 0;
  for (const token of first) {
    if (token.id !== "host" && token.id !== "led") break;
    if (token.id === "led") indent += 10 + gap;
    else if (showHost) {
      const chars = columns.host;
      indent += (chars ? Math.ceil(chars * 6.2) + 10 : 44) + gap;
    }
  }
  const hasContent = (line: readonly RowToken[]) =>
    line.some((token) => token.id === "led" || (token.id === "host" ? showHost : tokenValue(row, token.id).length > 0));

  const pressable = (
    <Pressable
      ref={rowNode}
      accessibilityRole="button"
      accessibilityLabel={`${row.hostLabel}, ${row.projectName}, ${row.workspaceName}, ${title}, ${state}`}
      accessibilityHint={openMenu ? "Long press for actions" : undefined}
      onPress={
        editing
          ? undefined
          : () => {
              cancelHover();
              setShowFull(false);
              onOpen(row);
            }
      }
      onHoverIn={() => {
        if (!fullNames || editing) return;
        cancelHover();
        hoverTimer.current = setTimeout(() => setShowFull(true), CARD_DELAY_MS);
      }}
      onHoverOut={() => {
        cancelHover();
        setShowFull(false);
      }}
      onLongPress={editing ? undefined : openMenu ? () => openMenu(null) : fullNames ? () => setShowFull((value) => !value) : undefined}
      style={[
        styles.row,
        selected ? { borderWidth: 1, borderColor: theme.colors.accent, paddingVertical: 2, paddingLeft: (compact ? 10 : 8) - 1, paddingRight: 5 } : null,
        cardShown && !layer ? { position: "relative", zIndex: 20 } : null,
      ]}
    >
      {number !== undefined && numbersShown ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: 6,
            top: 0,
            bottom: 0,
            justifyContent: "center",
            zIndex: 5,
          }}
        >
          <View style={{ minWidth: 18, paddingHorizontal: 4, borderRadius: 5, backgroundColor: theme.colors.accent, alignItems: "center" }}>
            <Text style={{ fontSize: smallFont, fontWeight: "700", color: theme.colors.accentForeground }}>{number}</Text>
          </View>
        </View>
      ) : null}
      {editing === "title" && onRename ? (
        <RenameField
          theme={theme}
          compact={compact}
          initial={row.title ?? ""}
          onSave={(next) => onRename(row.key, next)}
          onClose={() => {
            setEditing(null);
            onRenameEnd?.();
          }}
        />
      ) : editing === "group" ? (
        <RenameField
          theme={theme}
          compact={compact}
          label="New group name"
          initial=""
          onSave={async (name) => {
            const store = getStore();
            store.updatePrefs({ chatGroups: addGroup(store.getSnapshot().prefs.chatGroups, name, Date.now(), row.key) });
          }}
          onClose={() => setEditing(null)}
        />
      ) : (
      <View style={styles.body}>
        {lines.map((line, index) =>
          index === 0 || hasContent(line) ? (
            <View key={index} style={[styles.line, index === 0 ? null : { paddingLeft: indent }]}>
              {line.map((token) => {
                const node = renderToken(token);
                if (!node || !dim || token.id === "led") return node;
                const style = (node.props as { style?: unknown }).style;
                return cloneElement(node as ReactElement<{ style?: unknown }>, { style: [style, { opacity: DIM_OPACITY }] });
              })}
            </View>
          ) : null,
        )}
      </View>
      )}
      {editing || nested || narrow ? null : (
        <>
      {row.pinned ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Unpin ${title}`}
          accessibilityState={{ selected: true }}
          onPress={() => onSetPinned(row.key, false)}
          hitSlop={6}
          style={styles.check}
        >
          <Icon name="PinOff" size={12} color={theme.colors.accent} />
        </Pressable>
      ) : null}
      {unread ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Mark ${title} read`}
          onPress={() => onMarkRead([row.key])}
          hitSlop={6}
          style={styles.check}
        >
          <Icon name="Check" size={12} color={theme.colors.foregroundMuted} />
        </Pressable>
      ) : row.bucket === "inactive" || row.bucket === "unread" ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Later: mark ${title} unread`}
          onPress={() => onMarkUnread(row.key)}
          hitSlop={6}
          style={styles.check}
        >
          <Icon name="Clock" size={12} color={theme.colors.foregroundMuted} />
        </Pressable>
      ) : null}
        </>
      )}
      {narrow && row.pinned && !nested ? <Icon name="Pin" size={12} color={theme.colors.accent} /> : null}
      {openMenu && !editing ? (
        <MenuButton
          theme={theme}
          compact={compact}
          label={title}
          nodeRef={(node) => {
            menuButton.current = node;
          }}
          onOpen={() => openMenu(menuButton.current)}
        />
      ) : null}
      {cardShown && !layer ? <FullNamesCard row={row} theme={theme} showHost={showHost} transparency={cardTransparency} /> : null}
    </Pressable>
  );
  const editor = styleDraft ? (
    <TreeStyleEditor
      theme={theme}
      compact={compact}
      value={styleDraft}
      fallbackIcon="MessageSquare"
      onChange={setStyleDraft}
      onDone={() => {
        setTreeStyle(styleKey, styleDraft);
        setStyleDraft(null);
      }}
      onCancel={() => setStyleDraft(null)}
      onReset={() => {
        setTreeStyle(styleKey, null);
        setStyleDraft(null);
      }}
    />
  ) : null;
  if (!narrow || nested || editing || (!swipeLeft && !swipeRight))
    return editor ? (
      <View>
        {pressable}
        {editor}
      </View>
    ) : (
      pressable
    );
  // What the swipe does shows behind the row as it slides.
  const hint = swipe < 0 ? leftAction && { ...leftAction, end: true } : swipe > 0 ? rightAction && { ...rightAction, end: false } : null;
  const swipeable = (
    <View {...swiper.panHandlers} style={{ position: "relative", overflow: "hidden", borderRadius: 8 }}>
      {hint ? (
        <View
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: 0,
            right: 0,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: hint.end ? "flex-end" : "flex-start",
            gap: 6,
            paddingHorizontal: 16,
            backgroundColor: theme.colors.surface2,
            opacity: Math.min(1, Math.abs(swipe) / SWIPE_DONE),
          }}
        >
          <Icon name={hint.icon} size={14} color={hint.color} />
          <Text style={{ fontSize: smallFont, color: hint.color }}>{hint.label}</Text>
        </View>
      ) : null}
      <View style={{ transform: [{ translateX: swipe }], backgroundColor: theme.colors.surface0 }}>{pressable}</View>
    </View>
  );
  // The editor sits under the row, outside the swipe area.
  return editor ? (
    <View>
      {swipeable}
      {editor}
    </View>
  ) : (
    swipeable
  );
}

/** Cog button that opens this plugin's settings screen. */
export function SettingsCog({ theme, compact }: { theme: PluginTheme; compact: boolean }) {
  const size = compact ? 40 : 28;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Recent Chats settings"
      onPress={openPluginSettings}
      style={{ width: size, height: size, alignItems: "center", justifyContent: "center", borderRadius: 8 }}
    >
      <Icon name="Settings" size={16} color={theme.colors.foregroundMuted} />
    </Pressable>
  );
}

/** One chip per host (pressing it switches the host's chats on or off in every list), preceded by a toggle that groups rows by host. */
export function HostFilter({
  theme,
  compact,
  hosts,
  hostColors: colorNames,
  onToggle,
  groupByHost,
  onToggleGroupByHost,
}: {
  theme: PluginTheme;
  compact: boolean;
  hosts: StoreSnapshot["hosts"];
  hostColors: Readonly<Record<string, string>>;
  onToggle(hostId: string): void;
  groupByHost: boolean;
  onToggleGroupByHost(): void;
}) {
  const dark = isDark(theme.colors.surface0);
  const fs = useFontScale(theme);
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, paddingHorizontal: 8, paddingVertical: 6 }}>
      {hosts.length >= 2 ? (
      <Pressable
        accessibilityRole="switch"
        accessibilityLabel="Group rows by host"
        accessibilityState={{ checked: groupByHost }}
        onPress={onToggleGroupByHost}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 5,
          minHeight: compact ? 36 : 24,
          paddingHorizontal: 10,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: groupByHost ? theme.colors.accent : theme.colors.border,
          backgroundColor: groupByHost ? theme.colors.surface2 : "transparent",
        }}
      >
        <Icon name="Layers" size={12} color={groupByHost ? theme.colors.accent : theme.colors.foregroundMuted} />
        <Text
          style={{ fontSize: fs(11), fontWeight: "600", color: groupByHost ? theme.colors.accent : theme.colors.foregroundMuted }}
        >
          Group
        </Text>
      </Pressable>
      ) : null}
      {hosts.length >= 2 ? hosts.map((host) => {
        const tint = hostColors(colorNames[host.id], dark);
        const on = !host.hidden;
        return (
          <Pressable
            key={host.id}
            accessibilityRole="checkbox"
            accessibilityLabel={`Show chats of ${host.label}`}
            accessibilityState={{ checked: on }}
            onPress={() => onToggle(host.id)}
            // Long press: only this host (works in both views and on touch screens; Alt+F on desktop).
            onLongPress={() => getStore().showOnlyHost(host.id)}
            accessibilityHint="Long press to show only this host"
            style={{
              minHeight: compact ? 36 : 24,
              paddingHorizontal: 10,
              justifyContent: "center",
              borderRadius: 12,
              borderWidth: 1,
              borderColor: on ? (tint?.text ?? theme.colors.border) : theme.colors.border,
              backgroundColor: on ? (tint?.background ?? theme.colors.surface2) : "transparent",
            }}
          >
            <Text
              numberOfLines={1}
              style={{
                fontSize: fs(11),
                fontWeight: "600",
                color: on ? (tint?.text ?? theme.colors.foreground) : theme.colors.foregroundMuted,
                textDecorationLine: on ? "none" : "line-through",
              }}
            >
              {host.label}
            </Text>
          </Pressable>
        );
      }) : null}
    </View>
  );
}

/** Heading above one host's rows when rows are grouped by host. */
export function HostHeading({
  theme,
  label,
  colorName,
  unread,
  collapsed,
  onToggleCollapsed,
  before,
  after,
}: {
  theme: PluginTheme;
  label: string;
  colorName: string | undefined;
  unread: number;
  /** With a handler, the heading folds the host's rows away when pressed; a chevron shows the state. */
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  /** Outside the pressable heading, so pressing them does not fold the host: a drag handle, move buttons. */
  before?: ReactNode;
  after?: ReactNode;
}) {
  const tint = hostColors(colorName, isDark(theme.colors.surface0));
  const fs = useFontScale(theme);
  const content = (
    <>
      <View
        style={{
          paddingHorizontal: 8,
          paddingVertical: 2,
          borderRadius: 6,
          backgroundColor: tint?.background ?? theme.colors.surface2,
        }}
      >
        <Text numberOfLines={1} style={{ fontSize: fs(12), fontWeight: "700", color: tint?.text ?? theme.colors.foreground }}>
          {label}
        </Text>
      </View>
      {unread > 0 ? (
        <Text style={{ fontSize: fs(11), color: theme.colors.foregroundMuted }}>{`${unread} unread`}</Text>
      ) : null}
    </>
  );
  const style = { flexDirection: "row" as const, alignItems: "center" as const, gap: 8, paddingHorizontal: 8, paddingTop: 10, paddingBottom: 2 };
  const heading = (grow: boolean) => (
    <HeadingRow style={grow ? { ...style, flex: 1 } : style} label={label} collapsed={collapsed ?? false} onToggleCollapsed={onToggleCollapsed}>
      {content}
    </HeadingRow>
  );
  if (!before && !after) return heading(false);
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-end" }}>
      {before}
      {heading(true)}
      {after}
    </View>
  );
}

/** A heading row; with a handler it folds its group when pressed. Buttons inside (the sort icon) keep their own press. */
function HeadingRow({
  label,
  collapsed,
  onToggleCollapsed,
  style,
  children,
}: {
  label: string;
  collapsed: boolean;
  onToggleCollapsed: (() => void) | undefined;
  style: ViewStyle;
  children: ReactNode;
}) {
  if (!onToggleCollapsed) return <View style={style}>{children}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${collapsed ? "Show" : "Hide"} ${label}`}
      accessibilityState={{ expanded: !collapsed }}
      onPress={onToggleCollapsed}
      style={({ pressed }) => [style, pressed ? { opacity: 0.6 } : null]}
    >
      {children}
    </Pressable>
  );
}

export interface TriageListProps {
  theme: PluginTheme;
  /** Touch-sized targets. */
  compact: boolean;
  /** Paseo's narrow (phone) layout, see RowViewProps.narrow. */
  narrow?: boolean;
  result: TriageResult;
  rows?: readonly TriageRow[];
  snapshot: StoreSnapshot;
  /** Switches a host on or off in the host filter. */
  onToggleHost(hostId: string): void;
  /** Switches grouping of rows by host on or off. */
  onToggleGroupByHost(): void;
  /** Switches a section between oldest first and newest first (the icon in its heading). */
  onToggleSort(section: Section): void;
  onOpen(row: TriageRow): void;
  onMarkRead(keys: readonly string[]): void;
  /** Later: mark an inactive chat unread. */
  onMarkUnread(key: string): void;
  /** Pin or unpin a chat. */
  onSetPinned(key: string, pinned: boolean): void;
  /** Sets a chat's title (Rename in the row's ⋮ menu). */
  onRename(key: string, title: string): Promise<void>;
  /** The caller shows the host filter itself (the sidebar puts it above its search box). */
  hideHostFilter?: boolean;
  /** Shows the All chats link, which opens the full list screen. */
  onShowAll?: () => void;
  /**
   * Where the footer (Mark all read, All chats) goes. "first": popups scroll as one
   * unit, so a footer at the end would be cut off below the fold. "none"/"only": the caller renders the
   * footer as a second TriageList outside its scroll area, so it stays at the bottom.
   */
  footer?: "first" | "last" | "none" | "only";
  /** The rows are search results: no group headings, no footer, host tag whenever several hosts are listed. */
  searching?: boolean;
  /** Adds a cog to the footer that opens the plugin settings. */
  showSettingsButton?: boolean;
  /** The row chosen with the arrow keys (the Inbox popup). */
  selectedKey?: string | null;
  /** The row whose title field opens at once (Alt+R in the Inbox popup). */
  rename?: { key: string; id: number } | null;
  /** Told the rows on screen, in order (not folded away), so the arrow keys can step through them. */
  onVisibleRows?: (keys: readonly string[]) => void;
  /** The chats grouped by project instead of by section (not while searching). */
  byProject?: boolean;
  /** The rows in their given order (the Recent tab): no section headings, no host groups. */
  flat?: boolean;
  /** Under each chat that needs you: its question with answer buttons, its error, or its catch-up (the Inbox popup). */
  cards?: boolean;
}

export function TriageList({
  theme,
  compact,
  narrow = false,
  result,
  rows,
  snapshot,
  onToggleHost,
  onToggleGroupByHost,
  onToggleSort,
  onOpen,
  onMarkRead,
  onMarkUnread,
  onSetPinned,
  onRename,
  hideHostFilter = false,
  onShowAll,
  footer = "last",
  searching = false,
  showSettingsButton = false,
  selectedKey = null,
  rename = null,
  onVisibleRows,
  byProject = false,
  flat = false,
  cards = false,
}: TriageListProps) {
  const folded = useCollapsed();
  // Alt+J: unfold the host and section that hide the chat on screen.
  const reveal = useRevealRequest();
  useEffect(() => {
    if (!reveal) return;
    const row = result.all.find((candidate) => candidate.key === reveal.key);
    if (!row) return;
    const grouped = prefs.groupByHost;
    const hostKey = hostGroupKey(row.hostId);
    if (grouped && folded.has(hostKey)) toggleCollapsed(hostKey);
    const section: ListSection = row.parked ? "hidden" : row.pinned ? "pinned" : row.bucket;
    const sectionKey = sectionGroupKey(section, grouped ? row.hostId : null);
    if (section !== "unread" && (section === "hidden" ? !folded.has(sectionKey) : folded.has(sectionKey))) toggleCollapsed(sectionKey);
  }, [reveal?.id]);
  // Highlighted wherever the list is shown: the chat whose composer is on screen.
  const openKey = useOpenChat();
  // Alt+R on a chat the list leaves out (past a section's limit, or in a folded section or host): it is listed,
  // and unfolded, until its title field closes.
  const [renaming, setRenaming] = useState<string | null>(null);
  useEffect(() => {
    if (rename) setRenaming(rename.key);
  }, [rename?.id]);
  // Alt+J on a chat past a section's limit: it is listed too, until the next Alt+J.
  const revealed = reveal?.key ?? null;
  const shown = useMemo(() => {
    const base = rows ?? result.all;
    const extra = [renaming, revealed].filter(
      (key): key is string => key !== null && !base.some((row) => row.key === key) && result.all.some((row) => row.key === key),
    );
    if (extra.length === 0) return base;
    const keys = new Set([...base.map((row) => row.key), ...extra]);
    return result.all.filter((row) => keys.has(row.key));
  }, [rows, result, renaming, revealed]);
  const { prefs, hostCount, hosts, hostColors: hostColorNames, loading, errors } = snapshot;
  const grouped = prefs.groupByHost && !searching && !flat;
  const showHost = hostCount > 1 && !grouped;
  const unreadByHost = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const row of result.all) if (row.bucket === "unread") counts[row.hostId] = (counts[row.hostId] ?? 0) + 1;
    return counts;
  }, [result]);
  // The host groups as shown, for moving one up or down; the new order is saved for every device.
  const groupIds = useMemo(() => (grouped ? [...new Set(shown.map((row) => row.hostId))] : []), [grouped, shown]);
  const moveHost = (hostId: string, to: number) => {
    const store = getStore();
    store.updatePrefs({ hostOrder: moveInOrder(store.getSnapshot().prefs.hostOrder, groupIds, hostId, to) });
  };
  const lines = useMemo(() => visibleLines(prefs.layout), [prefs.layout]);
  const columns = useMemo(() => columnChars(shown, prefs.layout), [shown, prefs.layout]);
  const fs = useFontScale(theme);
  const styles = useMemo(
    () => ({
      // Same spacing as the Projects view's Pinned heading: chevron first, rows indented under it.
      headingRow: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 6,
        paddingHorizontal: 10,
        paddingVertical: compact ? 8 : 4,
        marginTop: 4,
      },
      section: { paddingLeft: 12 },
      heading: {
        fontSize: fs(10.5),
        letterSpacing: 0.7,
        textTransform: "uppercase" as const,
        fontWeight: "600" as const,
        color: theme.colors.foregroundMuted,
      },
      muted: { padding: 12, fontSize: fs(13), color: theme.colors.foregroundMuted },
      error: { paddingHorizontal: 12, paddingVertical: 4, fontSize: fs(12), color: theme.colors.statusDanger },
      footer: {
        flexDirection: "row" as const,
        flexWrap: "wrap" as const,
        alignItems: "center" as const,
        gap: 8,
        paddingHorizontal: 10,
        paddingVertical: 8,
        marginTop: 4,
        borderTopWidth: 1,
        borderTopColor: theme.colors.border,
      },
      link: { fontSize: fs(12), color: theme.colors.accent, paddingVertical: compact ? 10 : 4, paddingHorizontal: 4 },
    }),
    [theme, compact, fs],
  );

  // Without a full list to open (the 0.16 sidebar view lists every chat itself) only Mark all read remains.
  const footerNode = !searching && (onShowAll || result.counts.unread > 0) ? (
    <View style={styles.footer}>
      {result.counts.unread > 0 ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => onMarkRead(result.all.filter((row) => row.bucket === "unread").map((row) => row.key))}
        >
          <Text style={styles.link}>Mark all read</Text>
        </Pressable>
      ) : null}
      {onShowAll ? (
        <Pressable accessibilityRole="button" onPress={onShowAll} style={{ marginLeft: "auto" }}>
          <Text style={styles.link}>All chats</Text>
        </Pressable>
      ) : null}
      {showSettingsButton ? <SettingsCog theme={theme} compact={compact} /> : null}
    </View>
  ) : null;

  const emptyText = searching
    ? "No chat matches."
    : hostCount === 0 && hosts.length > 0
      ? "Every host is switched off above."
      : loading
        ? "Loading chats\u2026"
        : "Nothing to look at.";

  // Needs you as shown (not folded away), numbered for Alt+Shift+1 … 9.
  const numbered =
    searching || footer === "only"
      ? []
      : shown.filter((row) => row.bucket === "unread" && !(grouped && folded.has(hostGroupKey(row.hostId)))).slice(0, 9).map((row) => row.key);
  const numberOf = new Map(numbered.map((key, index) => [key, index + 1]));
  const headingsShown = prefs.groupHeadings && !searching && !flat;
  const sectionOf = (row: TriageRow): ListSection => (row.parked ? "hidden" : row.pinned ? "pinned" : row.bucket);
  // Hidden starts folded: its entry in the folded set means it was opened.
  const isFolded = (section: ListSection, key: string) => (section === "hidden" ? !folded.has(key) : folded.has(key));
  const parkedCount = shown.filter((row) => row.parked).length;
  const visibleKeys = shown
    .filter((row) => {
      const section = sectionOf(row);
      const hostFolded = grouped && folded.has(hostGroupKey(row.hostId));
      const sectionFolded = headingsShown && section !== "unread" && isFolded(section, sectionGroupKey(section, grouped ? row.hostId : null));
      return !hostFolded && !sectionFolded;
    })
    .map((row) => row.key)
    .join("\n");
  useEffect(() => onVisibleRows?.(visibleKeys ? visibleKeys.split("\n") : []), [visibleKeys, onVisibleRows]);
  useNumberedChats(numbered);

  if (footer === "only") return footerNode;

  if (byProject && !searching) {
    const groups = groupByProject(shown);
    // The heading names the project, so its rows leave it out.
    const groupLines = lines.map((line) => line.filter((token) => token.id !== "project"));
    return (
      <CardLayer>
        {groups.length === 0 ? <Text style={styles.muted}>{emptyText}</Text> : null}
        {groups.map((group) => {
          const foldKey = `project:${group.key}`;
          const isGroupFolded = folded.has(foldKey);
          const projectId = snapshot.workspaces.find((workspace) => workspace.hostId === group.hostId && workspace.treeProject === group.name)?.projectId ?? undefined;
          return (
            <Fragment key={group.key}>
              <ProjectHeading
                theme={theme}
                compact={compact}
                group={group}
                projectId={projectId}
                showHost={hostCount > 1}
                folded={isGroupFolded}
                onToggle={() => toggleCollapsed(foldKey)}
              />
              {isGroupFolded
                ? null
                : group.rows.map((row) => (
                    <TriageRowView
                      key={row.key}
                      row={row}
                      theme={theme}
                      compact={compact}
                      narrow={narrow}
                      showHost={false}
                      hostColor={hostColorNames[row.hostId]}
                      lines={groupLines}
                      columns={columns}
                      current={row.key === openKey}
                      fullNames={prefs.showTooltip}
                      cardTransparency={prefs.tooltipTransparency}
                      onOpen={onOpen}
                      onMarkRead={onMarkRead}
                      onMarkUnread={onMarkUnread}
                      onSetPinned={onSetPinned}
                      onRename={onRename}
                      selected={row.key === selectedKey}
                      renameNow={row.key === rename?.key ? rename.id : undefined}
                      onRenameEnd={row.key === renaming ? () => setRenaming(null) : undefined}
                    />
                  ))}
            </Fragment>
          );
        })}
        {errors.map((error) => (
          <Text key={error} style={styles.error}>
            {error}
          </Text>
        ))}
      </CardLayer>
    );
  }

  return (
    <CardLayer>
      {hosts.length >= 2 && !hideHostFilter ? (
        <HostFilter
          theme={theme}
          compact={compact}
          hosts={hosts}
          hostColors={hostColorNames}
          onToggle={onToggleHost}
          groupByHost={prefs.groupByHost}
          onToggleGroupByHost={onToggleGroupByHost}
        />
      ) : null}
      {footer === "first" ? footerNode : null}
      {shown.length === 0 ? (
        <Text style={styles.muted}>{emptyText}</Text>
      ) : (
        shown.map((row, index) => {
          const previous = shown[index - 1];
          const hostChanged = grouped && previous?.hostId !== row.hostId;
          const section = sectionOf(row);
          const previousSection = previous ? sectionOf(previous) : null;
          const hostKey = hostGroupKey(row.hostId);
          const hostFolded = grouped && folded.has(hostKey);
          const headings = headingsShown;
          const sectionKey = sectionGroupKey(section, grouped ? row.hostId : null);
          // Needs you never folds away: it is what the list is for.
          const foldable = section !== "unread";
          const sectionFolded = headings && foldable && isFolded(section, sectionKey);
          return (
            <Fragment key={row.key}>
              {hostChanged ? (
                <HostHeading
                  theme={theme}
                  label={row.hostLabel}
                  colorName={hostColorNames[row.hostId]}
                  unread={unreadByHost[row.hostId] ?? 0}
                  collapsed={hostFolded}
                  onToggleCollapsed={() => toggleCollapsed(hostKey)}
                  after={
                    groupIds.length >= 2 ? (
                      <View style={{ flexDirection: "row", paddingBottom: 2, paddingRight: 4 }}>
                        {([
                          ["up", "ChevronUp", -1],
                          ["down", "ChevronDown", 1],
                        ] as const).map(([word, icon, step]) => {
                          const from = groupIds.indexOf(row.hostId);
                          const to = from + step;
                          const enabled = to >= 0 && to < groupIds.length;
                          return (
                            <Pressable
                              key={word}
                              accessibilityRole="button"
                              accessibilityLabel={`Move ${row.hostLabel} ${word}`}
                              accessibilityState={{ disabled: !enabled }}
                              disabled={!enabled}
                              hitSlop={4}
                              onPress={() => moveHost(row.hostId, to)}
                              style={{ width: compact ? 32 : 20, height: compact ? 32 : 20, alignItems: "center", justifyContent: "center", opacity: enabled ? 1 : 0.3 }}
                            >
                              <Icon name={icon} size={12} color={theme.colors.foregroundMuted} />
                            </Pressable>
                          );
                        })}
                      </View>
                    ) : undefined
                  }
                />
              ) : null}
              {headings && !hostFolded && (hostChanged || previousSection !== section) ? (
                <HeadingRow
                  style={styles.headingRow}
                  label={HEADINGS[section]}
                  collapsed={sectionFolded}
                  onToggleCollapsed={foldable ? () => toggleCollapsed(sectionKey) : undefined}
                >
                  {foldable ? (
                    <Icon name={sectionFolded ? "ChevronRight" : "ChevronDown"} size={12} color={theme.colors.foregroundMuted} />
                  ) : (
                    <View style={{ width: 12 }} />
                  )}
                  {/* Same icons as the sort toggle in the settings; pressing it switches the direction. */}
                  {section === "hidden" ? null : (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${HEADINGS[section]}, ${prefs.sectionSort[section as Section]} first. Switch.`}
                    onPress={() => onToggleSort(section as Section)}
                    hitSlop={compact ? 12 : 6}
                    style={({ pressed }) => ({ padding: 2, borderRadius: 4, opacity: pressed ? 0.5 : 1 })}
                  >
                    <Icon
                      name={prefs.sectionSort[section as Section] === "oldest" ? "ArrowDownNarrowWide" : "ArrowDownWideNarrow"}
                      size={compact ? 14 : 12}
                      color={theme.colors.foregroundMuted}
                    />
                  </Pressable>
                  )}
                  <Text style={styles.heading}>{section === "hidden" ? `${HEADINGS.hidden} \u00B7 ${parkedCount}` : HEADINGS[section]}</Text>
                </HeadingRow>
              ) : null}
              {(hostFolded || sectionFolded) && row.key !== renaming ? null : (
              <View style={headings ? styles.section : null}>
              <TriageRowView
                row={row}
                theme={theme}
                compact={compact}
                narrow={narrow}
                showHost={showHost}
                hostColor={hostColorNames[row.hostId]}
                lines={lines}
                columns={columns}
                current={row.key === openKey}
                fullNames={prefs.showTooltip}
                cardTransparency={prefs.tooltipTransparency}
                onOpen={onOpen}
                onMarkRead={onMarkRead}
                onMarkUnread={onMarkUnread}
                onSetPinned={onSetPinned}
                onRename={onRename}
                number={numberOf.get(row.key)}
                selected={row.key === selectedKey}
                renameNow={row.key === rename?.key ? rename.id : undefined}
                onRenameEnd={row.key === renaming ? () => setRenaming(null) : undefined}
              />
              {cards ? <InboxCard theme={theme} compact={compact} row={row} /> : null}
              </View>
              )}
            </Fragment>
          );
        })
      )}
      {errors.map((error) => (
        <Text key={error} style={styles.error}>
          {error}
        </Text>
      ))}
      {footer === "last" ? footerNode : null}
    </CardLayer>
  );
}
