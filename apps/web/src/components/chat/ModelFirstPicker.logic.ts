import { rankModelPickerSearch } from "@t3tools/client-runtime/model-search";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import { collectLimitAccounts, windowLimitsModel } from "@t3tools/shared/usageLimits";

import { isProviderInstancePickerReady, type ProviderInstanceEntry } from "../../providerInstances";
import { type LimitLevel, providerLimits } from "../sidebar/SidebarLimits.logic";
import type { ModelEsque } from "./providerIconUtils";

/** Past this, a provider's list keeps the rest behind "Show more", next to its older models. */
const SECTION_ROWS = 12;
/** Ranked best first, so nobody reads further than this. */
const MAX_RESULTS = 50;

/** One account that offers a model. */
export interface PickerAccount {
  readonly entry: ProviderInstanceEntry;
  readonly option: ModelEsque;
}

/** One row: a model, whichever accounts offer it. */
export interface PickerModel {
  readonly key: string;
  readonly group: PickerGroup;
  readonly option: ModelEsque;
  readonly accounts: ReadonlyArray<PickerAccount>;
  readonly isFavorite: boolean;
}

export interface PickerGroup {
  readonly key: string;
  readonly driverKind: ProviderDriverKind;
  readonly label: string;
  /** Every enabled account of the provider, also those that cannot run a model yet. */
  readonly entries: ReadonlyArray<ProviderInstanceEntry>;
}

export interface PickerSection {
  readonly key: string;
  /** Null for sections that mix providers: Favorites and search results. */
  readonly group: PickerGroup | null;
  readonly models: ReadonlyArray<PickerModel>;
  /** Older models, and what does not fit a long list. */
  readonly more: ReadonlyArray<PickerModel>;
  /** The provider's models are all in Favorites. */
  readonly allFavorites: boolean;
}

export const FAVORITES_SECTION = "favorites";
export const RESULTS_SECTION = "results";

/** These drivers wrap a different agent or endpoint per instance, so each is a provider of its own. */
export function pickerGroupKey(
  entry: Pick<ProviderInstanceEntry, "driverKind" | "instanceId">,
): string {
  return entry.driverKind === "acpRegistry" || entry.driverKind === "openaiCompatible"
    ? `${entry.driverKind}:${entry.instanceId}`
    : entry.driverKind;
}

export function pickerModelKey(
  entry: Pick<ProviderInstanceEntry, "driverKind" | "instanceId">,
  slug: string,
): string {
  return `${pickerGroupKey(entry)}\n${slug}`;
}

export interface FavoriteModel {
  readonly provider: ProviderInstanceId;
  readonly model: string;
}

/**
 * Groups accounts by provider and lists each model once. A star given on any account of the
 * provider counts, also on one that is turned off now.
 */
