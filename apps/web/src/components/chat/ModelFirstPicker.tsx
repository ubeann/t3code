import { useAtomValue } from "@effect/atom-react";
import {
  isReasoningControl,
  selectableProviderOptionChoices,
} from "@t3tools/client-runtime/model-traits";
import { providerClients } from "@t3tools/client-runtime/provider-clients";
import { formatProviderUpdateRequiredNotice } from "@t3tools/client-runtime/providerUpdateRequiredModels";
import {
  normalizeProviderAccentColor,
  providerAccentForegroundColor,
} from "@t3tools/client-runtime/state/provider-instance-display";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ANTIGRAVITY_DEFAULT_MODEL, type ProviderOptionDescriptor } from "@t3tools/contracts/model";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import { usageLimitDisplayPercent } from "@t3tools/shared/usageLimits";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { T, useGT, useLocale, useMessages, Var } from "gt-react";
import {
  BrainIcon,
  CheckIcon,
  type LucideIcon,
  SearchXIcon,
  SlidersHorizontalIcon,
  StarIcon,
  UserRoundIcon,
  WorkflowIcon,
  XIcon,
  ZapIcon,
} from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";

import { isCommandPaletteOpen } from "../../commandPaletteBus";
import { useNowMinute } from "../../hooks/useNowMinute";
import {
  useClientSettings,
  useEnvironmentModelPreferences,
  useToggleEnvironmentModelFavorite,
} from "../../hooks/useSettings";
import {
  modelPickerJumpCommandForIndex,
  modelPickerJumpIndexFromCommand,
  modelPickerJumpModifiersHeld,
  resolveShortcutCommand,
  shortcutLabelForCommand,
} from "../../keybindings";
import { announce } from "../../lib/announce";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { cn } from "../../lib/utils";
import { registerModelPickerContent } from "../../modelPickerVisibility";
import {
  isProviderInstancePickerReady,
  type ProviderInstanceEntry,
  resolveProviderInstanceInitials,
  shouldShowInstanceBadge,
} from "../../providerInstances";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { PageEmptyState } from "../PageEmptyState";
import type { LimitLevel } from "../sidebar/SidebarLimits.logic";
import { Badge } from "../ui/badge";
import { Button, InlineButton } from "../ui/button";
import {
  Combobox,
  ComboboxItem,
  ComboboxListVirtualized,
  ComboboxSearchInput,
} from "../ui/combobox";
import { Kbd } from "../ui/kbd";
import { getVirtualizedScrollFadeClassName } from "../ui/scroll-area";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { StepSlider } from "../ui/step-slider";
import { Switch } from "../ui/switch";
import { TooltipProvider } from "../ui/tooltip";
import type { RuntimeModeOption } from "./ComposerFooterControls";
import { columnControls, OptionMenuRow, PermissionsMenu, splitSpeed } from "./ComposerModelEffort";
import {
  type AccountQuota,
  accountQuota,
  buildPickerModels,
  chooseAccount,
  FAVORITES_SECTION,
  type PickerAccount,
  type PickerGroup,
  pickerGroupKey,
  pickerModelKey,
  type PickerModel,
  type PickerSection,
  pickerSections,
  representativeEntry,
  RESULTS_SECTION,
  searchPickerModels,
} from "./ModelFirstPicker.logic";
import {
  type ModelPickerContentProps,
  resolveModelPickerSelectedModel,
  shouldIncludeModelPickerOption,
  shouldOfferModelPickerSetup,
  WindowKeyDownListener,
} from "./ModelPickerContent";
import { ModelPickerSidebar } from "./ModelPickerSidebar";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { getProviderStatusMessage } from "./ProviderStatusBanner";
import { getDisplayModelName } from "./providerIconUtils";
import {
  type TraitsSelectionInput,
  ULTRATHINK_IN_BODY_NOTE,
  useTraitsSelection,
} from "./TraitsPicker";
import { useProviderWorkspaceSnapshotsScanning } from "./useProviderWorkspaceSnapshotRefresh";

const JUMP_COUNT = 9;
const MORE_KEY_PREFIX = "more\n";
/** The list's value while no model is chosen. No row has it. */
const NO_MODEL = "none\n";
const LOCAL_ENVIRONMENT = EnvironmentId.make("local");
/** Search results mix providers, so no rail icon is the current one. */
const NO_PROVIDER = ProviderInstanceId.make("none");
const NO_BADGES: ReadonlyMap<ProviderInstanceId, string> = new Map();

const LEVEL_TEXT: Record<LimitLevel, string> = {
  ok: "text-muted-foreground",
  low: "text-warning-foreground",
  critical: "text-error-foreground",
};

type SelectedModel = NonNullable<ModelPickerContentProps["selectedModels"]>[number];

/**
 * Picks the model first and the account second. Every provider's models sit in one list, and the
 * panel beside it holds the account, reasoning and speed for the chosen model.
 */
