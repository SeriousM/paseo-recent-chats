// Finding Lucide icons by what is typed in the icon editor: the quick picks that match, and other icons
// that match, by name first and then by their search words. Names are PascalCase in the app ("ChartBar")
// and kebab-case on lucide.dev ("chart-bar"); both are understood.
import { LUCIDE_ICONS } from "./lucide-icons";

interface Entry {
  kebab: string;
  name: string;
  words: readonly string[];
}

/** "ChartBar", "Gamepad2" -> "chart-bar", "gamepad-2". */
export const kebabName = (name: string): string =>
  name
    .replace(/([a-z])([A-Z0-9])/g, "$1-$2")
    .replace(/([0-9])([A-Za-z])/g, "$1-$2")
    .toLowerCase();

/** "chart-bar", "chart bar", "ChartBar" -> "ChartBar". */
export const pascalName = (text: string): string =>
  kebabName(text.trim())
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");

let entries: Entry[] | null = null;
function all(): Entry[] {
  entries ??= LUCIDE_ICONS.split("\n").map((line) => {
    const [kebab = "", ...words] = line.split(" ");
    return { kebab, name: pascalName(kebab), words };
  });
  return entries;
}

/** The app's name of the icon called `text` (either form), or null when there is no such icon. */
export function knownIcon(text: string): string | null {
  const kebab = kebabName(text.trim()).replace(/[\s_]+/g, "-");
  return all().find((entry) => entry.kebab === kebab)?.name ?? null;
}

/** 0 for a name that starts with the query, 1 for one that contains it, 2 for a matching search word. */
function rank(entry: Entry, query: string): number | null {
  if (entry.kebab.startsWith(query)) return 0;
  if (entry.kebab.includes(query)) return 1;
  if (entry.words.some((word) => word.startsWith(query))) return 2;
  return null;
}

/**
 * For the editor's name field: which `quickPicks` match `text` (all of them for empty text), and up to
 * `limit` other icons that match, best first.
 */
export function searchIcons(
  text: string,
  quickPicks: readonly string[],
  limit = 24,
): { picks: string[]; more: string[] } {
  const query = kebabName(text.trim()).replace(/[\s_]+/g, "-");
  if (!query) return { picks: [...quickPicks], more: [] };
  const byKebab = new Map(all().map((entry) => [entry.kebab, entry]));
  const picks = quickPicks.filter((name) => {
    const entry = byKebab.get(kebabName(name)) ?? { kebab: kebabName(name), name, words: [] };
    return rank(entry, query) !== null;
  });
  const taken = new Set(quickPicks.map(kebabName));
  const more = all()
    .filter((entry) => !taken.has(entry.kebab))
    .map((entry) => ({ entry, score: rank(entry, query) }))
    .filter((found): found is { entry: Entry; score: number } => found.score !== null)
    .sort((a, b) => a.score - b.score || a.entry.kebab.length - b.entry.kebab.length || a.entry.kebab.localeCompare(b.entry.kebab))
    .slice(0, limit)
    .map((found) => found.entry.name);
  return { picks, more };
}