export function buildPickerModels(input: {
  readonly entries: ReadonlyArray<ProviderInstanceEntry>;
  readonly optionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<ModelEsque>>;
  readonly favorites: ReadonlyArray<FavoriteModel>;
  readonly providerLabel: (driver: ProviderDriverKind) => string | undefined;
  readonly includes: (entry: ProviderInstanceEntry, option: ModelEsque) => boolean;
}): { readonly groups: ReadonlyArray<PickerGroup>; readonly models: ReadonlyArray<PickerModel> } {
  const entriesByGroup = new Map<string, ProviderInstanceEntry[]>();
  for (const entry of input.entries) {
    if (!entry.enabled) continue;
    const entries = entriesByGroup.get(pickerGroupKey(entry));
    if (entries) entries.push(entry);
    else entriesByGroup.set(pickerGroupKey(entry), [entry]);
  }
  const groupKeyByInstance = new Map(
    input.entries.map((entry) => [entry.instanceId, pickerGroupKey(entry)] as const),
  );
  const favoriteKeys = new Set(
    input.favorites.map(({ provider, model }) => `${groupKeyByInstance.get(provider)}\n${model}`),
  );
  const groups: PickerGroup[] = [];
  const models: PickerModel[] = [];
  for (const [key, entries] of entriesByGroup) {
    const [first] = entries;
    if (!first) continue;
    const ownLabel = key === first.driverKind ? input.providerLabel(first.driverKind) : undefined;
    const group = {
      key,
      driverKind: first.driverKind,
      label: ownLabel ?? first.displayName,
      entries,
    };
    groups.push(group);
    const accountsBySlug = new Map<string, PickerAccount[]>();
    for (const entry of entries) {
      for (const option of input.optionsByInstance.get(entry.instanceId) ?? []) {
        if (!input.includes(entry, option)) continue;
        const accounts = accountsBySlug.get(option.slug);
        if (!accounts) accountsBySlug.set(option.slug, [{ entry, option }]);
        else if (accounts.at(-1)?.entry !== entry) accounts.push({ entry, option });
      }
    }
    for (const [slug, accounts] of accountsBySlug) {
      const modelKey = pickerModelKey(first, slug);
      models.push({
        key: modelKey,
        group,
        option: (accounts.find(({ option }) => !option.isUnavailable) ?? accounts[0]!).option,
        accounts,
        isFavorite: favoriteKeys.has(modelKey),
      });
    }
  }
  return { groups, models };
}

/** Favorites first, then one section per provider without the models Favorites already shows. */
export function pickerSections(
  groups: ReadonlyArray<PickerGroup>,
  models: ReadonlyArray<PickerModel>,
): ReadonlyArray<PickerSection> {
  const favorites = models.filter((model) => model.isFavorite);
  const sections = groups.map((group): PickerSection => {
    const own = models.filter((model) => model.group === group);
    const rest = own.filter((model) => !model.isFavorite);
    const current = rest.filter((model) => !model.option.isLegacy);
    // One hidden row would cost as much room as its "Show more".
    const shown = current.length > SECTION_ROWS + 1 ? SECTION_ROWS : current.length;
    return {
      key: group.key,
      group,
      models: current.slice(0, shown),
      more: [...current.slice(shown), ...rest.filter((model) => model.option.isLegacy)],
      allFavorites: own.length > 0 && rest.length === 0,
    };
  });
  if (favorites.length === 0) return sections;
  return [
    {
      key: FAVORITES_SECTION,
      group: null,
      models: favorites,
      more: [],
      allFavorites: false,
    },
    ...sections,
  ];
}

const wordsOf = (text: string) => text.toLowerCase().split(/\s+/).filter(Boolean);

function rankModels(candidates: ReadonlyArray<PickerModel>, text: string) {
  const ranked = rankModelPickerSearch(candidates, text, ({ option, group, isFavorite }) => ({
    name: option.name,
    slug: option.slug,
    ...(option.shortName ? { shortName: option.shortName } : {}),
    ...(option.subProvider ? { subProvider: option.subProvider } : {}),
    driverKind: group.driverKind,
    providerDisplayName: group.label,
    isFavorite,
  }));
  const exact = ranked.filter(({ option, group }) => {
    const found = [option.name, option.shortName, option.slug, option.subProvider, group.label]
      .join(" ")
      .toLowerCase();
    return wordsOf(text).every((word) => found.includes(word));
  });
  // Loose matches help with a typo. Across every provider they are noise next to a real one.
  return { exact, best: exact.length > 0 ? exact : ranked };
}

/** A name's words, so that "Work-2" is told from "Work". */
const partsOf = (text: string) =>
  text
    .toLowerCase()
    .split(/[\s,:;/|\p{Pd}\p{Pc}\p{Ps}\p{Pe}]+/u)
    .filter(Boolean);

const modelParts = ({ group, option }: PickerModel) =>
  [group.label, option.name, option.shortName, option.slug, option.subProvider].flatMap((text) =>
    partsOf(text ?? ""),
  );