export function ModelFirstPicker(
  props: ModelPickerContentProps & {
    traits: TraitsSelectionInput | null;
    runtimeMode: RuntimeMode;
    runtimeModeOptions: ReadonlyArray<RuntimeModeOption>;
    onRuntimeModeChange: (mode: RuntimeMode) => void;
    showSettingsRef: RefObject<(() => void) | null>;
  },
) {
  const {
    activeInstanceId,
    instanceEntries,
    lockedProvider,
    lockedContinuationGroupKey,
    modelOptionsByInstance,
    onRequestClose,
    onOpenProviderSetup,
    onToggleModel,
    searchInputRef,
    selectedModels,
  } = props;
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const view = useOwnerWindow();
  const now = Date.parse(useNowMinute());
  const { favorites } = useEnvironmentModelPreferences(props.environmentId);
  const toggleInstanceFavorite = useToggleEnvironmentModelFavorite(props.environmentId);
  const serverKeybindings = useAtomValue(primaryServerKeybindingsAtom);
  const keybindings = props.keybindings ?? serverKeybindings;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes this picker's mount to global keydown handlers
  useLayoutEffect(() => registerModelPickerContent(view.document), [view]);

  const resolveOption = (instanceId: ProviderInstanceId, model: string) =>
    resolveModelPickerSelectedModel({
      driverKind: instanceEntries.find((entry) => entry.instanceId === instanceId)?.driverKind,
      model,
      options: modelOptionsByInstance.get(instanceId) ?? [],
    });
  const activeEntry = instanceEntries.find((entry) => entry.instanceId === activeInstanceId);
  const activeOption = resolveOption(activeInstanceId, props.model);
  const activeSlug =
    activeOption?.slug ?? (props.model === ANTIGRAVITY_DEFAULT_MODEL ? "" : props.model);

  const { groups, models } = buildPickerModels({
    entries: instanceEntries,
    optionsByInstance: modelOptionsByInstance,
    favorites,
    providerLabel: (driver) => providerClients.get(driver)?.label,
    includes: (entry, option) =>
      shouldIncludeModelPickerOption({
        entry,
        option,
        activeInstanceId,
        activeModel: activeSlug,
      }),
  });
  // An older server keeps a running thread on its provider, or on one of its logins.
  const isLockedOut = (entry: ProviderInstanceEntry) =>
    lockedProvider !== null &&
    (entry.driverKind !== lockedProvider ||
      (Boolean(lockedContinuationGroupKey) &&
        entry.continuationGroupKey !== lockedContinuationGroupKey));
  const openGroups = groups.filter((group) => !group.entries.every(isLockedOut));
  const openModels = models.filter((model) => openGroups.includes(model.group));
  const lockedReason = (provider: string) =>
    gt`${{ provider }} is unavailable in this thread. Start a new thread to switch providers.`;
  const blockedReason = ({ entry, option }: PickerAccount) =>
    isLockedOut(entry)
      ? lockedReason(entry.displayName)
      : (props.getModelDisabledReason?.(entry.instanceId, option.slug) ?? null);
  const quota = (entry: ProviderInstanceEntry, slug: string) =>
    accountQuota(props.environmentId ?? LOCAL_ENVIRONMENT, entry, slug, now);

  const activeKey = activeEntry && activeSlug ? pickerModelKey(activeEntry, activeSlug) : null;
  const activeModel = openModels.find((model) => model.key === activeKey) ?? null;
  const keyOfSelection = (selection: SelectedModel) => {
    const entry = instanceEntries.find(({ instanceId }) => instanceId === selection.instanceId);
    const slug = resolveOption(selection.instanceId, selection.model)?.slug ?? selection.model;
    return entry ? pickerModelKey(entry, slug) : null;
  };
  const selectedKeys = new Set(
    (selectedModels ? selectedModels.map(keyOfSelection) : [activeKey]).filter(
      (key) => key !== null,
    ),
  );

  const [query, setQuery] = useState("");
  const isSearching = query.trim().length > 0;
  const allSections = pickerSections(openGroups, openModels);
  const results = isSearching ? searchPickerModels(openModels, query) : null;
  const sections: ReadonlyArray<PickerSection> = results
    ? [
        {
          key: RESULTS_SECTION,
          group: null,
          models: results.models,
          more: [],
          allFavorites: false,
        },
      ]
    : allSections;
  const [openMore, setOpenMore] = useState<ReadonlySet<string>>(new Set());
  const toggleMore = (key: string) => {
    const next = new Set(openMore);
    if (!next.delete(key)) next.add(key);
    setOpenMore(next);
  };
  // A chosen model is always in sight, also when it is an older one.
  const shownModels = (section: PickerSection) => [
    ...section.models,
    ...(openMore.has(section.key)
      ? section.more
      : section.more.filter(({ key }) => selectedKeys.has(key))),
  ];
  const hasMore = ({ key, more }: PickerSection) =>
    openMore.has(key) || more.some((model) => !selectedKeys.has(model.key));
  const rowModels = sections.flatMap(shownModels);
  const modelByKey = new Map(rowModels.map((model) => [model.key, model] as const));
  const rowKeys = sections.flatMap((section) => [
    ...shownModels(section).map(({ key }) => key),
    ...(hasMore(section) ? [`${MORE_KEY_PREFIX}${section.key}`] : []),
  ]);
  /** The accounts a row can run on: all that offer the model, unless the search named some. */
  const accountsOf = (model: PickerModel) => {
    const named = results?.accounts.get(model.key);
    return named
      ? model.accounts.filter(({ entry }) => named.has(entry.instanceId))
      : model.accounts;
  };
  const modelBlockedReason = (model: PickerModel) => {
    const reasons = accountsOf(model).map(blockedReason);
    return reasons.includes(null) ? null : (reasons[0] ?? null);
  };
  const accountFor = (model: PickerModel) =>
    chooseAccount({ ...model, accounts: accountsOf(model) }, activeInstanceId, {
      isBlocked: (candidate) => blockedReason(candidate) !== null,
      quota,
    });
  const isNameShared = (model: PickerModel) =>
    rowModels.some(
      (other) =>
        other !== model && getDisplayModelName(other.option) === getDisplayModelName(model.option),
    );
  const jumpModels = rowModels.filter((model) => !modelBlockedReason(model)).slice(0, JUMP_COUNT);

  const shortcutContext = {
    terminalFocus: false,
    terminalOpen: props.terminalOpen,
    modelPickerOpen: true,
  } as const;
  const shortcutOptions = { platform: navigator.platform, context: shortcutContext };
  const jumpLabels = new Map(
    jumpModels.flatMap(({ key }, index) => {
      const command = modelPickerJumpCommandForIndex(index);
      const label = command && shortcutLabelForCommand(keybindings, command, shortcutOptions);
      return label ? [[key, label] as const] : [];
    }),
  );
  const [numbersShown, setNumbersShown] = useState(false);

  /**
   * The row the keys or the search moved to. The panel shows its accounts before it is chosen. The
   * pointer does not count: it crosses rows on its way to the panel, which would change under it.
   */
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  // Its row can leave with a provider's refresh, and must not be previewed again if it returns.
  if (previewKey !== null && !rowKeys.includes(previewKey)) setPreviewKey(null);
  const previewModel = previewKey === null ? undefined : modelByKey.get(previewKey);
  const previewAccount = previewModel ? accountFor(previewModel) : null;
  const isSeveral = selectedModels !== undefined && selectedModels.length > 1;
  const isPreview =
    !isSeveral &&
    previewModel !== undefined &&
    (previewModel.key !== activeKey ||
      (previewAccount !== null && previewAccount.entry.instanceId !== activeInstanceId));
  const panelModel = isPreview ? previewModel : activeModel;
  const panelGroup = isPreview
    ? previewModel.group
    : groups.find(({ key }) => activeEntry && key === pickerGroupKey(activeEntry));
  const panelIsActive = !isPreview || previewModel.key === activeKey;

  const listRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  /** The row Enter takes, which is none while focus is outside the search. */
  const highlighted = useRef<string | null>(null);
  /** The row it was on when focus left. */
  const leftAt = useRef<string | null>(null);
  const rowList = rowKeys.join("\0");
  const drawn = useRef<{ rows: string; query: string; openMore: ReadonlySet<string> } | null>(null);
  const moreOpened = () => drawn.current !== null && openMore.size > drawn.current.openMore.size;
  /**
   * The rows changed under the highlight, as when a provider refreshes. A search starts at its own
   * first row, and "Show more" gives its place to the first model it brings.
   */
  const rowsMoved = () =>
    drawn.current !== null &&
    drawn.current.rows !== rowList &&
    drawn.current.query === query &&
    !moreOpened();
  /** The row that stands for `key` now. A model that is gone leaves it to the chosen one. */
  const rowFor = (key: string) =>
    [key, isSearching ? null : activeKey].find(
      (candidate) => candidate !== null && rowKeys.includes(candidate),
    ) ?? null;
  // Base UI holds the highlight by its place in the list and takes no other place from outside. A
  // pointer over the row is the one way to set it, and changes nothing else.
  const highlightRow = (key: string, scroll: boolean) => {
    highlighted.current = key;
    // It numbers new rows in a commit of its own, right after this one.
    queueMicrotask(() => {
      // Drawn anew since, as when a search cleared. The effect below sees to that.
      if (drawn.current?.rows !== rowList || drawn.current.query !== query) return;
      const row =
        listRef.current?.querySelectorAll<HTMLElement>("[role=option]")[rowKeys.indexOf(key)];
      // Safari's engine reports a pointer that did not move as such, and Base UI skips it.
      row?.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, movementX: 1 }));
      if (scroll) row?.scrollIntoView({ block: "nearest" });
    });
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows rows that a provider's refresh moved in the DOM, before the next key can act on the row that took their place
  useLayoutEffect(() => {
    const moved = rowsMoved();
    const searchEnded = !isSearching && (drawn.current?.query.trim() ?? "") !== "";
    drawn.current = { rows: rowList, query, openMore };
    if (searchEnded && highlighted.current !== null) {
      // Back to the chosen model, or to no row when it is not listed.
      if (activeKey !== null && rowKeys.includes(activeKey)) highlightRow(activeKey, false);
      else highlighted.current = null;
      return;
    }
    if (!moved) return;
    const key = highlighted.current === null ? null : rowFor(highlighted.current);
    if (key !== null) highlightRow(key, key === previewKey);
  });
  /** A row to bring to the middle on the next commit: the chosen model on open and after a search. */
  const reveal = useRef<string | null>(activeKey);
  /** Holds the rail on the section it scrolls to, which may be too short to reach the top. */
  const scrollTarget = useRef<string | null>(null);
  const [scroll, setScroll] = useState<{
    readonly section: string | null;
    /** The section whose label has rows under it, which at the end is not the current one. */
    readonly stuck: string | null;
    readonly atEnd: boolean;
  }>({ section: null, stuck: null, atEnd: true });

  const sectionElements = () =>
    Array.from(listRef.current?.querySelectorAll<HTMLElement>("[data-picker-section]") ?? []);
  const readScroll = () => {
    const list = listRef.current;
    if (!list) return;
    const elements = sectionElements();
    const top = list.scrollTop;
    const atEnd = top + list.clientHeight >= list.scrollHeight - 1;
    const passed = elements.findLast((element) => element.offsetTop <= top + 1) ?? elements[0];
    const current = atEnd && top > 0 ? elements.at(-1) : passed;
    const next = {
      section: scrollTarget.current ?? current?.dataset.pickerSection ?? null,
      stuck: passed && top > passed.offsetTop + 1 ? (passed.dataset.pickerSection ?? null) : null,
      atEnd,
    };
    setScroll((previous) =>
      previous.section === next.section &&
      previous.stuck === next.stuck &&
      previous.atEnd === next.atEnd
        ? previous
        : next,
    );
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the scroll position off the DOM after each commit, since rows appear, move and leave without a scroll event
  useLayoutEffect(() => {
    const list = listRef.current;
    if (list && reveal.current !== null && !isSearching) {
      const row = Array.from(list.querySelectorAll<HTMLElement>("[data-picker-row]")).find(
        (element) => element.dataset.pickerRow === reveal.current,
      );
      if (row) {
        // From the top when the row shows there, clear of the fade at the bottom.
        const inView = row.offsetTop + row.offsetHeight * 2 <= list.clientHeight;
        list.scrollTop = inView ? 0 : row.offsetTop - (list.clientHeight - row.offsetHeight) / 2;
      }
      reveal.current = null;
    }
    readScroll();
  });

  const goToSection = (key: string) => {
    // Focusing the search on touch raises the on-screen keyboard on every tap.
    if (!view.matchMedia("(pointer: coarse)").matches) {
      searchInputRef.current?.focus({ preventScroll: true });
    }
    clearQuery();
    scrollTarget.current = key;
    setScroll((previous) => ({ ...previous, section: key }));
    // Leaving a search renders the sections first.
    view.requestAnimationFrame(() => {
      const element = sectionElements().find(({ dataset }) => dataset.pickerSection === key);
      listRef.current?.scrollTo({
        top: element?.offsetTop ?? 0,
        behavior: view.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      });
    });
  };
  const releaseScrollTarget = () => {
    scrollTarget.current = null;
  };

  // Base UI keeps the highlight by its place in the list. A cleared search has other rows there, so
  // each way out of one has to put the highlight back on the chosen model, or Enter would pick
  // whatever took that place.
  const [listVersion, setListVersion] = useState(0);
  const clearQuery = () => {
    const input = searchInputRef.current;
    if (!input?.value) return;
    setPreviewKey(null);
    if (input.ownerDocument.activeElement !== input) {
      // It would bring the old place back with focus. A new list starts at the chosen model.
      leftAt.current = null;
      setQuery("");
      setListVersion(listVersion + 1);
      return;
    }
    // An edit, as from a key, is what it answers by returning to the chosen model.
    input.setRangeText("", 0, input.value.length);
    input.dispatchEvent(
      new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward" }),
    );
  };
  const chooseOn = ({ entry, option }: PickerAccount, key: string) => {
    if (isSearching) reveal.current = key;
    // Before the search clears, so the row to highlight is the new one.
    props.onInstanceModelChange(entry.instanceId, option.slug);
    // A number or an account can pick another row than the highlighted one.
    if (highlighted.current === null) leftAt.current = key;
    else if (!isSearching) highlightRow(key, false);
    setPreviewKey(null);
    clearQuery();
  };
  const toggleOn = ({ entry, option }: PickerAccount) => {
    // The panel lists several models at once, and is back on this row when one is left. From the
    // panel itself there is no row, and it shows the model that is left.
    setPreviewKey(highlighted.current);
    onToggleModel?.(entry.instanceId, option.slug);
  };
  /** False when the model cannot run on any account now. */
  const pickModel = (model: PickerModel, additive = false): boolean => {
    const account = accountFor(model);
    if (!account) return false;
    if (additive && onToggleModel) {
      // Shift on a model that is in takes out the account it was added with.
      const added = selectedModels?.find((selection) => keyOfSelection(selection) === model.key);
      const own = model.accounts.find(({ entry }) => entry.instanceId === added?.instanceId);
      toggleOn(own ?? account);
      return true;
    }
    chooseOn(account, model.key);
    return true;
  };
  const activateRow = (key: string, additive: boolean) => {
    if (key.startsWith(MORE_KEY_PREFIX)) {
      toggleMore(key.slice(MORE_KEY_PREFIX.length));
      return;
    }
    const model = modelByKey.get(key);
    if (model) pickModel(model, additive);
  };
  const toggleFavorite = (model: PickerModel) => {
    const starred = favorites.filter((favorite) => {
      const entry = instanceEntries.find(({ instanceId }) => instanceId === favorite.provider);
      return entry !== undefined && pickerModelKey(entry, favorite.model) === model.key;
    });
    const targets =
      starred.length > 0
        ? starred.map(({ provider }) => provider)
        : model.accounts.slice(0, 1).map(({ entry }) => entry.instanceId);
    for (const instanceId of targets) void toggleInstanceFavorite(instanceId, model.option.slug);
  };

  /** Settings show the chosen model, so a model the user moved to is chosen on the way there. */
  const pickPreview = () => {
    if (isPreview) pickModel(previewModel);
  };
  const showSettings = () => {
    if (!isPreview) return;
    const input = searchInputRef.current;
    const hadFocus = input !== null && input.ownerDocument.activeElement === input;
    // The caller moves focus next, to settings that are not drawn during a preview. A cleared search
    // returns to the pick only later, and not at all once focus has left, so it goes first.
    input?.blur();
    flushSync(pickPreview);
    // For a model without settings.
    if (hadFocus) searchInputRef.current?.focus({ preventScroll: true });
  };
  useImperativeHandle(props.showSettingsRef, () => showSettings);
  const clearSearch = () => {
    reveal.current = activeKey;
    searchInputRef.current?.focus({ preventScroll: true });
    clearQuery();
  };

  const sectionLabel = (section: PickerSection) =>
    section.group?.label ?? (section.key === FAVORITES_SECTION ? gt`Favorites` : gt`Results`);
  const onWindowKeyDown = (event: globalThis.KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.repeat ||
      event.isComposing ||
      event.keyCode === 229 ||
      isCommandPaletteOpen(view)
    ) {
      return;
    }
    const command = resolveShortcutCommand(event, keybindings, shortcutOptions);
    const direction =
      command === "modelPicker.nextProvider"
        ? 1
        : command === "modelPicker.previousProvider"
          ? -1
          : 0;
    if (direction !== 0) {
      event.preventDefault();
      event.stopPropagation();
      const index = allSections.findIndex(({ key }) => key === scroll.section);
      const count = allSections.length;
      const next = allSections[index < 0 ? 0 : (index + direction + count) % count];
      if (!next) return;
      goToSection(next.key);
      announce(sectionLabel(next), "model-picker");
      return;
    }
    const jumpIndex = modelPickerJumpIndexFromCommand(command ?? "");
    if (jumpIndex === null) return;
    event.preventDefault();
    event.stopPropagation();
    const model = jumpModels[jumpIndex];
    if (!model || !pickModel(model)) return;
    announce(gt`Model: ${{ name: getDisplayModelName(model.option) }}`, "model-picker");
  };

  // The rail names providers, so each icon stands for a whole group and carries no account badge.
  const railEntries = [...openGroups, ...groups.filter((group) => !openGroups.includes(group))].map(
    (group) => ({
      ...representativeEntry(group),
      displayName: group.label,
      accentColor: undefined,
    }),
  );
  const railEntryOf = (key: string | null) => openGroups.find((group) => group.key === key) ?? null;
  const railGroup = railEntryOf(scroll.section);
  const railSelection = isSearching
    ? NO_PROVIDER
    : railGroup
      ? representativeEntry(railGroup).instanceId
      : FAVORITES_SECTION;
  const closedInstanceIds = new Set(
    groups
      .filter((group) => !openGroups.includes(group))
      .map((group) => representativeEntry(group).instanceId),
  );

  // A project can add models of its own to a provider, which are read once somebody looks for them.
  const visitedGroups = isSearching ? openGroups : railGroup ? [railGroup] : [];
  const scanning = useProviderWorkspaceSnapshotsScanning({
    environmentId: props.environmentId,
    gitCwd: props.workspaceCwd ?? null,
    instanceIds: [
      ...new Set([
        activeInstanceId,
        ...visitedGroups
          .flatMap(({ entries }) => entries)
          .filter((entry) => isProviderInstancePickerReady(entry) && !isLockedOut(entry))
          .map(({ instanceId }) => instanceId),
      ]),
    ],
  });
  const emptyLabel = scanning ? gt`Searching project models...` : gt`No models found`;
  const updateNotices = (group: PickerGroup | null) => [
    ...new Set(
      (group ? [group] : openGroups)
        .flatMap(({ entries }) => entries)
        .flatMap(
          (entry) =>
            formatProviderUpdateRequiredNotice(entry.snapshot, query.trim(), m, locale) ?? [],
        ),
    ),
  ];

  return (
    // One provider, so moving between provider icons does not repeat the hover delay.
    <TooltipProvider>
      <WindowKeyDownListener onKeyDown={onWindowKeyDown} />
      <ModifierListener
        onChange={(modifiers) =>
          setNumbersShown(modelPickerJumpModifiersHeld(modifiers, keybindings, shortcutOptions))
        }
      />
      {/* Its own width, less the popup's margins and border, and not the available one: Base UI measures
          before that is known, and would place the popup by another width than it gets. */}
      <div
        data-model-picker-content
        data-numbers={numbersShown || undefined}
        className="group/picker flex max-h-(--available-height) w-[min(41rem,calc(100vw-12px))] flex-col"
      >
        {/* One fixed height, so neither a search nor a model with more options resizes the popup. */}
        <div className="flex h-98 min-h-0 max-sm:h-auto max-sm:flex-col max-sm:overflow-y-auto max-sm:overscroll-contain">
          <div className="flex min-h-0 min-w-0 flex-1 max-sm:h-72 max-sm:min-h-44 max-sm:flex-initial">
            <ModelPickerSidebar
              selectedInstanceId={railSelection}
              onSelectInstance={(instanceId) => {
                const group = groups.find(
                  (candidate) => representativeEntry(candidate).instanceId === instanceId,
                );
                goToSection(group?.key ?? FAVORITES_SECTION);
              }}
              onFocusSearch={() => searchInputRef.current?.focus({ preventScroll: true })}
              instanceEntries={railEntries}
              badgeTextByInstanceId={NO_BADGES}
              showFavorites={allSections[0]?.key === FAVORITES_SECTION}
              // Every open provider has a section, if only to say what is wrong with it.
              selectableUnavailableInstanceIds={
                new Set(openGroups.map((group) => representativeEntry(group).instanceId))
              }
              disabledInstanceIds={closedInstanceIds}
              getDisabledInstanceTooltip={(entry) => lockedReason(entry.displayName)}
              {...(props.onAddProvider ? { onAddProvider: props.onAddProvider } : {})}
            />
            <Combobox<string, boolean>
              key={listVersion}
              inline
              items={rowKeys}
              filteredItems={rowKeys}
              // Without it, Enter in a picker that just opened would take the first row.
              inputValue={query}
              filter={null}
              autoHighlight
              open
              multiple={onToggleModel !== undefined}
              // Never empty: Base UI drops the highlight after a search only if a value has no row.
              value={
                onToggleModel
                  ? selectedKeys.size > 0
                    ? [...selectedKeys]
                    : [NO_MODEL]
                  : (activeKey ?? NO_MODEL)
              }
              onItemHighlighted={(value, details) => {
                const key = typeof value === "string" ? value : null;
                const before = highlighted.current;
                const lost =
                  details.reason === "none" &&
                  before !== null &&
                  rowsMoved() &&
                  rowFor(before) === null;
                // The layout effect above puts it back on its own row.
                if (
                  details.reason === "none" &&
                  before !== null &&
                  rowsMoved() &&
                  rowFor(before) !== null
                ) {
                  return;
                }
                highlighted.current = key;
                // No key means focus left the search, perhaps for the panel this preview is in.
                if (
                  key !== null &&
                  (details.reason === "keyboard" ||
                    (details.reason === "none" &&
                      (isSearching ||
                        // Neither its row nor the chosen model is left, so Enter takes this one.
                        lost ||
                        // Opened with the keys, which were on "Show more" itself.
                        (moreOpened() && previewKey?.startsWith(MORE_KEY_PREFIX)))))
                ) {
                  setPreviewKey(key);
                }
                if (details.reason === "keyboard") releaseScrollTarget();
              }}
              onValueChange={(value, details) => {
                const key = Array.isArray(value)
                  ? (value.find(
                      (candidate) => candidate !== NO_MODEL && !selectedKeys.has(candidate),
                    ) ?? [...selectedKeys].find((candidate) => !value.includes(candidate)))
                  : value;
                if (typeof key !== "string") return;
                activateRow(key, "shiftKey" in details.event && details.event.shiftKey === true);
              }}
            >
              {/* Opaque, since rows scroll under the section labels. */}
              <div className="flex min-h-0 min-w-0 flex-1 flex-col border-l border-border/70 bg-popover">
                <ComboboxSearchInput
                  ref={searchInputRef}
                  rule="full"
                  placeholder={gt`Search models...`}
                  value={query}
                  onChange={(event) => {
                    releaseScrollTarget();
                    if (listRef.current) listRef.current.scrollTop = 0;
                    setQuery(event.target.value);
                    if (!event.target.value.trim()) setPreviewKey(null);
                  }}
                  onBlur={() => {
                    leftAt.current = highlighted.current;
                  }}
                  onFocus={(event) => {
                    // Base UI would restore a place in the list, where another row may be by now.
                    skipBaseUi(event);
                    const key = highlighted.current ?? leftAt.current ?? activeKey;
                    // A search starts at its first row. Otherwise Enter waits for a row to be chosen.
                    const row =
                      (key === null ? null : rowFor(key)) ?? (isSearching ? rowKeys[0] : undefined);
                    if (row === undefined) return;
                    highlightRow(row, false);
                    setPreviewKey(row);
                  }}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing || event.keyCode === 229) {
                      skipBaseUi(event);
                      event.stopPropagation();
                      return;
                    }
                    const plain = !event.altKey && !event.ctrlKey && !event.metaKey;
                    if (event.key === "Tab" && plain && !event.shiftKey) {
                      showSettings();
                      // A notice under the list comes first in the page, but not in the footer's
                      // "Account and settings".
                      const control = Array.from(
                        panelRef.current?.querySelectorAll<HTMLElement>(
                          "a, button, input, [tabindex]",
                        ) ?? [],
                      ).find((element) => element.tabIndex >= 0 && !element.matches(":disabled"));
                      if (control) {
                        event.preventDefault();
                        event.stopPropagation();
                        control.focus();
                      }
                      return;
                    }
                    if (
                      event.key === "ArrowRight" &&
                      plain &&
                      !event.shiftKey &&
                      event.currentTarget.selectionStart === query.length
                    ) {
                      event.preventDefault();
                      event.stopPropagation();
                      props.onFocusEffort?.();
                      return;
                    }
                    if (
                      plain &&
                      ((event.key === "ArrowLeft" && !event.shiftKey && query.length === 0) ||
                        (event.key === "Tab" && event.shiftKey))
                    ) {
                      const button = event.currentTarget
                        .closest("[data-model-picker-content]")
                        ?.querySelector<HTMLButtonElement>(
                          '[data-model-picker-sidebar] button[aria-pressed="true"]',
                        );
                      if (button) {
                        event.preventDefault();
                        event.stopPropagation();
                        button.focus();
                        return;
                      }
                    }
                    if (event.key === "Escape") {
                      event.preventDefault();
                      event.stopPropagation();
                      onRequestClose?.();
                      return;
                    }
                    if (event.key === "Enter" && highlighted.current) {
                      skipBaseUi(event);
                      event.preventDefault();
                      event.stopPropagation();
                      activateRow(highlighted.current, event.shiftKey);
                      return;
                    }
                    event.stopPropagation();
                  }}
                  onMouseDown={(event) => event.stopPropagation()}
                  onTouchStart={(event) => event.stopPropagation()}
                />
                <div className="min-h-0 flex-1">
                  <ComboboxListVirtualized flush aria-label={gt`Models`}>
                    <div
                      ref={listRef}
                      // The search moves through the rows, so the scroller is no stop of its own.
                      tabIndex={-1}
                      onScroll={readScroll}
                      onWheel={releaseScrollTarget}
                      onTouchMove={releaseScrollTarget}
                      className={cn(
                        "relative h-full overflow-x-hidden overflow-y-auto overscroll-contain scroll-pt-9 scroll-pb-6",
                        getVirtualizedScrollFadeClassName({ top: false, bottom: !scroll.atEnd }),
                      )}
                    >
                      {sections.map((section) => (
                        <ModelSection
                          key={section.key}
                          section={section}
                          label={sectionLabel(section)}
                          current={scroll.section === section.key}
                          stuck={scroll.stuck === section.key}
                          notes={
                            <SectionNotes
                              section={section}
                              hasModels={openModels.some(({ group }) => group === section.group)}
                              emptyLabel={emptyLabel}
                              // While the project's own models load, they may still hold a match.
                              noMatch={
                                isSearching && !scanning ? (
                                  <NoMatch query={query.trim()} onClear={clearSearch} />
                                ) : null
                              }
                              updateNotices={
                                isSearching || section.group ? updateNotices(section.group) : []
                              }
                              onSetup={
                                onOpenProviderSetup &&
                                ((entry) => {
                                  onRequestClose?.();
                                  onOpenProviderSetup(entry.instanceId);
                                })
                              }
                            />
                          }
                        >
                          {shownModels(section).map((model) => (
                            <ModelRow
                              key={model.key}
                              model={model}
                              showLogo={section.group === null}
                              showProvider={isSearching && isNameShared(model)}
                              namedAccount={
                                results?.accounts.has(model.key)
                                  ? (accountFor(model)?.entry ?? null)
                                  : null
                              }
                              instanceEntries={instanceEntries}
                              selected={selectedKeys.has(model.key)}
                              starShown={isSearching && model.isFavorite}
                              jumpLabel={jumpLabels.get(model.key) ?? null}
                              disabledReason={modelBlockedReason(model)}
                              onToggleFavorite={() => toggleFavorite(model)}
                            />
                          ))}
                          {hasMore(section) ? (
                            <ComboboxItem
                              hideIndicator
                              selectedFill={false}
                              value={`${MORE_KEY_PREFIX}${section.key}`}
                              aria-expanded={openMore.has(section.key)}
                              className="group w-full"
                            >
                              <span className="ps-6 text-muted-foreground group-hover:text-foreground group-data-highlighted:text-foreground">
                                {openMore.has(section.key)
                                  ? gt({ context: "collapses the list of older models" })`Show less`
                                  : gt({ context: "expands the list of older models" })`Show more`}
                              </span>
                            </ComboboxItem>
                          ) : null}
                        </ModelSection>
                      ))}
                    </div>
                  </ComboboxListVirtualized>
                </div>
                {props.listFooter}
              </div>
            </Combobox>
          </div>
          <div
            ref={panelRef}
            data-model-picker-effort
            className="relative flex min-h-0 w-59 shrink-0 flex-col border-l border-border/70 bg-muted/40 max-sm:max-h-72 max-sm:min-h-36 max-sm:w-full max-sm:shrink max-sm:border-t max-sm:border-l-0"
          >
            {isSeveral ? (
              <SelectedModels
                selections={selectedModels.map((selection) => ({
                  ...selection,
                  entry: instanceEntries.find(
                    ({ instanceId }) => instanceId === selection.instanceId,
                  ),
                  option: resolveOption(selection.instanceId, selection.model),
                }))}
                instanceEntries={instanceEntries}
                onRemove={({ instanceId, model }) => {
                  setPreviewKey(null);
                  onToggleModel?.(instanceId, model);
                }}
              />
            ) : (
              <>
                <PanelTitle
                  entry={isPreview ? representativeEntry(previewModel.group) : activeEntry}
                  title={
                    isPreview
                      ? getDisplayModelName(previewModel.option)
                      : activeOption
                        ? getDisplayModelName(activeOption)
                        : activeSlug || gt`Choose model`
                  }
                />
                <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
                  <AccountPicker
                    entries={[
                      ...(panelGroup?.entries ?? []),
                      // A thread keeps running on an account that was turned off since.
                      ...(panelIsActive && activeEntry && !activeEntry.enabled
                        ? [activeEntry]
                        : []),
                    ]}
                    instanceEntries={instanceEntries}
                    activeInstanceId={panelIsActive ? activeInstanceId : null}
                    nextInstanceId={isPreview ? (previewAccount?.entry.instanceId ?? null) : null}
                    model={panelModel}
                    quota={(entry) => {
                      const slug = isPreview ? previewModel.option.slug : activeSlug;
                      return slug ? quota(entry, slug) : null;
                    }}
                    blockedReason={blockedReason}
                    needsSetup={(entry) =>
                      onOpenProviderSetup !== undefined &&
                      shouldOfferModelPickerSetup(
                        entry,
                        modelOptionsByInstance.get(entry.instanceId) ?? [],
                      )
                    }
                    onSetup={(entry) => {
                      onRequestClose?.();
                      onOpenProviderSetup?.(entry.instanceId);
                    }}
                    onPick={(account, additive) => {
                      if (additive && onToggleModel) toggleOn(account);
                      else chooseOn(account, pickerModelKey(account.entry, account.option.slug));
                    }}
                  />
                  {!panelIsActive ? (
                    <PanelSection className="pointer-coarse:hidden">
                      <p className="text-muted-foreground text-xs">
                        <T>
                          <Kbd>Tab</Kbd> picks it and opens its settings.
                        </T>
                      </p>
                    </PanelSection>
                  ) : props.traits ? (
                    <ModelSettings traits={props.traits} />
                  ) : null}
                </div>
                {panelModel ? (
                  <PanelStar
                    isFavorite={panelModel.isFavorite}
                    onToggle={() => toggleFavorite(panelModel)}
                  />
                ) : null}
              </>
            )}
          </div>
        </div>
        <PickerFooter
          permissions={
            <PermissionsMenu
              align="start"
              runtimeMode={props.runtimeMode}
              options={props.runtimeModeOptions}
              onChange={props.onRuntimeModeChange}
            />
          }
          jumpLabel={shortcutLabelForCommand(keybindings, "modelPicker.jump.1", shortcutOptions)}
          providerLabels={[
            shortcutLabelForCommand(keybindings, "modelPicker.previousProvider", shortcutOptions),
            shortcutLabelForCommand(keybindings, "modelPicker.nextProvider", shortcutOptions),
          ]}
        />
      </div>
    </TooltipProvider>
  );
}

