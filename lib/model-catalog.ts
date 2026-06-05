import type { Provider, TokenUsage } from "@/lib/types";

export type ModelPrice = {
  inputPerMillion: number;
  cachedInputPerMillion?: number;
  outputPerMillion: number;
};

export type ModelCatalogEntry = {
  provider: Provider;
  model: string;
  label: string;
  pricing: ModelPrice;
};

export const modelCatalog = [
  {
    provider: "openai",
    model: "gpt-5.5",
    label: "GPT-5.5",
    pricing: {
      inputPerMillion: 0,
      cachedInputPerMillion: 0,
      outputPerMillion: 0
    }
  },
  {
    provider: "openai",
    model: "gpt-5.4-mini",
    label: "gpt-5.4-mini",
    pricing: {
      inputPerMillion: 0.75,
      cachedInputPerMillion: 0.075,
      outputPerMillion: 4.5
    }
  },
  {
    provider: "openai",
    model: "gpt-5.4",
    label: "GPT-5.4",
    pricing: {
      inputPerMillion: 0,
      cachedInputPerMillion: 0,
      outputPerMillion: 0
    }
  },
  {
    provider: "gemini",
    model: "gemini-3.1-pro",
    label: "Gemini 3.1 Pro",
    pricing: {
      inputPerMillion: 0,
      outputPerMillion: 0
    }
  },
  {
    provider: "gemini",
    model: "gemini-3.5-flash",
    label: "Gemini 3.5 Flash",
    pricing: {
      inputPerMillion: 0,
      outputPerMillion: 0
    }
  },
  {
    provider: "gemini",
    model: "gemini-3-flash",
    label: "Gemini 3 Flash",
    pricing: {
      inputPerMillion: 0,
      outputPerMillion: 0
    }
  }
] as const satisfies readonly ModelCatalogEntry[];

export const defaultProvider: Provider = "openai";
export const providerDefaultModels = {
  openai: "gpt-5.4-mini",
  gemini: "gemini-3.5-flash"
} satisfies Record<Provider, string>;
export const defaultModel = providerDefaultModels[defaultProvider];

export const providerModels = modelCatalog.reduce(
  (groups, entry) => {
    groups[entry.provider].push(entry.model);
    return groups;
  },
  {
    openai: [] as string[],
    gemini: [] as string[]
  } satisfies Record<Provider, string[]>
);

export function getModelLabel(model: string) {
  return modelCatalog.find((entry) => entry.model === model)?.label ?? model;
}

export function getDefaultModelForProvider(provider: Provider) {
  return providerDefaultModels[provider];
}

export function getModelCatalogEntry(provider: Provider, model: string) {
  return modelCatalog.find((entry) => entry.provider === provider && entry.model === model) ?? null;
}

export function estimateModelCallCost(provider: Provider, model: string, usage: TokenUsage) {
  const entry = getModelCatalogEntry(provider, model) as ModelCatalogEntry | null;

  if (!entry) {
    return 0;
  }

  const cachedInputTokens = usage.cachedInputTokens ?? 0;
  const billableInputTokens = Math.max((usage.inputTokens ?? 0) - cachedInputTokens, 0);
  const cachedInputCost =
    cachedInputTokens *
    ((entry.pricing.cachedInputPerMillion ?? entry.pricing.inputPerMillion) / 1_000_000);
  const inputCost = billableInputTokens * (entry.pricing.inputPerMillion / 1_000_000);
  const outputCost = (usage.outputTokens ?? 0) * (entry.pricing.outputPerMillion / 1_000_000);

  return inputCost + cachedInputCost + outputCost;
}
