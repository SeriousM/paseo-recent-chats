// One host's catch-up model in the settings: the chosen model with its id, and a picker with a search field
// over every model the host's providers offer. Search matches the provider, the model's name and its id.
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, Text, View } from "react-native";
import { getStore } from "./runtime";
import { SearchBox } from "./search-box";
import { filterModels, type ModelChoice } from "./model-search";
import type { ProviderModels } from "./store";

const MONO = Platform.select({ ios: "Menlo", android: "monospace", default: "ui-monospace, Menlo, Consolas, monospace" });
const LIST_HEIGHT = 300;

export function CatchUpModelPicker({ theme, compact, hostId, label, value }: { theme: PluginTheme; compact: boolean; hostId: string; label: string; value: string | null }) {
  const c = theme.colors;
  const [providers, setProviders] = useState<ProviderModels[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState(0);
  const list = useRef<ScrollView>(null);
  // Where each option sits in the list (its top and bottom), so the keyboard choice can be scrolled into view.
  const spans = useRef<{ top: number; bottom: number }[]>([]);
  const scrolled = useRef(0);
  useEffect(() => {
    const span = spans.current[chosen];
    if (!open || !span) return;
    if (span.top < scrolled.current) list.current?.scrollTo({ y: span.top, animated: false });
    else if (span.bottom > scrolled.current + LIST_HEIGHT) list.current?.scrollTo({ y: span.bottom - LIST_HEIGHT, animated: false });
  }, [chosen, open]);
  useEffect(() => {
    let live = true;
    getStore()
      .listModels(hostId)
      .then(
        (list) => live && setProviders(list),
        (reason: unknown) => live && setError(reason instanceof Error ? reason.message : String(reason)),
      );
    return () => {
      live = false;
    };
  }, [hostId]);
  const matches = useMemo(() => filterModels(providers ?? [], query), [providers, query]);
  // "None" leads the list while nothing is searched, so the pill can be switched off from here.
  const options: (ModelChoice | null)[] = query.trim() ? matches : [null, ...matches];
  const current = value ? filterModels(providers ?? [], "").find((choice) => choice.id === value) : undefined;
  const pick = (choice: ModelChoice | null) => {
    getStore().setCatchUpModel(hostId, choice?.id ?? null);
    setOpen(false);
    setQuery("");
  };
  const toggle = () => {
    setOpen(!open);
    setQuery("");
    setChosen(0);
  };
  const muted = { color: c.foregroundMuted, fontSize: 12 };
  const mono = { color: c.foregroundMuted, fontSize: 11.5, fontFamily: MONO };

  return (
    <View style={{ padding: 12, gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={{ color: c.foreground, fontSize: 14 }}>{label}</Text>
          {value ? (
            <>
              <Text numberOfLines={1} style={{ color: c.foreground, fontSize: 12.5 }}>
                {current ? `${current.providerLabel} \u00B7 ${current.label}` : providers ? "Not offered by this host now" : ""}
              </Text>
              <Text numberOfLines={1} selectable style={mono}>
                {value}
              </Text>
            </>
          ) : (
            <Text style={muted}>None: the Catch up pill is off on this host.</Text>
          )}
          {error ? <Text style={{ color: c.statusDanger, fontSize: 12 }}>{`Could not list the models: ${error}`}</Text> : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={open ? `Close the model list of ${label}` : `Choose the catch-up model of ${label}`}
          accessibilityState={{ expanded: open, disabled: !providers }}
          disabled={!providers}
          onPress={toggle}
          style={({ pressed }) => ({
            minHeight: compact ? 44 : 32,
            paddingHorizontal: 14,
            borderRadius: 8,
            borderWidth: 1,
            borderColor: c.border,
            justifyContent: "center",
            opacity: !providers ? 0.4 : pressed ? 0.6 : 1,
          })}
        >
          <Text style={{ color: c.foreground }}>{providers ? (open ? "Close" : value ? "Change" : "Choose") : error ? "No models" : "Loading\u2026"}</Text>
        </Pressable>
      </View>
      {open && providers ? (
        <View style={{ gap: 6 }}>
          <SearchBox
            theme={theme}
            compact={compact}
            value={query}
            onChange={(text) => {
              setQuery(text);
              setChosen(0);
            }}
            placeholder="Search by provider, name or id"
            autoFocus
            onEscape={toggle}
            onListKey={(key) => {
              if (options.length === 0) return false;
              if (key === "enter") pick(options[Math.min(chosen, options.length - 1)] ?? null);
              else setChosen((at) => (key === "down" ? Math.min(options.length - 1, at + 1) : Math.max(0, at - 1)));
              return true;
            }}
          />
          <ScrollView
            ref={list}
            nestedScrollEnabled
            scrollEventThrottle={16}
            onScroll={(event) => {
              scrolled.current = event.nativeEvent.contentOffset.y;
            }}
            style={{ maxHeight: LIST_HEIGHT, borderRadius: 8, borderWidth: 1, borderColor: c.border }}>
            {options.length === 0 ? <Text style={[muted, { padding: 10 }]}>No model matches.</Text> : null}
            {options.map((choice, index) => {
              const on = (choice?.id ?? null) === value;
              const heading = choice && choice.providerLabel !== options[index - 1]?.providerLabel;
              return (
                <View
                  key={choice?.id ?? "none"}
                  onLayout={(event) => {
                    const { y, height } = event.nativeEvent.layout;
                    spans.current[index] = { top: y, bottom: y + height };
                  }}
                >
                  {heading ? (
                    <Text style={{ color: c.foregroundMuted, fontSize: 11, fontWeight: "600", paddingHorizontal: 10, paddingTop: 8, paddingBottom: 2 }}>
                      {choice.providerLabel}
                    </Text>
                  ) : null}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                    accessibilityLabel={choice ? `${choice.providerLabel} ${choice.label}, ${choice.id}` : "None, Catch up off on this host"}
                    onPress={() => pick(choice)}
                    style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 8,
                      paddingHorizontal: 10,
                      paddingVertical: compact ? 9 : 5,
                      backgroundColor: index === chosen || hovered ? c.surface2 : "transparent",
                      opacity: pressed ? 0.6 : 1,
                    })}
                  >
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text numberOfLines={1} style={{ color: c.foreground, fontSize: 13 }}>
                        {choice ? choice.label : "None"}
                      </Text>
                      <Text numberOfLines={1} style={mono}>
                        {choice ? choice.id : "Catch up off on this host"}
                      </Text>
                    </View>
                    {on ? <Icon name="Check" size={14} color={c.accent} /> : null}
                  </Pressable>
                </View>
              );
            })}
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
}