/** Keeps an event to the picker's own handler. Base UI adds the method to those it handles too. */
function skipBaseUi(event: SyntheticEvent) {
  (event as SyntheticEvent & { preventBaseUIHandler?: () => void }).preventBaseUIHandler?.();
}

type Modifiers = Pick<globalThis.KeyboardEvent, "metaKey" | "ctrlKey" | "altKey" | "shiftKey">;
const NO_MODIFIERS: Modifiers = { metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };

/** Reports the modifiers held in the picker's own window, which can be a thread's pop-out. */
function ModifierListener({ onChange }: { onChange: (modifiers: Modifiers) => void }) {
  const view = useOwnerWindow();
  const latest = useRef(onChange);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the window's modifier keys for the picker's lifetime
  useLayoutEffect(() => {
    latest.current = onChange;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the window's modifier keys for the picker's lifetime
  useLayoutEffect(() => {
    const read = (event: globalThis.KeyboardEvent) => latest.current(event);
    // Another app takes the key-up with it, so the numbers would stay on.
    const reset = () => latest.current(NO_MODIFIERS);
    view.addEventListener("keydown", read, true);
    view.addEventListener("keyup", read, true);
    view.addEventListener("blur", reset);
    return () => {
      view.removeEventListener("keydown", read, true);
      view.removeEventListener("keyup", read, true);
      view.removeEventListener("blur", reset);
    };
  }, [view]);
  return null;
}

/** Swaps with its neighbour once the shortcut's modifier is held, but not during a quick press. */
const SHOWN_WITH_NUMBERS =
  "opacity-0 transition-opacity duration-100 motion-reduce:duration-0 group-data-numbers/picker:opacity-100 group-data-numbers/picker:delay-200";
const HIDDEN_WITH_NUMBERS =
  "transition-opacity duration-100 motion-reduce:duration-0 group-data-numbers/picker:opacity-0 group-data-numbers/picker:delay-200";

function ModelSection(props: {
  section: PickerSection;
  label: string;
  current: boolean;
  stuck: boolean;
  notes: ReactNode;
  children: ReactNode;
}) {
  const { section } = props;
  const labelId = useId();
  const results = section.key === RESULTS_SECTION;
  return (
    <div
      role="group"
      aria-labelledby={labelId}
      data-picker-section={section.key}
      className={cn("pb-2 not-first:border-t not-first:border-border/70", results && "pt-2")}
    >
      <div
        id={labelId}
        className={cn(
          results
            ? "sr-only"
            : "sticky top-0 z-40 flex h-9 items-center gap-2 bg-(--popover) px-4 font-medium text-xs transition-[color] duration-150 ease-out motion-reduce:transition-none",
          !results &&
            "after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-4 after:bg-linear-to-b after:from-popover after:to-transparent after:opacity-0",
          props.stuck && "after:opacity-100",
          props.current ? "text-foreground/88" : "text-foreground/62",
        )}
      >
        {section.group ? (
          <GroupLogo entry={representativeEntry(section.group)} label={props.label} />
        ) : results ? null : (
          <StarIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
        )}
        <span className="truncate">{props.label}</span>
      </div>
      <div className="flex flex-col gap-0.5 px-2">{props.children}</div>
      {props.notes}
    </div>
  );
}

function GroupLogo({ entry, label }: { entry: ProviderInstanceEntry; label: string }) {
  return (
    <ProviderInstanceIcon
      driverKind={entry.driverKind}
      displayName={label}
      acpRegistryAgentId={entry.acpRegistryAgentId}
      acpRegistryIconUrl={entry.acpRegistryIconUrl}
      className="size-4"
      iconClassName="size-4"
    />
  );
}

function ModelRow(props: {
  model: PickerModel;
  /** Rows under a provider's own label leave the logo to it. */
  showLogo: boolean;
  /** Two providers can offer a model of the same name. */
  showProvider: boolean;
  namedAccount: ProviderInstanceEntry | null;
  instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  selected: boolean;
  /** Elsewhere a star shows on hover: Favorites are all starred, and no other row is. */
  starShown: boolean;
  jumpLabel: string | null;
  disabledReason: string | null;
  onToggleFavorite: () => void;
}) {
  const gt = useGT();
  const { group, option, isFavorite, key } = props.model;
  const starLabel = isFavorite ? gt`Remove from favorites` : gt`Add to favorites`;
  const row = (
    <ComboboxItem
      hideIndicator
      selectedFill={false}
      value={key}
      data-picker-row={key}
      disabled={props.disabledReason !== null}
      className={cn(
        "group relative w-full",
        props.disabledReason !== null &&
          "data-disabled:pointer-events-auto data-disabled:cursor-not-allowed",
      )}
    >
      <span className="flex size-4 shrink-0 items-center">
        {props.showLogo ? (
          <GroupLogo entry={representativeEntry(group)} label={group.label} />
        ) : null}
      </span>
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <span
          className={cn("min-w-0 truncate", props.selected && "font-semibold")}
          // Names the row in full on hover only when it is cut off.
          onPointerEnter={(event) => {
            const name = event.currentTarget;
            name.title = name.scrollWidth > name.clientWidth ? getDisplayModelName(option) : "";
          }}
        >
          {getDisplayModelName(option)}
          {/* The logo is decorative, so name the provider for screen readers. */}
          {props.showProvider ? null : <span className="sr-only">, {group.label}</span>}
        </span>
        {props.selected ? (
          <CheckIcon aria-hidden="true" className="size-3.5 shrink-0 text-foreground" />
        ) : null}
        {props.namedAccount ? (
          <>
            <AccountBadge entry={props.namedAccount} entries={props.instanceEntries} />
            <span className="sr-only">{props.namedAccount.displayName}</span>
          </>
        ) : null}
        {props.showProvider ? (
          <span className="shrink-0 text-muted-foreground text-xs">{group.label}</span>
        ) : null}
        {option.subProvider ? (
          <span className="min-w-0 truncate text-muted-foreground/70 text-xs">
            {option.subProvider}
          </span>
        ) : null}
        {option.badge === "new" ? (
          <Badge variant="info" size="sm" aria-label={gt`New model`}>
            {gt({ context: "badge on a newly added model" })`New`}
          </Badge>
        ) : null}
        {option.isUnavailable ? (
          <Badge variant="outline" size="sm">
            <T context="badge on a model that cannot be selected">Unavailable</T>
          </Badge>
        ) : null}
      </span>
      <span className={cn("flex shrink-0", props.jumpLabel && HIDDEN_WITH_NUMBERS)}>
        <SharedTooltipTrigger
          render={
            <Button
              size="icon-xs"
              variant="ghost-muted"
              tabIndex={-1}
              aria-label={starLabel}
              disabled={props.disabledReason !== null}
              onClick={(event) => {
                event.stopPropagation();
                props.onToggleFavorite();
              }}
            >
              <StarIcon
                className={cn(
                  "size-3.5 sm:size-3",
                  isFavorite && "fill-current text-warning",
                  !props.starShown &&
                    "opacity-0 group-hover:opacity-100 group-data-highlighted:opacity-100 pointer-coarse:opacity-100",
                )}
              />
            </Button>
          }
          label={starLabel}
        />
      </span>
      {props.jumpLabel ? (
        <span
          aria-hidden="true"
          className={cn("pointer-events-none absolute end-2", SHOWN_WITH_NUMBERS)}
        >
          <Kbd>{props.jumpLabel}</Kbd>
        </span>
      ) : null}
    </ComboboxItem>
  );
  if (props.disabledReason === null) return row;
  return <SharedTooltipTrigger render={row} label={props.disabledReason} side="left" />;
}

/** What a section says when it has nothing to list, and what an update would add to it. */
function SectionNotes(props: {
  section: PickerSection;
  hasModels: boolean;
  emptyLabel: string;
  noMatch: ReactNode;
  updateNotices: ReadonlyArray<string>;
  onSetup: ((entry: ProviderInstanceEntry) => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const { group, models } = props.section;
  const note = "px-4 ps-10 py-1 text-muted-foreground text-xs leading-snug";
  const notReady =
    group && !props.hasModels
      ? group.entries.filter((entry) => !isProviderInstancePickerReady(entry))
      : [];
  // fx runs its models on several backends, and says how to sign in to one that is out.
  const backendNotices = new Set(
    group?.entries.flatMap(({ snapshot }) =>
      (snapshot.subProviders ?? []).flatMap(({ name, unavailableReason }) =>
        unavailableReason ? `${name}: ${unavailableReason}` : [],
      ),
    ),
  );
  return (
    <>
      {props.section.allFavorites ? (
        <p className={note}>
          <T>All in Favorites</T>
        </p>
      ) : group ? (
        notReady.map((entry) => (
          <div key={entry.instanceId} className={note}>
            <p>{getProviderStatusMessage(entry.snapshot, m)}</p>
            {props.onSetup && shouldOfferModelPickerSetup(entry, []) ? (
              <InlineButton className="mt-1" onClick={() => props.onSetup?.(entry)}>
                {gt`Set up ${{ provider: entry.displayName }}`}
              </InlineButton>
            ) : null}
          </div>
        ))
      ) : null}
      {models.length === 0 &&
      props.section.more.length === 0 &&
      !props.section.allFavorites &&
      notReady.length === 0
        ? (props.noMatch ?? (
            <p className={group ? note : "px-4 py-8 text-center text-muted-foreground text-sm"}>
              {props.emptyLabel}
            </p>
          ))
        : null}
      {[...backendNotices, ...props.updateNotices].map((notice) => (
        <p key={notice} className={note}>
          {notice}
        </p>
      ))}
    </>
  );
}

function NoMatch({ query, onClear }: { query: string; onClear: () => void }) {
  return (
    <PageEmptyState
      className="gap-5 px-6 py-14 max-sm:py-6"
      icon={<SearchXIcon />}
      title={
        <span className="line-clamp-2 wrap-anywhere">
          <T>
            Nothing matches “<Var>{query}</Var>”
          </T>
        </span>
      }
      description={<T>Search by model, provider or account.</T>}
    >
      <Button size="sm" variant="outline" onClick={onClear}>
        <T>Clear search</T>
      </Button>
    </PageEmptyState>
  );
}

function PanelTitle({ entry, title }: { entry: ProviderInstanceEntry | undefined; title: string }) {
  return (
    // As tall as the search field, so one rule runs across the popup.
    <div className="peer/title flex h-11.25 shrink-0 items-center gap-2 border-b border-border/70 ps-3.5 pe-10">
      {entry ? (
        <span className={PANEL_MARK}>
          <GroupLogo entry={entry} label={entry.displayName} />
        </span>
      ) : null}
      <h2
        dir="auto"
        className="min-w-0 truncate font-semibold text-sm"
        onPointerEnter={(event) => {
          const heading = event.currentTarget;
          heading.title = heading.scrollWidth > heading.clientWidth ? title : "";
        }}
      >
        {title}
      </h2>
    </div>
  );
}

/**
 * The rows' stars are for the pointer. This one takes focus, last in the panel so that Tab from the
 * search still lands on the account.
 */
function PanelStar({ isFavorite, onToggle }: { isFavorite: boolean; onToggle: () => void }) {
  const gt = useGT();
  const label = isFavorite ? gt`Remove from favorites` : gt`Add to favorites`;
  return (
    <span className="absolute end-2.5 top-2.5 opacity-0 focus-within:opacity-100 hover:opacity-100 peer-hover/title:opacity-100 pointer-coarse:opacity-100">
      <SharedTooltipTrigger
        render={
          <Button size="icon-xs" variant="ghost-muted" aria-label={label} onClick={onToggle}>
            <StarIcon
              className={cn("size-3.5 sm:size-3", isFavorite && "fill-current text-warning")}
            />
          </Button>
        }
        label={label}
      />
    </span>
  );
}

function AccountBadge({
  entry,
  entries,
  column = false,
}: {
  entry: ProviderInstanceEntry;
  entries: ReadonlyArray<ProviderInstanceEntry>;
  /** As wide as every other badge, whatever its letters. */
  column?: boolean;
}) {
  if (!shouldShowInstanceBadge(entry, entries)) return null;
  const accent = normalizeProviderAccentColor(entry.accentColor);
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex h-4 shrink-0 items-center justify-center rounded-sm bg-foreground/12 font-bold text-3xs leading-none",
        column ? "w-6.5" : "min-w-5.5 px-1",
      )}
      style={
        accent
          ? { backgroundColor: accent, color: providerAccentForegroundColor(accent) }
          : undefined
      }
    >
      {resolveProviderInstanceInitials(entry, entries)}
    </span>
  );
}

function QuotaFigure({ quota }: { quota: AccountQuota | null }) {
  const gt = useGT();
  const m = useMessages();
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  if (!quota) return null;
  const percent = usageLimitDisplayPercent(quota.remaining, showUsed);
  const text = showUsed ? gt`${{ percent }}% used` : gt`${{ percent }}% left`;
  const shape = "ms-auto shrink-0 text-xs tabular-nums";
  if (quota.staleMs === null) {
    return <span className={cn(shape, LEVEL_TEXT[quota.level])}>{text}</span>;
  }
  return (
    <SharedTooltipTrigger
      render={<span className={cn(shape, "text-muted-foreground/60")} />}
      label={gt`Last read ${{ duration: formatDuration(quota.staleMs, m) }} ago`}
    >
      {text}
    </SharedTooltipTrigger>
  );
}

const PANEL_ROW = "flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm";

/** One kind of setting, between the same rules that part the providers in the list. */
function PanelSection({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        "shrink-0 px-3.5 pt-2.5 pb-3 not-first:border-t not-first:border-border/70",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** Holds a logo, an icon or an account's badge, so the names beside them line up. */
const PANEL_MARK = "flex w-6.5 shrink-0 justify-center";

function PanelIcon({ icon: Icon, on = false }: { icon: LucideIcon; on?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        PANEL_MARK,
        "transition-colors duration-120 motion-reduce:transition-none",
        on ? "text-primary" : "text-muted-foreground",
      )}
    >
      {/* Filled, as the message box draws Fast. */}
      <Icon className={cn("size-3.5", on && Icon === ZapIcon && "fill-current")} />
    </span>
  );
}

function PanelLabel(props: { id?: string; icon: LucideIcon; value?: string; children: ReactNode }) {
  return (
    <div className="flex min-h-5 items-center gap-2">
      <PanelIcon icon={props.icon} />
      <span id={props.id} className="shrink-0 font-medium text-foreground/88 text-xs">
        {props.children}
      </span>
      {props.value ? (
        <span className="min-w-0 grow truncate text-end font-medium text-sm">{props.value}</span>
      ) : null}
    </div>
  );
}

/** The message box's own icons for what it shows, and one for whatever else an agent offers. */
function settingIcon(descriptor: ProviderOptionDescriptor): LucideIcon {
  if (descriptor.id === "serviceTier" || descriptor.id === "fastMode") return ZapIcon;
  if (descriptor.id === "ultracode") return WorkflowIcon;
  return isReasoningControl(descriptor) ? BrainIcon : SlidersHorizontalIcon;
}

function AccountPicker(props: {
  entries: ReadonlyArray<ProviderInstanceEntry>;
  instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  /** Null while the panel previews a model that is not the chosen one. */
  activeInstanceId: ProviderInstanceId | null;
  /** The account the previewed row would run on. */
  nextInstanceId: ProviderInstanceId | null;
  model: PickerModel | null;
  quota: (entry: ProviderInstanceEntry) => AccountQuota | null;
  blockedReason: (account: PickerAccount) => string | null;
  needsSetup: (entry: ProviderInstanceEntry) => boolean;
  onSetup: (entry: ProviderInstanceEntry) => void;
  onPick: (account: PickerAccount, additive: boolean) => void;
}) {
  const gt = useGT();
  const labelId = useId();
  const { entries, activeInstanceId } = props;
  if (entries.length === 0) return null;
  const rowText = (entry: ProviderInstanceEntry) => (
    <>
      <span className={PANEL_MARK}>
        <AccountBadge column entry={entry} entries={props.instanceEntries} />
      </span>
      <span dir="auto" className="min-w-0 truncate">
        {entry.displayName}
      </span>
    </>
  );
  const setup = (entry: ProviderInstanceEntry) => (
    <div key={entry.instanceId} className={PANEL_ROW}>
      {rowText(entry)}
      <span className="ms-auto flex shrink-0">
        <InlineButton
          aria-label={gt`Set up ${{ provider: entry.displayName }}`}
          onClick={() => props.onSetup(entry)}
        >
          <T context="opens an account's setup">Set up</T>
        </InlineButton>
      </span>
    </div>
  );
  const [only] = entries;
  const isActive = (entry: ProviderInstanceEntry) => entry.instanceId === activeInstanceId;
  const moveFocus = (event: KeyboardEvent<HTMLElement>) => {
    const step =
      event.key === "ArrowDown" || event.key === "ArrowRight"
        ? 1
        : event.key === "ArrowUp" || event.key === "ArrowLeft"
          ? -1
          : 0;
    if (step === 0 || event.altKey || event.ctrlKey || event.metaKey) return;
    const radios = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled)'),
    );
    const index = radios.indexOf(event.target as HTMLButtonElement);
    const next = radios[(index + step + radios.length) % radios.length];
    if (index < 0 || !next) return;
    event.preventDefault();
    next.focus();
    next.click();
  };
  return (
    <PanelSection>
      <PanelLabel id={labelId} icon={UserRoundIcon}>
        <T context="which login of a provider to use">Account</T>
      </PanelLabel>
      {entries.length === 1 && only ? (
        props.needsSetup(only) ? (
          <div className="-mx-2 mt-1">{setup(only)}</div>
        ) : (
          <div className={cn(PANEL_ROW, "-mx-2 mt-1 w-auto")}>
            {rowText(only)}
            <QuotaFigure quota={props.quota(only)} />
          </div>
        )
      ) : (
        <div
          role="radiogroup"
          aria-labelledby={labelId}
          className="-mx-2 mt-1 flex flex-col gap-0.5"
          onKeyDown={moveFocus}
        >
          {entries.map((entry, index) => {
            const account = props.model?.accounts.find((candidate) => candidate.entry === entry);
            if (!account && !isActive(entry) && props.needsSetup(entry)) return setup(entry);
            const reason = account
              ? props.blockedReason(account)
              : isProviderInstancePickerReady(entry)
                ? gt`${{ account: entry.displayName }} does not offer this model.`
                : gt`${{ account: entry.displayName }} is not ready.`;
            const checked = isActive(entry);
            const row = (
              <button
                key={entry.instanceId}
                type="button"
                role="radio"
                aria-checked={checked}
                disabled={reason !== null && !checked}
                tabIndex={checked || (index === 0 && !entries.some(isActive)) ? 0 : -1}
                className={cn(
                  PANEL_ROW,
                  "cursor-pointer outline-none ring-inset hover:bg-foreground/8 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-64 disabled:hover:bg-transparent",
                  checked && "bg-foreground/8 ring-1 ring-border/70 forced-colors:outline-2",
                  !checked && entry.instanceId === props.nextInstanceId && "bg-foreground/5",
                )}
                onClick={(event) => {
                  if (account && (!checked || event.shiftKey)) {
                    props.onPick(account, event.shiftKey);
                  }
                }}
              >
                {rowText(entry)}
                {account || checked ? (
                  <QuotaFigure quota={props.quota(entry)} />
                ) : (
                  <span aria-hidden="true" className="ms-auto shrink-0 text-xs">
                    {isProviderInstancePickerReady(entry)
                      ? gt({ context: "an account without this model" })`Not offered`
                      : gt({ context: "an account that cannot be used now" })`Not ready`}
                  </span>
                )}
              </button>
            );
            return reason === null ? (
              row
            ) : (
              <SharedTooltipTrigger
                key={entry.instanceId}
                render={<span className="block">{row}</span>}
                label={reason}
                side="left"
              />
            );
          })}
        </div>
      )}
    </PanelSection>
  );
}

