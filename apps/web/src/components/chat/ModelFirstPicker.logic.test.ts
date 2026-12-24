import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { describe, expect, it } from "vite-plus/test";

import {
  account,
  accounts,
  claudeModels,
  LAB,
  lab,
  limit,
  model,
  NOW,
  PERSONAL,
  personal,
  STUDIO,
  studio,
  WORK,
  work,
} from "../../../test/modelFirstPickerFixture";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import {
  accountQuota,
  buildPickerModels,
  chooseAccount,
  type FavoriteModel,
  type PickerModel,
  pickerSections,
  searchPickerModels,
} from "./ModelFirstPicker.logic";

function build(
  providers: ReadonlyArray<ServerProvider>,
  favorites: ReadonlyArray<FavoriteModel> = [],
) {
  return buildPickerModels({
    entries: deriveProviderInstanceEntries(providers),
    optionsByInstance: new Map(providers.map(({ instanceId, models }) => [instanceId, models])),
    favorites,
    providerLabel: (driver) => ({ claudeAgent: "Claude", codex: "Codex" })[String(driver)],
    includes: () => true,
  });
}

const names = (models: ReadonlyArray<PickerModel>) => models.map(({ option }) => option.name);
const accountsOf = (found: PickerModel | undefined) =>
  found?.accounts.map(({ entry }) => entry.instanceId);

describe("buildPickerModels", () => {
  it("lists a model once for all accounts of its provider, and apart for another provider", () => {
    const { groups, models } = build(accounts);
    // Without a name of its own, a provider goes by its account's.
    expect(groups.map(({ label }) => label)).toEqual(["Claude", "Codex", "Lab"]);
    const opus = models.filter(({ option }) => option.slug === "claude-opus-5-5");
    expect(opus.map(accountsOf)).toEqual([[WORK, PERSONAL], [LAB]]);
  });

  it("lists what only one account offers", () => {
    const extra = { ...personal, models: [...claudeModels, model("claude-next", "Claude Next")] };
    const { models } = build([work, extra]);
    expect(accountsOf(models.find(({ option }) => option.slug === "claude-next"))).toEqual([
      PERSONAL,
    ]);
  });

  it("keeps agents of the registry apart, since they share only a driver", () => {
    const agent = (id: string) =>
      account(
        ProviderInstanceId.make(id),
        "acpRegistry",
        id,
        "#333333",
        [model("auto", "Auto")],
        [],
      );
    const { groups, models } = build([agent("devin"), agent("goose")]);
    expect(groups.map(({ label }) => label)).toEqual(["devin", "goose"]);
    expect(models).toHaveLength(2);
  });

  it("counts a star given on an account that is turned off now", () => {
    const { groups, models } = build(
      [{ ...work, enabled: false }, personal],
      [{ provider: WORK, model: "claude-opus-5-6" }],
    );
    const starred = models.filter(({ isFavorite }) => isFavorite);
    expect(names(starred)).toEqual(["Claude Opus 5.6"]);
    expect(accountsOf(starred[0])).toEqual([PERSONAL]);
    expect(groups).toHaveLength(1);
  });
});

describe("pickerSections", () => {
  it("moves favorites out of their provider and older models behind the rest", () => {
    const { groups, models } = build(accounts, [{ provider: PERSONAL, model: "claude-opus-5-6" }]);
    const [favorites, claude] = pickerSections(groups, models);
    expect(names(favorites?.models ?? [])).toEqual(["Claude Opus 5.6"]);
    expect(names(claude?.models ?? [])).toEqual([
      "Claude Sonnet 5.6",
      "Claude Opus 5.5",
      "Claude Fable 5.2",
      "Claude Haiku 5.5",
    ]);
    expect(names(claude?.more ?? [])).toEqual(["Claude Opus 4.6", "Claude Sonnet 4.6"]);
  });

  it("has no Favorites section without a star, and says when a provider has nothing else", () => {
    const { groups, models } = build([studio]);
    expect(pickerSections(groups, models).map(({ key }) => key)).toEqual(["codex"]);
    const starred = build(
      [studio],
      studio.models.map(({ slug }) => ({ provider: STUDIO, model: slug })),
    );
    expect(pickerSections(starred.groups, starred.models)[1]).toMatchObject({
      models: [],
      allFavorites: true,
    });
  });

  it("shortens a long list, but never to hide a single model", () => {
    const many = (count: number) => {
      const { groups, models } = build([
        { ...studio, models: Array.from({ length: count }, (_, at) => model(`m${at}`, `M${at}`)) },
      ]);
      const [section] = pickerSections(groups, models);
      return [section?.models.length, section?.more.length];
    };
    expect(many(13)).toEqual([13, 0]);
    expect(many(40)).toEqual([12, 28]);
  });
});