/**
 * The accounts a search names, and the words that do it. A word that also starts the provider's
 * name or one of its models means those, unless the search has the account's name in full: "claude
 * opus" is no search for an account called Claude, but "opus work 5" is one for Work 5. The account
 * with the most words wins, then the one whose words are not just begun, then the one named in full.
 */
function accountsNamedBy(models: ReadonlyArray<PickerModel>, words: ReadonlyArray<string>) {
  const knownByGroup = new Map<PickerGroup, Set<string>>();
  for (const model of models) {
    const known = knownByGroup.get(model.group) ?? new Set();
    knownByGroup.set(model.group, known);
    for (const part of modelParts(model)) known.add(part);
  }
  const candidates = [...knownByGroup].flatMap(([group, known]) => {
    const meansModel = (word: string) => [...known].some((part) => part.startsWith(word));
    return group.entries.map(({ instanceId, displayName }) => {
      const parts = partsOf(displayName);
      const inFull =
        parts.length > 0 &&
        words.some((_, start) => parts.every((part, index) => words[start + index] === part));
      const own = inFull ? parts : words.filter((word) => !meansModel(word));
      const exact = own.filter((word) => parts.includes(word));
      const left = parts.filter((part) => !exact.includes(part));
      const begun = own.filter(
        (word) => !exact.includes(word) && left.some((part) => part.startsWith(word)),
      );
      // One letter says something only next to more of the name, or when it is a whole word of it.
      const isNamed =
        exact.some((word) => !meansModel(word)) || begun.some((word) => word.length > 1);
      const count = exact.length + begun.length;
      return {
        instanceId,
        // A model's word still narrows the list to it: "opus team" on the account Opus Team. The
        // "2" of Work-2 does not, though a slug such as "fable-5-2" has one as well.
        words: [...exact, ...begun].filter((word) => word.length === 1 || !known.has(word)),
        score: isNamed
          ? count * 100 + exact.length * 2 + (exact.length === parts.length ? 1 : 0)
          : 0,
      };
    });
  });
  const top = Math.max(0, ...candidates.map(({ score }) => score));
  const named = candidates.filter(({ score }) => score > 0 && score === top);
  return {
    instanceIds: new Set(named.map(({ instanceId }) => instanceId)),
    words: new Set(named.flatMap((candidate) => candidate.words)),
  };
}

/** Leaves a slug whole, since "claude opus 5 5" would find 5.6 as well. */
function withoutWords(query: string, names: ReadonlySet<string>): string {
  return wordsOf(query)
    .flatMap((word) => {
      const parts = partsOf(word);
      if (parts.every((part) => names.has(part))) return [];
      // The "5" of Work 5 is no reason to take one out of "opus-5-5".
      return parts.some((part) => part.length > 1 && names.has(part))
        ? parts.filter((part) => !names.has(part))
        : [word];
    })
    .join(" ");
}

/**
 * Matches on the model and its provider. A word that names an account, as in "opus work", narrows
 * the list to that account instead, and a pick may then run on no other.
 */
export function searchPickerModels(
  models: ReadonlyArray<PickerModel>,
  query: string,
): {
  readonly models: ReadonlyArray<PickerModel>;
  /** The accounts a result is limited to, by the model's key. */
  readonly accounts: ReadonlyMap<string, ReadonlySet<ProviderInstanceId>>;
} {
  const words = partsOf(query);
  const named = accountsNamedBy(models, words);
  const all = rankModels(models, query);
  if (named.instanceIds.size === 0) {
    return { models: all.best.slice(0, MAX_RESULTS), accounts: new Map() };
  }
  const onNamed = rankModels(
    models.filter(({ accounts }) =>
      accounts.some(({ entry }) => named.instanceIds.has(entry.instanceId)),
    ),
    withoutWords(query, named.words),
  );
  // Another provider's model can have the account's name for a word of its own, as GPT mini does
  // for an account called Mini. Letters inside a word, as in Gemini, are no match for it.
  const namesakes = all.exact.filter((model) =>
    [...named.words].every((word) => modelParts(model).some((part) => part.startsWith(word))),
  );
  const own = namesakes.length > 0 ? onNamed.exact : onNamed.best;
  return {
    models: [...new Set([...namesakes, ...own])].slice(0, MAX_RESULTS),
    accounts: new Map(own.map(({ key }) => [key, named.instanceIds] as const)),
  };
}