/** Reasoning as steps, then one row for each other option of the model. */
function ModelSettings(props: { traits: TraitsSelectionInput }) {
  const gt = useGT();
  const m = useMessages();
  const traits = useTraitsSelection(props.traits);
  const { speedSelect, fastToggle, ultracodeToggle } = splitSpeed(
    traits.selectDescriptors,
    traits.booleanDescriptors,
  );
  const { effort, others } = columnControls(traits.selectDescriptors, traits.booleanDescriptors);

  if (traits.modelIsUnavailable) {
    return traits.descriptors.map((descriptor) => {
      const value = traits.currentLabel(descriptor);
      return value ? (
        <PanelSection key={descriptor.id}>
          <PanelLabel icon={settingIcon(descriptor)} value={value}>
            {descriptor.label}
          </PanelLabel>
        </PanelSection>
      ) : null;
    });
  }

  const locked =
    effort?.descriptor.id === traits.primarySelectDescriptor?.id && traits.ultrathinkInBodyText;
  // An option with one choice leaves nothing to pick.
  const menus = [
    ...(speedSelect ? [speedSelect] : []),
    ...others.flatMap((control) => (control.kind === "select" ? control.descriptor : [])),
  ].filter((descriptor) => selectableProviderOptionChoices(descriptor).length > 1);
  const speedChoices = speedSelect ? selectableProviderOptionChoices(speedSelect) : [];
  const [slow, fast] = speedChoices;
  const speedIsSwitch = speedChoices.length === 2;
  const switches = [
    ...(effort?.kind === "boolean" ? [effort.descriptor] : []),
    ...(fastToggle ? [fastToggle] : []),
    ...(ultracodeToggle ? [ultracodeToggle] : []),
    ...others.flatMap((control) => (control.kind === "boolean" ? control.descriptor : [])),
  ];
  const choices =
    effort?.kind === "select" ? selectableProviderOptionChoices(effort.descriptor) : [];
  const level = effort?.kind === "select" ? traits.selectValue(effort.descriptor) : "";
  // Typed in the prompt, Ultrathink is a step above the levels, and any of them replaces it.
  const typed =
    effort?.kind === "select" && !choices.some(({ id }) => id === level)
      ? effort.descriptor.options.find(
          ({ id }) => id === level && effort.descriptor.promptInjectedValues?.includes(id),
        )
      : undefined;
  const levels = typed && choices.length > 0 ? [...choices, typed] : choices;
  const levelIndex = levels.findIndex(({ id }) => id === level);
  const levelLabel =
    levels[levelIndex]?.label ?? (effort ? traits.currentLabel(effort.descriptor) : null) ?? "";
  if (levels.length === 0 && menus.length === 0 && switches.length === 0) {
    return (
      <PanelSection>
        <p className="text-muted-foreground text-xs">
          <T>This model has no other settings.</T>
        </p>
      </PanelSection>
    );
  }
  return (
    <>
      {effort?.kind === "select" && levels.length > 0 ? (
        <PanelSection>
          <PanelLabel icon={BrainIcon} value={levelLabel}>
            {effort.descriptor.label}
          </PanelLabel>
          {levels.length > 1 ? (
            <StepSlider
              data-effort-row
              className="mt-2"
              aria-label={effort.descriptor.label}
              steps={levels.length}
              value={levelIndex}
              valueText={levelLabel}
              disabled={locked}
              onValueChange={(index) => {
                const choice = levels[index];
                if (choice) traits.changeSelect(effort.descriptor, choice.id);
              }}
            />
          ) : null}
          {locked ? (
            <p className="mt-1.5 text-muted-foreground text-xs">{m(ULTRATHINK_IN_BODY_NOTE)}</p>
          ) : null}
        </PanelSection>
      ) : null}
      {menus.length > 0 || switches.length > 0 ? (
        <PanelSection className="py-1.5">
          <div className="-mx-2 flex flex-col">
            {speedSelect && speedIsSwitch && slow && fast ? (
              <SettingSwitch
                icon={ZapIcon}
                label={fast.label}
                checked={traits.selectValue(speedSelect) === fast.id}
                onChange={(on) => traits.changeSelect(speedSelect, on ? fast.id : slow.id)}
              />
            ) : null}
            {switches.map((descriptor) => (
              <SettingSwitch
                key={descriptor.id}
                icon={settingIcon(descriptor)}
                label={
                  descriptor === fastToggle
                    ? gt({ context: "response speed" })`Fast`
                    : descriptor.label
                }
                checked={descriptor.currentValue === true}
                onChange={(on) => traits.changeBoolean(descriptor.id, on)}
              />
            ))}
            {menus
              .filter((descriptor) => descriptor !== speedSelect || !speedIsSwitch)
              .map((descriptor) => (
                <OptionMenuRow
                  key={descriptor.id}
                  descriptor={descriptor}
                  traits={traits}
                  tabStop
                  icon={<PanelIcon icon={settingIcon(descriptor)} />}
                />
              ))}
          </div>
        </PanelSection>
      ) : null}
    </>
  );
}