it("finds a model by its name and provider, and on an account by the account's name", () => {
  const { models } = build(accounts);
  const find = (query: string) => names(searchPickerModels(models, query).models);
  expect(find("fable")).toEqual(["Claude Fable 5.2"]);
  expect(find("codex luna")).toEqual(["GPT-6 Luna"]);
  // The same letters, scattered over "claudeAgent" and a model's name, must not count.
  expect(find("luna")).toEqual(["GPT-6 Luna"]);
  expect(find("personal haiku")).toEqual(["Claude Haiku 5.5"]);
  expect(find("studio")).toHaveLength(studio.models.length);
  expect(find("asta")[0]).toBe("GPT-6.3 Astra");
  // Work has no such model, and Personal's must not stand in for it.
  expect(find("llama work")).toEqual([]);
});

describe("an account named in a search", () => {
  const CLIENT = ProviderInstanceId.make("claude_client");
  const named = (displayNames: readonly [string, string], query: string) => {
    const { models } = build([
      { ...personal, displayName: displayNames[0] },
      { ...work, instanceId: CLIENT, displayName: displayNames[1] },
    ]);
    const found = searchPickerModels(models, query);
    return found.accounts.get(found.models[0]?.key ?? "");
  };

  it("limits the results to it", () => {
    expect(named(["Personal", "Client"], "opus cli")).toEqual(new Set([CLIENT]));
    expect(named(["Personal", "Client"], "opus")).toBeUndefined();
  });

  it("is the one most words describe, then the one they name in full", () => {
    expect(named(["Client", "Client Work"], "haiku client work")).toEqual(new Set([CLIENT]));
    expect(named(["Client", "Client Work"], "haiku client")).toEqual(new Set([PERSONAL]));
  });

  it("is told from another by one letter, a number, or what its name goes on with", () => {
    expect(named(["Work B", "Work A"], "haiku work a")).toEqual(new Set([CLIENT]));
    expect(named(["Work", "Work-2"], "haiku work-2")).toEqual(new Set([CLIENT]));
    expect(named(["Work", "Work-2"], "haiku work 2")).toEqual(new Set([CLIENT]));
    expect(named(["Work-2", "Work"], "haiku work")).toEqual(new Set([CLIENT]));
    expect(named(["Work", "Workshop"], "haiku works")).toEqual(new Set([CLIENT]));
    expect(named(["Work D", "Work C"], "haiku work c")).toEqual(new Set([CLIENT]));
    // Both fit, so the current account decides.
    expect(named(["Work A", "Work B"], "haiku work")).toEqual(new Set([PERSONAL, CLIENT]));
    expect(named(["Work", "Work 5"], "opus 5 work")).toEqual(new Set([PERSONAL]));
    expect(named(["Work", "Work 5"], "opus work 5")).toEqual(new Set([CLIENT]));
  });

  it("leaves a model's slug whole", () => {
    const numbered = { ...work, displayName: "Work 5" };
    const find = (query: string) =>
      names(searchPickerModels(build([personal, numbered]).models, query).models);
    expect(find("claude-opus-5-5 work")).toEqual(["Claude Opus 5.5"]);
    expect(find("work 5 claude-opus-5-5")).toEqual(["Claude Opus 5.5"]);
  });

  it("keeps out other providers' models that only have its letters inside a word", () => {
    const mini = { ...work, displayName: "Mini" };
    const find = (query: string, others: ReadonlyArray<ServerProvider>) => {
      const found = searchPickerModels(build([personal, mini, ...others]).models, query);
      return found.models.map(({ key, option }) => [option.name, found.accounts.has(key)]);
    };
    expect(find("mini neon", [lab])).toEqual([]);
    expect(find("mini haiku", [lab])).toEqual([["Claude Haiku 5.5", true]]);
    const small = { ...studio, models: [model("gpt-6-mini", "GPT-6 mini")] };
    expect(find("mini haiku", [small])).toEqual([["Claude Haiku 5.5", true]]);
    expect(find("gpt mini", [small])).toEqual([["GPT-6 mini", false]]);
    expect(find("mini", [small])[0]).toEqual(["GPT-6 mini", false]);
  });

  it("is never named by the provider's own name or a model's", () => {
    expect(named(["Claude", "Claude Work"], "claude haiku work")).toEqual(new Set([CLIENT]));
    expect(named(["Claude", "Opus team"], "claude opus")).toBeUndefined();
  });
});

