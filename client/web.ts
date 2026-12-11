// The only module that touches a DOM global. Every export is gated on Platform.OS === "web".
import { AppState, Platform } from "react-native";
import { parseHostColorNames } from "./format";
import { currentOpenChat } from "./open-chat";

// A chat's scrolling message list. Paseo 0.21 draws it with LegendList, which on the web may keep only its
// nativeID (the DOM id) and not its test id.
const CHAT_SCROLL = '[data-testid="agent-chat-scroll"], [id^="agent-chat-scroll"]';
const CHAT_SCROLL_TEST_ID = '[data-testid="agent-chat-scroll"]';
/** The chat scroll area in `root`: by test id where it is set, else by DOM id. */
const chatScrollIn = (root: { querySelector(selector: string): DomElement | null }): DomElement | null =>
  root.querySelector(CHAT_SCROLL_TEST_ID) ?? root.querySelector('[id^="agent-chat-scroll"]');

declare const localStorage: {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

/** Where the Paseo web and desktop app save the host list, including each host's colour. */
const HOST_LIST_KEY = "@paseo:daemon-registry";

/**
 * serverId -> colour name the user picked for the host in Paseo. The plugin SDK does not expose it,
 * so it is read from the app's own saved host list. Empty on iOS and Android, where that list is
 * not reachable; hosts then show without a colour.
 */
export function readHostColorNames(): Record<string, string> {
  if (Platform.OS !== "web") return {};
  try {
    return parseHostColorNames(localStorage.getItem(HOST_LIST_KEY));
  } catch {
    return {};
  }
}

/** Where the Paseo web and desktop app save its own settings, including the interface font size. */
const APP_SETTINGS_KEY = "@paseo:app-settings";

/**
 * The interface font size chosen in Paseo (Settings, Appearance), in px; null when it cannot be read
 * (phones, or never changed). The plugin SDK does not expose it, so it is read from the app's settings.
 */
export function readUiFontSize(): number | null {
  if (Platform.OS !== "web") return null;
  try {
    const raw = localStorage.getItem(APP_SETTINGS_KEY);
    const settings: unknown = raw ? JSON.parse(raw) : null;
    if (typeof settings !== "object" || settings === null || !("uiBaseFontSize" in settings)) return null;
    const size = settings.uiBaseFontSize;
    return typeof size === "number" && size > 0 ? size : null;
  } catch {
    return null;
  }
}

/** Where earlier versions kept the view preferences on web and desktop. Read once to move them to the hosts. */
const PREFS_KEY = "paseo-recent-chats:prefs:v1";

export function readDevicePrefs(): string | null {
  if (Platform.OS !== "web") return null;
  try {
    return localStorage.getItem(PREFS_KEY);
  } catch {
    return null;
  }
}

/** Forgets the device copy once the hosts hold the settings. */
export function clearDevicePrefs(): void {
  if (Platform.OS !== "web") return;
  try {
    localStorage.removeItem(PREFS_KEY);
  } catch {
    // Blocked storage: the copy stays, and is ignored because the hosts already hold newer settings.
  }
}

/** A value kept on this device (web and desktop); null on phones or when storage is blocked. */
export function readDeviceValue(key: string): string | null {
  if (Platform.OS !== "web") return null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Stores a value on this device; a no-op on phones or when storage is blocked. */
export function writeDeviceValue(key: string, value: string): void {
  if (Platform.OS !== "web") return;
  try {
    localStorage.setItem(key, value);
  } catch {
    // Blocked storage: the value lasts until the app restarts.
  }
}

interface DomPointerEvent {
  clientX: number;
  clientY: number;
  pointerType: string;
  button: number;
  target: unknown;
  preventDefault(): void;
  stopPropagation(): void;
}

interface DomTarget {
  addEventListener(type: string, listener: (event: DomPointerEvent) => void, capture?: boolean): void;
  removeEventListener(type: string, listener: (event: DomPointerEvent) => void, capture?: boolean): void;
}

declare const window: DomTarget;

function isDomTarget(node: unknown): node is DomTarget {
  return typeof node === "object" && node !== null && "addEventListener" in node && "removeEventListener" in node;
}

/**
 * Back and forward through visited chats from anywhere in the window: the mouse's back (button 3) and
 * forward (button 4) buttons, and Alt+← / Alt+→. Those keys are left alone in a terminal, and on a Mac in any
 * text field, where they move by word. Several lists can be on screen, and every host's copy of the plugin
 * mounts its own, so the first listener that sees an event marks it and the others leave it. The browser's
 * own navigation on those inputs is prevented. Returns a cleanup; a no-op off the web.
 */
export function onBackForward(handler: (by: -1 | 1) => void): () => void {
  if (Platform.OS !== "web" || typeof window === "undefined" || !isDomTarget(window)) return () => {};
  const once = (event: object, by: -1 | 1) => {
    const marked = event as { __recentChatsHistory?: boolean };
    if (marked.__recentChatsHistory) return;
    marked.__recentChatsHistory = true;
    handler(by);
  };
  const swallow = (event: DomPointerEvent) => {
    if (event.button === 3 || event.button === 4) event.preventDefault();
  };
  const press = (event: DomPointerEvent) => {
    if (event.button !== 3 && event.button !== 4) return;
    event.preventDefault();
    once(event, event.button === 3 ? -1 : 1);
  };
  const key = (raw: DomPointerEvent) => {
    const event = raw as unknown as DomKeyEvent;
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    if (movesByWord(event.target)) return;
    event.preventDefault();
    once(event, event.key === "ArrowLeft" ? -1 : 1);
  };
  window.addEventListener("mousedown", swallow);
  window.addEventListener("mouseup", press);
  // Capture phase: a chat that opens puts the focus in its composer, whose editor takes Alt+arrows for itself
  // and stops them before they reach the window; Alt+← got through only because the focus was elsewhere.
  window.addEventListener("keydown", key, true);
  return () => {
    window.removeEventListener("mousedown", swallow);
    window.removeEventListener("mouseup", press);
    window.removeEventListener("keydown", key, true);
  };
}

interface DomKeyEvent {
  key: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  target: unknown;
  preventDefault(): void;
  stopPropagation(): void;
}

/** Where Alt+arrow already means something: a terminal (xterm types into a helper text area), and on a Mac every text field. */
function movesByWord(target: unknown): boolean {
  const node = target as { tagName?: string; isContentEditable?: boolean; closest?(selector: string): unknown } | null;
  if (!node) return false;
  if (isTerminal(node)) return true;
  const editable = node.isContentEditable === true || node.tagName === "INPUT" || node.tagName === "TEXTAREA";
  return editable && /Mac|iPhone|iPad/.test(readUserAgent() ?? "");
}

/** Inside Paseo's terminal (xterm), whose keys are never taken. */
function isTerminal(target: unknown): boolean {
  const node = target as { closest?(selector: string): unknown } | null;
  return typeof node?.closest === "function" && node.closest(".xterm") !== null;
}

/**
 * Vertical mouse/pen/touch drag on a web element. The app's sidebar sorts its items with pointer-event
 * drag and drop, which takes the mouse before React Native's responder sees it, so the grip handles
 * pointer events itself and keeps them from reaching the sidebar. With `touchHoldMs`, a finger has to rest
 * that long before the drag starts (moving 10 px earlier cancels it); mouse and pen start at once.
 * Returns a cleanup; a no-op off the web.
 */
export function attachVerticalDrag(
  node: unknown,
  handlers: { start(): void; move(dy: number): void; end(): void },
  touchHoldMs = 0,
): () => void {
  if (Platform.OS !== "web" || !isDomTarget(node)) return () => {};
  let startX = 0;
  let startY = 0;
  let active = false;
  let hold: ReturnType<typeof setTimeout> | null = null;
  const move = (event: DomPointerEvent) => {
    event.preventDefault();
    if (active) handlers.move(event.clientY - startY);
    else if (Math.abs(event.clientY - startY) > 10 || Math.abs(event.clientX - startX) > 10) up();
  };
  const up = () => {
    if (hold !== null) {
      clearTimeout(hold);
      hold = null;
    }
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    if (active) handlers.end();
    active = false;
  };
  const down = (event: DomPointerEvent) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    startX = event.clientX;
    startY = event.clientY;
    const begin = () => {
      hold = null;
      active = true;
      handlers.start();
    };
    if (event.pointerType === "touch" && touchHoldMs > 0) hold = setTimeout(begin, touchHoldMs);
    else begin();
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  node.addEventListener("pointerdown", down);
  return () => {
    node.removeEventListener("pointerdown", down);
    up();
  };
}

/**
 * Takes a web element out of the desktop window's drag area. In the desktop app the sidebar is part of
 * that area: everything that is not a button drags the window and swallows the mouse wheel. Inline
 * `no-drag` on the element carves its whole box out, buttons inside included. (Paseo's
 * `data-window-content` marker is not usable here: it resets every descendant to `initial`, which
 * removes the buttons' own no-drag and makes the whole list a drag area.) A no-op off the web.
 */
export function excludeFromWindowDrag(node: unknown): void {
  if (Platform.OS !== "web" || typeof node !== "object" || node === null || !("style" in node)) return;
  const style = node.style;
  if (typeof style === "object" && style !== null && "setProperty" in style && typeof style.setProperty === "function") {
    style.setProperty.call(style, "-webkit-app-region", "no-drag");
  }
}

interface DomSizeEntry {
  contentRect: { width: number; height: number };
}

declare const ResizeObserver:
  | (new (callback: (entries: DomSizeEntry[]) => void) => { observe(node: unknown): void; disconnect(): void })
  | undefined;

/**
 * Calls `onChange` when a web element is hidden (no size: a background tab is `display: none`) or shown
 * again. Unlike an intersection check, an element scrolled out of a clipped bar still counts as shown.
 * Returns a cleanup; a no-op off the web.
 */
export function watchShown(node: unknown, onChange: (shown: boolean) => void): () => void {
  if (Platform.OS !== "web" || !node || typeof ResizeObserver === "undefined") return () => {};
  const observer = new ResizeObserver((entries) => {
    const rect = entries[entries.length - 1]?.contentRect;
    if (rect) onChange(rect.width > 0 && rect.height > 0);
  });
  observer.observe(node);
  return () => observer.disconnect();
}

/** Calls `handler` on a right-click of a web element instead of the browser's own menu. Returns a cleanup; a no-op off the web. */
export function onContextMenu(node: unknown, handler: () => void): () => void {
  if (Platform.OS !== "web" || !isDomTarget(node)) return () => {};
  const listener = (event: DomPointerEvent) => {
    event.preventDefault();
    event.stopPropagation();
    handler();
  };
  node.addEventListener("contextmenu", listener);
  return () => node.removeEventListener("contextmenu", listener);
}

interface DomContains {
  contains(other: unknown): boolean;
}

/**
 * Calls `handler` once a pointer goes down outside `node`, or Escape is pressed: how a menu closes.
 * Returns a cleanup; a no-op off the web.
 */
export function onDismiss(node: unknown, handler: () => void): () => void {
  if (Platform.OS !== "web" || typeof node !== "object" || node === null || !("contains" in node)) return () => {};
  const inside = node as DomContains;
  const down = (event: DomPointerEvent) => {
    if (!inside.contains(event.target)) handler();
  };
  const key = (event: DomKeyEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    handler();
  };
  window.addEventListener("pointerdown", down, true);
  document.addEventListener("keydown", key, true);
  return () => {
    window.removeEventListener("pointerdown", down, true);
    document.removeEventListener("keydown", key, true);
  };
}

interface DomElement {
  querySelector(selector: string): DomElement | null;
  querySelectorAll(selector: string): ArrayLike<DomElement>;
  contains(other: unknown): boolean;
  click(): void;
  parentElement: DomElement | null;
  firstElementChild: DomElement | null;
  offsetParent: unknown;
  offsetWidth: number;
  scrollTop: number;
  scrollHeight: number;
}

declare const document: {
  addEventListener(type: "keydown" | "keyup", listener: (event: DomKeyEvent) => void, capture: boolean): void;
  removeEventListener(type: "keydown" | "keyup", listener: (event: DomKeyEvent) => void, capture: boolean): void;
  querySelectorAll(selector: string): ArrayLike<DomElement>;
  activeElement: unknown;
  getElementById(id: string): { remove(): void } | null;
  createElement(tag: "style"): { id: string; textContent: string };
  head: { appendChild(node: unknown): void };
};

/**
 * Calls `handler` when Escape is pressed while `node`, or something inside it, has the focus. Listens in the
 * capture phase, ahead of the app's own Escape handling, which would otherwise take the key first. A no-op off
 * the web.
 */
export function onEscapeKey(node: unknown, handler: () => void): () => void {
  if (Platform.OS !== "web" || !node) return () => {};
  const inside = (node as Partial<DomContains>).contains?.bind(node);
  const listener = (event: DomKeyEvent) => {
    if (event.key !== "Escape" || (event.target !== node && !inside?.(event.target))) return;
    event.preventDefault();
    event.stopPropagation();
    handler();
  };
  document.addEventListener("keydown", listener, true);
  return () => document.removeEventListener("keydown", listener, true);
}

interface DomWheelEvent {
  deltaY: number;
  /** 0 pixels, 1 lines, 2 pages. */
  deltaMode: number;
  preventDefault(): void;
  stopPropagation(): void;
}

interface DomScrollable {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}

interface DomWheelTarget {
  addEventListener(type: "wheel", listener: (event: DomWheelEvent) => void, options: { passive: boolean; capture: boolean }): void;
  removeEventListener(type: "wheel", listener: (event: DomWheelEvent) => void, options: { capture: boolean }): void;
}

function scrollableNode(scrollView: unknown): DomScrollable | null {
  if (typeof scrollView !== "object" || scrollView === null || !("getScrollableNode" in scrollView)) return null;
  const getter = scrollView.getScrollableNode;
  const node: unknown = typeof getter === "function" ? getter.call(scrollView) : null;
  return typeof node === "object" && node !== null && "scrollTop" in node ? (node as DomScrollable) : null;
}

/**
 * Scrolls a React Native ScrollView by the mouse wheel on the web, wherever the pointer is inside `area`
 * (the whole list, its headings and gaps too, not only its buttons). Inside the app's sidebar the wheel
 * otherwise reaches the list only in some places, or after it has been clicked once. Listens in the
 * capture phase, ahead of anything inside the list. At either end the wheel is left to the page.
 * Returns a cleanup; a no-op off the web.
 */
export function attachWheelScroll(scrollView: unknown, area: unknown): () => void {
  if (Platform.OS !== "web") return () => {};
  const node = scrollableNode(scrollView);
  if (!node || typeof area !== "object" || area === null || !("addEventListener" in area)) return () => {};
  const target = area as DomWheelTarget;
  const listener = (event: DomWheelEvent) => {
    const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaMode === 2 ? event.deltaY * node.clientHeight : event.deltaY;
    const next = Math.min(Math.max(0, node.scrollTop + delta), node.scrollHeight - node.clientHeight);
    if (next === node.scrollTop) return;
    node.scrollTop = next;
    event.preventDefault();
    event.stopPropagation();
  };
  target.addEventListener("wheel", listener, { passive: false, capture: true });
  return () => target.removeEventListener("wheel", listener, { capture: true });
}

/** The browser's navigator where there is one (desktop and web); undefined on phones. */
declare const navigator: { userAgent: string; clipboard?: { writeText(text: string): Promise<void> } } | undefined;

export function readUserAgent(): string | null {
  return typeof navigator === "undefined" ? null : navigator.userAgent;
}

export function clipboardWriter(): ((text: string) => Promise<void>) | null {
  const clipboard = typeof navigator === "undefined" ? undefined : navigator?.clipboard;
  return clipboard ? (text) => clipboard.writeText(text) : null;
}

/** Paseo draws a short tick per prompt of the chat on screen (its chat outline); the active one is wider. */
const OUTLINE_RAIL = '[data-testid="chat-outline-rail"]';
const OUTLINE_TICK = '[data-testid^="chat-outline-tick-"]';
/** The nearest ancestor of `node` that also holds the chat's scroll area: the chat pane the rail belongs to. */
function chatPaneOf(node: DomElement): DomElement | null {
  for (let at = node.parentElement; at; at = at.parentElement) {
    if (at.querySelector(CHAT_SCROLL)) return at;
  }
  return null;
}

/**
 * Scrolls a chat pane to its very end. Paseo's "scroll to bottom" button is not pressed: the test id sits on
 * its animated frame, not on the button inside, so a click there does nothing. The chat's scroll area is
 * moved instead, and again on the next two frames, since a virtualized list grows as it lays out its end.
 */
function scrollPaneToBottom(pane: DomElement): void {
  const scroll = chatScrollIn(pane);
  if (!scroll) return;
  const end = () => {
    scroll.scrollTop = scroll.scrollHeight;
  };
  end();
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => (end(), requestAnimationFrame(end)));
}

// The prompt the last Alt+↑/↓ went to. A prompt near the end cannot scroll up to the top of the chat, so
// Paseo keeps the one before it active; without this the next Alt+↓ would go to that same prompt again.
const promptMemo = () =>
  ((globalThis as Record<string, unknown>)["__paseoRecentChats.promptJump.v1"] ??= { rail: null, index: -1 }) as {
  rail: DomElement | null;
  index: number;
};

const OWN_MESSAGE_STYLE_ID = "paseo-recent-chats-own-messages";

/**
 * Tints the bubbles of your own messages in every chat (web and desktop), or takes the tint away. Paseo marks
 * them as "user-message"; one that another agent sent starts with a "Sent by" button and keeps Paseo's colour.
 * Works on what Paseo draws, like the prompt jump: it does nothing once Paseo changes that.
 */
export function setOwnMessageTint(on: boolean): void {
  if (Platform.OS !== "web" || typeof document === "undefined" || typeof document.createElement !== "function") return;
  const existing = document.getElementById(OWN_MESSAGE_STYLE_ID);
  if (!on) {
    existing?.remove();
    return;
  }
  if (existing) return;
  const style = document.createElement("style");
  style.id = OWN_MESSAGE_STYLE_ID;
  const tint = "rgba(56, 139, 253, 0.28)";
  style.textContent =
    `[data-testid="user-message"] > div:not(:has(> [role="button"])) > div:first-child` +
    ` { background-image: linear-gradient(${tint}, ${tint}) !important; box-shadow: inset 0 0 0 1px rgba(56, 139, 253, 0.55) !important; }`;
  document.head.appendChild(style);
}

const TERMINAL_TAB = '[data-testid^="workspace-tab-terminal_"][aria-selected="true"]';

/**
 * For back and forward: neither a chat nor a terminal is on screen (a plugin panel, settings), so back
 * returns to the chat left last instead of the one before it. Desktop and web; elsewhere a chat counts as shown.
 */
export const isAwayFromChats = (): boolean => Platform.OS === "web" && currentOpenChat() === null && selectedTerminalIds().length === 0;

/** Ids of the terminals whose tab is selected and on screen (web and desktop); empty elsewhere. */
export function selectedTerminalIds(): string[] {
  if (Platform.OS !== "web" || typeof document === "undefined" || typeof document.querySelectorAll !== "function") return [];
  const ids: string[] = [];
  for (const tab of Array.from(document.querySelectorAll(TERMINAL_TAB))) {
    if (tab.offsetParent === null) continue;
    const id = (tab as unknown as { getAttribute(name: string): string | null }).getAttribute("data-testid")?.slice("workspace-tab-terminal_".length);
    if (id) ids.push(id);
  }
  return ids;
}

const TERMINAL_WATCH_KEY = "__paseoRecentChats.terminalWatch.v1";
const TERMINAL_WATCH_MS = 1_500;

/**
 * Calls `onSelected` with a terminal's id each time its tab becomes the selected one on screen (web and
 * desktop). Plugins are not told which terminal is shown, so this reads Paseo's tab row (its test ids) every
 * 1.5 s while the window is shown. Every host's copy of the plugin asks for it, but one timer serves them all
 * (on globalThis): the newest copy's handler runs. Returns a cleanup.
 */
export function watchSelectedTerminals(onSelected: (terminalId: string) => void): () => void {
  if (Platform.OS !== "web" || typeof document === "undefined" || typeof document.querySelectorAll !== "function") return () => {};
  const holder = globalThis as unknown as Record<string, { handlers: ((id: string) => void)[]; timer: ReturnType<typeof setInterval> | null; selected: Set<string> } | undefined>;
  const shared = (holder[TERMINAL_WATCH_KEY] ??= { handlers: [], timer: null, selected: new Set() });
  shared.handlers.push(onSelected);
  if (!shared.timer) {
    shared.timer = setInterval(() => {
      if ((document as unknown as { hidden?: boolean }).hidden) return;
      const now = new Set(selectedTerminalIds());
      const handler = shared.handlers[shared.handlers.length - 1];
      for (const id of now) if (!shared.selected.has(id)) handler?.(id);
      shared.selected = now;
    }, TERMINAL_WATCH_MS);
  }
  return () => {
    shared.handlers = shared.handlers.filter((handler) => handler !== onSelected);
    if (shared.handlers.length === 0 && shared.timer) {
      clearInterval(shared.timer);
      shared.timer = null;
    }
  };
}

/**
 * Jumps the chat on screen to the previous or next of your own messages (or its start or end), as Alt+↑/↓,
 * Alt+Home and Alt+End do; see attachPromptJumpKeys. Returns false when there is no chat to move in.
 */
export function jumpPrompt(key: "ArrowUp" | "ArrowDown" | "Home" | "End"): boolean {
  if (Platform.OS !== "web" || typeof document === "undefined" || typeof document.querySelectorAll !== "function") return false;
  const memo = promptMemo();
  const rails = Array.from(document.querySelectorAll(OUTLINE_RAIL)).filter((rail) => rail.offsetParent !== null);
  const panes = rails.map((rail) => ({ rail, pane: chatPaneOf(rail) }));
  const chosen = panes.find(({ pane }) => pane?.contains(document.activeElement)) ?? panes[0];
  const byTestId = Array.from(document.querySelectorAll(CHAT_SCROLL_TEST_ID));
  const scrolls = (byTestId.length > 0 ? byTestId : Array.from(document.querySelectorAll('[id^="agent-chat-scroll"]'))).filter((el) => el.offsetParent !== null);
  const focusedPane = scrolls.find((el) => el.parentElement?.contains(document.activeElement))?.parentElement ?? scrolls[0]?.parentElement;
  const pane = chosen?.pane ?? focusedPane ?? null;
  if (!pane) return false;
  // Alt+End: straight to the end of the chat. Alt+Home: to its first message (the top without the outline).
  if (key === "End") {
    memo.index = -1;
    scrollPaneToBottom(pane);
    return true;
  }
  const ticks = chosen ? Array.from(chosen.rail.querySelectorAll(OUTLINE_TICK)) : [];
  if (key === "Home") {
    if (chosen && ticks[0]) {
      memo.rail = chosen.rail;
      memo.index = 0;
      ticks[0].click();
    } else {
      const scroll = chatScrollIn(pane);
      if (scroll) scroll.scrollTop = 0;
    }
    return true;
  }
  const down = key === "ArrowDown";
  if (!chosen) {
    // Fewer than two prompts, or the pane is too narrow for the outline: only "to the bottom" is left.
    if (down) scrollPaneToBottom(pane);
    return true;
  }
  // An inactive tick's pill is 10 px wide and the active one's 18, so the widest pill marks the active prompt.
  const widths = ticks.map((tick) => tick.firstElementChild?.offsetWidth ?? 0);
  const widest = Math.max(...widths);
  const highlighted = widest > Math.min(...widths) ? widths.indexOf(widest) : -1;
  // No active prompt (above the first one, or the outline not caught up after a jump): where the last jump
  // went, else the top or the end of the chat by the scroll position.
  const scroll = chatScrollIn(pane);
  const fallback = memo.rail === chosen.rail && memo.index >= 0 ? memo.index : scroll && scroll.scrollTop < 40 ? -1 : ticks.length - 1;
  const active = highlighted >= 0 ? highlighted : fallback;
  const current = memo.rail === chosen.rail && memo.index - 1 === active ? memo.index : active;
  const next = current + (down ? 1 : -1);
  if (next >= ticks.length) {
    memo.index = -1;
    scrollPaneToBottom(chosen.pane ?? pane);
    return true;
  }
  const index = Math.max(0, next);
  memo.rail = chosen.rail;
  memo.index = index;
  ticks[index]?.click();
  return true;
}

/**
 * Alt+↑ / Alt+↓ jump to the previous or next of your own messages in the chat on screen, like a press on
 * Paseo's chat outline (the ticks at the right edge). Past the newest message Alt+↓ scrolls to the bottom.
 * Plugins get no API for the chat, so this works on what Paseo draws (its test ids): web and desktop only,
 * and it does nothing once Paseo changes that. Left alone in terminals and code editors, where Alt+↑/↓ moves
 * lines, and on a Mac in text fields. The chat pane holding the focus wins; else the first one on screen.
 * Every host's copy registers it; the first listener marks the event. Returns a cleanup.
 */
export function attachPromptJumpKeys(): () => void {
  if (Platform.OS !== "web" || typeof document === "undefined" || typeof document.querySelectorAll !== "function") return () => {};
  const key = (event: DomKeyEvent) => {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown" && event.key !== "End" && event.key !== "Home") return;
    const target = event.target as { closest?(selector: string): unknown } | null;
    if (movesByWord(event.target) || target?.closest?.(".cm-editor")) return;
    const marked = event as DomKeyEvent & { __recentChatsPrompt?: boolean };
    if (marked.__recentChatsPrompt) return;
    if (!jumpPrompt(event.key)) return;
    marked.__recentChatsPrompt = true;
    event.preventDefault();
    event.stopPropagation();
  };
  document.addEventListener("keydown", key, true);
  return () => document.removeEventListener("keydown", key, true);
}

/**
 * Something done in the chat on screen: a click into its messages, or typing in a text field (the composer)
 * other than Alt, Ctrl or Cmd shortcuts. Every host's copy registers it; the first listener marks the event.
 * Returns a cleanup; a no-op off the web.
 */
// The chat's message list, also where a click counts as an interaction (with the messages in it).
const CHAT_AREA = `${CHAT_SCROLL}, [data-testid="assistant-message"], [data-testid="user-message"]`;

export function onChatInteraction(handler: () => void): () => void {
  if (Platform.OS !== "web" || typeof document === "undefined" || !isDomTarget(window)) return () => {};
  const once = (event: object) => {
    const marked = event as { __recentChatsInteraction?: boolean };
    if (marked.__recentChatsInteraction) return;
    marked.__recentChatsInteraction = true;
    handler();
  };
  // The click that brings the window back to the front is not an interaction with the chat. Returning by
  // keyboard (Alt+Tab) brings no click, so the next real one counts again shortly after the window is back.
  let returning = false;
  let settle: ReturnType<typeof setTimeout> | undefined;
  const away = () => {
    if (settle !== undefined) clearTimeout(settle);
    returning = true;
  };
  const back = () => {
    if (settle !== undefined) clearTimeout(settle);
    settle = setTimeout(() => {
      returning = false;
    }, 400);
  };
  const pointer = (event: DomPointerEvent) => {
    if (returning) {
      returning = false;
      return;
    }
    const target = event.target as { closest?(selector: string): unknown } | null;
    if (target?.closest?.(CHAT_AREA)) once(event);
  };
  const key = (event: DomKeyEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const node = event.target as { tagName?: string; isContentEditable?: boolean; className?: unknown } | null;
    if (!node || isTerminal(node)) return;
    const editable = node.isContentEditable === true || node.tagName === "INPUT" || node.tagName === "TEXTAREA";
    if (editable && (event.key.length === 1 || event.key === "Enter" || event.key === "Backspace")) once(event);
  };
  window.addEventListener("pointerdown", pointer, true);
  window.addEventListener("blur", away as never);
  window.addEventListener("focus", back as never);
  document.addEventListener("keydown", key, true);
  return () => {
    window.removeEventListener("pointerdown", pointer, true);
    window.removeEventListener("blur", away as never);
    window.removeEventListener("focus", back as never);
    if (settle !== undefined) clearTimeout(settle);
    document.removeEventListener("keydown", key, true);
  };
}

/**
 * Alt (with `shift`, Alt+Shift) plus the key with `code` ("KeyL"), from anywhere in the window except a terminal and, on a Mac, a text
 * field (where Option types a character). `handler` returns whether it used the key; then the event is taken.
 * Every host's copy registers it; the first listener that uses the event marks it. A no-op off the web.
 */
export function onAltKey(code: string, handler: () => boolean, shift = false): () => void {
  if (Platform.OS !== "web" || typeof document === "undefined") return () => {};
  const key = (event: DomKeyEvent) => {
    const keyed = event as DomKeyEvent & { code?: string; __recentChatsAltKey?: boolean };
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey !== shift || keyed.code !== code) return;
    if (keyed.__recentChatsAltKey || movesByWord(event.target)) return;
    if (!handler()) return;
    keyed.__recentChatsAltKey = true;
    event.preventDefault();
    event.stopPropagation();
  };
  document.addEventListener("keydown", key, true);
  return () => document.removeEventListener("keydown", key, true);
}