function SettingSwitch(props: {
  icon: LucideIcon;
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className={cn(PANEL_ROW, "cursor-pointer hover:bg-foreground/8")}>
      <PanelIcon icon={props.icon} on={props.checked} />
      <span
        className="min-w-0 flex-1 truncate"
        onPointerEnter={(event) => {
          const name = event.currentTarget;
          name.title = name.scrollWidth > name.clientWidth ? props.label : "";
        }}
      >
        {props.label}
      </span>
      <Switch
        size="sm"
        data-effort-row
        aria-label={props.label}
        checked={props.checked}
        onCheckedChange={props.onChange}
      />
    </label>
  );
}

/** Several models run one message side by side, so there is no single account or level to set. */
function SelectedModels(props: {
  selections: ReadonlyArray<
    SelectedModel & {
      entry: ProviderInstanceEntry | undefined;
      option: PickerModel["option"] | undefined;
    }
  >;
  instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  onRemove: (selection: SelectedModel) => void;
}) {
  const gt = useGT();
  const count = props.selections.length;
  return (
    <>
      <PanelTitle entry={undefined} title={gt`${{ count }} models selected`} />
      <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overscroll-contain px-1.5 py-2">
        {props.selections.map((selection) => {
          const { entry, option } = selection;
          const name = option ? getDisplayModelName(option) : selection.model;
          return (
            <div key={`${selection.instanceId}\n${selection.model}`} className={PANEL_ROW}>
              {entry ? <GroupLogo entry={entry} label={entry.displayName} /> : null}
              <span className="min-w-0 flex-1 truncate">{name}</span>
              {entry ? <AccountBadge entry={entry} entries={props.instanceEntries} /> : null}
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Remove ${{ name }}`}
                onClick={() =>
                  props.onRemove({
                    instanceId: selection.instanceId,
                    model: option?.slug ?? selection.model,
                  })
                }
              >
                <XIcon />
              </Button>
            </div>
          );
        })}
      </div>
    </>
  );
}

/** "⇧⌘Up" and "⇧⌘Down" read "⇧⌘↑↓". */
function pairLabel(labels: readonly [string | null, string | null]): string | null {
  const [first, second] = labels.map((label) => label?.replace(/Up$/, "↑").replace(/Down$/, "↓"));
  if (!first || !second) return null;
  return first.slice(0, -1) === second.slice(0, -1)
    ? `${first}${second.slice(-1)}`
    : `${first} / ${second}`;
}

function PickerFooter(props: {
  permissions: ReactNode;
  jumpLabel: string | null;
  providerLabels: readonly [string | null, string | null];
}) {
  const gt = useGT();
  // Only a plain "⌘1" can be read as a key to hold and a number.
  const held = props.jumpLabel?.endsWith("1") ? props.jumpLabel.slice(0, -1) : null;
  const providers = pairLabel(props.providerLabels);
  const hints = "flex items-center justify-end gap-3.5 [grid-area:1/1]";
  return (
    <div className="flex min-h-9 shrink-0 items-center justify-between gap-3 border-t border-border/70 bg-muted/40 px-3.5 py-1 text-muted-foreground text-xs">
      {props.permissions}
      <div className="grid whitespace-nowrap max-sm:hidden pointer-coarse:hidden">
        <div className={cn(hints, held && HIDDEN_WITH_NUMBERS)}>
          <Hint keys="↑↓">{gt({ context: "keyboard hint" })`Move`}</Hint>
          <Hint keys="↵">{gt({ context: "keyboard hint" })`Pick`}</Hint>
          <Hint keys="Tab">{gt({ context: "keyboard hint" })`Account and settings`}</Hint>
          {held ? (
            <Hint keys={held.replace(/\+$/, "")}>
              {gt({ context: "keyboard hint: hold this key to see numbers" })`Hold for numbers`}
            </Hint>
          ) : null}
        </div>
        {held ? (
          <div aria-hidden="true" className={cn(hints, "pointer-events-none", SHOWN_WITH_NUMBERS)}>
            <Hint keys={`${held}1–${JUMP_COUNT}`}>{gt({ context: "keyboard hint" })`Pick`}</Hint>
            {providers ? (
              <Hint keys={providers}>{gt({ context: "keyboard hint" })`Next provider`}</Hint>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function Hint({ keys, children }: { keys: string; children: ReactNode }) {
  return (
    <span>
      <kbd className="me-1 font-sans text-foreground">{keys}</kbd>
      {children}
    </span>
  );
}
