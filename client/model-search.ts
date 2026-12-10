// Search over the models a host offers, for the catch-up model picker. Pure.
import type { ProviderModels } from "./store";

export interface ModelChoice {
  /** `provider/model`, as saved and as the host's Paseo takes it. */
  id: string;
  label: string;
  providerLabel: string;
}

/** Every model in provider order, kept to those whose provider, name or id hold every word of `query`. */
export function filterModels(providers: readonly ProviderModels[], query: string): ModelChoice[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return providers.flatMap((provider) =>
    provider.models
      .map((model) => ({ id: model.id, label: model.label, providerLabel: provider.label }))
      .filter((choice) => {
        const text = `${choice.providerLabel} ${choice.label} ${choice.id}`.toLowerCase();
        return words.every((word) => text.includes(word));
      }),
  );
}