/**
 * Calls `handler(true)` while Alt and Shift are both held with nothing else, and `handler(false)` once either
 * is let go, another key joins, or the window loses focus. Only watches: no key is taken. A no-op off the web.
 */
export function onAltShiftHeld(handler: (held: boolean) => void): () => void {
  if (Platform.OS !== "web" || typeof document === "undefined" || !isDomTarget(window)) return () => {};
  const down = (event: DomKeyEvent) => {
    const modifierOnly = event.key === "Alt" || event.key === "Shift";
    handler(event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && (modifierOnly || /^Digit[1-9]$/.test((event as DomKeyEvent & { code?: string }).code ?? "")));
  };
  const up = (event: DomKeyEvent) => {
    if (!event.altKey || !event.shiftKey) handler(false);
  };
  const blur = () => handler(false);
  document.addEventListener("keydown", down, true);
  document.addEventListener("keyup", up, true);
  window.addEventListener("blur", blur as never);
  return () => {
    document.removeEventListener("keydown", down, true);
    document.removeEventListener("keyup", up, true);
    window.removeEventListener("blur", blur as never);
  };
}

/**
 * Presses the composer pill with this title (its accessibility label) in the chat on screen: the one in the
 * pane that holds the focus, else the first one shown. Returns whether one was found. A no-op off the web.
 */