export interface AccountQuota {
  readonly remaining: number;
  readonly level: LimitLevel;
  /** How old the reading is, once it is too old to trust. */
  readonly staleMs: number | null;
}

/** Whether a limit counts for the model, by the rules `exhaustedUsageWindow` applies to a full one. */
function limitsModel(
  driver: ProviderDriverKind,
  window: ServerProviderUsageWindow,
  slug: string,
): boolean {
  if (!windowLimitsModel(window, slug)) return false;
  if (window.modelIds && !window.modelIds.includes(slug)) return false;
  if (window.providerIds && !window.providerIds.includes(slug.split("/")[0] ?? "")) return false;
  // OpenCode's Go plan covers only the models it sells itself.
  if (driver === "opencode") return !window.id.startsWith("go_") || slug.startsWith("opencode-go/");
  if (driver !== "antigravity") return true;
  // Antigravity sells one quota for Gemini and one for everybody else's models.
  if (window.id.startsWith("gemini-")) return slug.startsWith("gemini");
  return !window.id.startsWith("3p-") || !slug.startsWith("gemini");
}

/** What the account has left for this one model: the limit that runs out first. */
export function accountQuota(
  environmentId: EnvironmentId,
  entry: ProviderInstanceEntry,
  slug: string,
  now: number,
): AccountQuota | null {
  const accounts = collectLimitAccounts(
    new Map([
      [
        environmentId,
        {
          entry: { target: { label: "" } },
          serverConfig: { providers: [entry.snapshot] },
        },
      ],
    ]),
  );
  const profile = providerLimits(accounts, now)[0]?.profiles[0];
  if (!profile) return null;
  const cells = profile.all.filter(({ window }) => limitsModel(entry.driverKind, window, slug));
  // Cursor's windows each cover models it does not name, so only its main figure is safe to show.
  const [first, ...rest] = entry.driverKind === "cursor" ? [profile.tightest] : cells;
  if (!first) return null;
  const tightest = rest.reduce((low, cell) => (cell.remaining < low.remaining ? cell : low), first);
  return { remaining: tightest.remaining, level: tightest.level, staleMs: profile.staleMs };
}

/**
 * The account a pick runs on: the current one when it offers the model, else the one with the most
 * left. An account without a reading may be full, so it goes before an empty one only.
 */
export function chooseAccount(
  model: PickerModel,
  currentInstanceId: ProviderInstanceId,
  input: {
    readonly isBlocked: (account: PickerAccount) => boolean;
    readonly quota: (entry: ProviderInstanceEntry, slug: string) => AccountQuota | null;
  },
): PickerAccount | null {
  const open = model.accounts.filter(
    (account) => !account.option.isUnavailable && !input.isBlocked(account),
  );
  const current = open.find(({ entry }) => entry.instanceId === currentInstanceId);
  if (current) return current;
  const left = (account: PickerAccount) =>
    input.quota(account.entry, account.option.slug)?.remaining ?? 0.5;
  return open.reduce<PickerAccount | null>(
    (best, account) => (best === null || left(account) > left(best) ? account : best),
    null,
  );
}

/** The account a provider's rail icon stands for: one that works, when there is one. */
export function representativeEntry(group: PickerGroup): ProviderInstanceEntry {
  return group.entries.find(isProviderInstancePickerReady) ?? group.entries[0]!;
}