describe("accountQuota", () => {
  const environmentId = EnvironmentId.make("local");
  const quota = (provider: ServerProvider, slug: string) =>
    accountQuota(environmentId, deriveProviderInstanceEntries([provider])[0]!, slug, NOW);

  it("shows the limit that runs out first for the model", () => {
    expect(quota(work, "claude-opus-5-6")).toMatchObject({ remaining: 40, level: "ok" });
    // Fable has an allowance of its own.
    expect(quota(work, "claude-fable-5-2")).toMatchObject({ remaining: 2, level: "critical" });
  });

  it("keeps Antigravity's quota for Gemini apart from its quota for other models", () => {
    expect(quota(lab, "gemini-4-neon")?.remaining).toBe(80);
    expect(quota(lab, "claude-opus-5-5")?.remaining).toBe(15);
  });

  it("leaves out budgets that OpenCode spends on other providers' models", () => {
    const windows = [
      { ...limit("console", "monthly", 100), providerIds: ["opencode"] },
      { ...limit("anthropic", "monthly", 10), providerIds: ["anthropic"] },
      limit("go_weekly", "weekly", 70),
    ];
    const open = account(LAB, "opencode", "Open", "#333333", [], windows);
    expect(quota(open, "anthropic/claude")?.remaining).toBe(90);
    expect(quota(open, "opencode/zen")?.remaining).toBe(0);
    expect(quota(open, "opencode-go/kimi")?.remaining).toBe(30);
  });

  it("has nothing to say without a reading, and marks an old one", () => {
    expect(quota({ ...studio, usageLimits: undefined }, "gpt-6-luna")).toBeNull();
    const checkedAt = new Date(NOW - 3 * 3_600_000).toISOString();
    const windows = [limit("primary", "session", 6)];
    expect(quota({ ...studio, usageLimits: { checkedAt, windows } }, "gpt-6-luna")).toEqual({
      remaining: 94,
      level: "ok",
      staleMs: 3 * 3_600_000,
    });
  });
});

describe("chooseAccount", () => {
  const { models } = build(accounts);
  const fable = models.find(({ option }) => option.slug === "claude-fable-5-2")!;
  const choose = (
    active: ProviderInstanceId,
    remaining: Partial<Record<string, number>>,
    blocked: ReadonlyArray<ProviderInstanceId> = [],
  ) =>
    chooseAccount(fable, active, {
      isBlocked: ({ entry }) => blocked.includes(entry.instanceId),
      quota: ({ instanceId }) => {
        const left = remaining[instanceId];
        return left === undefined ? null : { remaining: left, level: "ok", staleMs: null };
      },
    })?.entry.instanceId;

  it("stays on the current account, also when another has more left", () => {
    expect(choose(WORK, { [WORK]: 2, [PERSONAL]: 90 })).toBe(WORK);
  });

  it("coming from another provider, takes the account with the most left", () => {
    expect(choose(STUDIO, { [WORK]: 2, [PERSONAL]: 90 })).toBe(PERSONAL);
    expect(choose(STUDIO, {})).toBe(WORK);
    expect(choose(STUDIO, { [WORK]: 0 })).toBe(PERSONAL);
  });

  it("skips accounts that cannot run it", () => {
    expect(choose(WORK, {}, [WORK])).toBe(PERSONAL);
    expect(choose(WORK, {}, [WORK, PERSONAL])).toBeUndefined();
  });
});