export function pressComposerPill(title: string): boolean {
  if (Platform.OS !== "web" || typeof document === "undefined") return false;
  const pills = Array.from(document.querySelectorAll(`[aria-label="${title}"]`)).filter((pill) => pill.offsetParent !== null);
  const focused = pills.find((pill) => {
    const pane = chatPaneOf(pill);
    return pane?.contains(document.activeElement) ?? false;
  });
  const pill = focused ?? pills[0];
  if (!pill) return false;
  pill.click();
  return true;
}

/**
 * ↑, ↓ and Enter without modifiers, from anywhere but a terminal, while the caller is shown (a popup's list).
 * `handler` returns whether it used the key; then the key is taken. A no-op off the web.
 */
export function onListKeys(handler: (key: "up" | "down" | "pageUp" | "pageDown" | "home" | "end" | "enter") => boolean): () => void {
  if (Platform.OS !== "web" || typeof document === "undefined") return () => {};
  const key = (event: DomKeyEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || isTerminal(event.target)) return;
    // A title field open in the list (Alt+R) keeps its own Enter and arrows.
    if ((event.target as { tagName?: string } | null)?.tagName === "INPUT") return;
    const names = { ArrowUp: "up", ArrowDown: "down", PageUp: "pageUp", PageDown: "pageDown", Home: "home", End: "end", Enter: "enter" } as const;
    const name = names[event.key as keyof typeof names] ?? null;
    if (!name || !handler(name)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  document.addEventListener("keydown", key, true);
  return () => document.removeEventListener("keydown", key, true);
}

interface DomBoxElement {
  parentElement: DomBoxElement | null;
  getBoundingClientRect(): { left: number; top: number; width: number };
  style: { visibility: string; pointerEvents: string };
}

/**
 * Paseo keeps one open flag per composer pill and draws its popup for every copy of the composer it keeps
 * mounted, also hidden ones (earlier tabs). A hidden copy has no place on screen, so its popup lands in the
 * window's top-left corner. This hides that stray popup: the outermost frame around `node` that sits in the
 * corner. Checked a few times, since a popup is positioned a moment after it appears; a popup that moves
 * away from the corner is shown again. Returns a cleanup; a no-op off the web.
 */
export function hideStrayPopup(node: unknown, onStray: (stray: boolean) => void): () => void {
  if (Platform.OS !== "web" || !node || typeof (node as Partial<DomBoxElement>).getBoundingClientRect !== "function") return () => {};
  const inCorner = (element: DomBoxElement) => {
    const box = element.getBoundingClientRect();
    return box.left < 40 && box.top < 40 && box.width > 0;
  };
  let frame: DomBoxElement | null = null;
  const check = () => {
    let at = node as DomBoxElement;
    let outer: DomBoxElement | null = inCorner(at) ? at : null;
    // Up to the popup's frame: the ancestors that still sit in the corner, short of the whole window.
    for (let step = 0; step < 10 && at.parentElement; step++) {
      at = at.parentElement;
      const box = at.getBoundingClientRect();
      if (box.width >= 900 || !inCorner(at)) break;
      outer = at;
    }
    if (outer) {
      frame = outer;
      outer.style.visibility = "hidden";
      outer.style.pointerEvents = "none";
    } else if (frame) {
      frame.style.visibility = "";
      frame.style.pointerEvents = "";
      frame = null;
    }
    onStray(outer !== null);
  };
  const timers = [0, 60, 150, 350, 700].map((delay) => setTimeout(check, delay));
  return () => {
    for (const timer of timers) clearTimeout(timer);
  };
}

/**
 * Opens Paseo's own "Open project" picker (Ctrl+O, Cmd+O on a Mac): it searches folders on the host, browses
 * them and can create a new folder. Plugins get no call for it, so the shortcut is sent to the window. Returns
 * whether it could be sent (web and desktop only).
 */
export const openPaseoProjectPicker = (): boolean => sendPaseoShortcut("o", "KeyO", false);

/**
 * Sends one of Paseo's own shortcuts to the window, Ctrl (Cmd on a Mac) plus the key, with Shift when asked,
 * for actions plugins get no call for. Returns whether it could be sent (web and desktop only).
 */
export function sendPaseoShortcut(key: string, code: string, shift: boolean): boolean {
  if (Platform.OS !== "web" || typeof document === "undefined") return false;
  const KeyboardEventCtor = (globalThis as unknown as { KeyboardEvent?: new (type: string, init: object) => object }).KeyboardEvent;
  const target = globalThis as unknown as { dispatchEvent?(event: object): boolean };
  if (!KeyboardEventCtor || typeof target.dispatchEvent !== "function") return false;
  const mac = /Mac/.test(readUserAgent() ?? "");
  target.dispatchEvent(
    new KeyboardEventCtor("keydown", { key, code, ctrlKey: !mac, metaKey: mac, shiftKey: shift, bubbles: true, cancelable: true }),
  );
  return true;
}

interface DomMediaQueryList {
  matches: boolean;
  addEventListener?(type: "change", listener: () => void): void;
  removeEventListener?(type: "change", listener: () => void): void;
}

/** Desktop and web, as opposed to the phone apps. */
export const isWebApp = Platform.OS === "web";

/** False while the app is in the background (a phone's app switched away, a hidden browser tab). */
export const appActive = (): boolean => AppState.currentState !== "background" && AppState.currentState !== "inactive";

/** Calls `handler` with `appActive()` each time the app comes to the front or goes to the background. */
export function onAppActiveChange(handler: (active: boolean) => void): () => void {
  const subscription = AppState.addEventListener("change", () => handler(appActive()));
  return () => subscription.remove();
}

/** The browser's answer to a CSS media query, such as "(pointer: coarse)"; null off the web. */
export function mediaQuery(query: string): DomMediaQueryList | null {
  const win = globalThis as unknown as { matchMedia?(query: string): DomMediaQueryList };
  return Platform.OS === "web" && typeof win.matchMedia === "function" ? win.matchMedia(query) : null;
}
