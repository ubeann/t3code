import type { ProviderOptionDescriptor, ProviderOptionSelection } from "@t3tools/contracts/model";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { ServerProvider, ServerProviderModel } from "@t3tools/contracts/server";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { createModelCapabilities } from "@t3tools/shared/model";
import { LockIcon, LockOpenIcon } from "lucide-react";
import { type ComponentProps, type ReactNode, useState } from "react";

import { ModelFirstPicker } from "../src/components/chat/ModelFirstPicker";
import { resolveModelPickerSelectedModel } from "../src/components/chat/ModelPickerContent";
import { ProviderModelPicker } from "../src/components/chat/ProviderModelPicker";
import { SharedTooltipProvider } from "../src/components/ui/shared-tooltip";
import { deriveProviderInstanceEntries } from "../src/providerInstances";

/** Model numbers are for the desktop app, since a browser keeps ⌘1 for its tabs. */
const keybindings = DEFAULT_RESOLVED_KEYBINDINGS.map(({ whenAst, ...rule }) =>
  rule.command.startsWith("modelPicker.jump.") || !whenAst ? rule : { ...rule, whenAst },
);

/** Ahead of any test run, so a reading from this time never counts as old. */
export const NOW = Date.parse("2126-01-01T12:00:00.000Z");
export const WORK = ProviderInstanceId.make("claude_work");
export const PERSONAL = ProviderInstanceId.make("claude_personal");
export const STUDIO = ProviderInstanceId.make("codex_studio");
export const LAB = ProviderInstanceId.make("antigravity_lab");

const LEVELS = [
  ["low", "Low"],
  ["medium", "Medium"],
  ["high", "High"],
  ["xhigh", "Extra high"],
  ["max", "Max"],
] as const;

const effort = (value: string, levels: number = LEVELS.length): ProviderOptionDescriptor => ({
  id: "effort",
  label: "Reasoning",
  type: "select",
  currentValue: value,
  options: [
    ...LEVELS.slice(0, levels).map(([id, label]) => ({
      id,
      label,
      ...(id === value ? { isDefault: true } : {}),
    })),
    { id: "ultrathink", label: "Ultrathink" },
  ],
  promptInjectedValues: ["ultrathink"],
});
const toggle = (id: string, label: string): ProviderOptionDescriptor => ({
  id,
  label,
  type: "boolean",
  currentValue: false,
});
const serviceTier: ProviderOptionDescriptor = {
  id: "serviceTier",
  label: "Service tier",
  type: "select",
  currentValue: "default",
  options: [
    { id: "default", label: "Standard", isDefault: true },
    { id: "fast", label: "Fast" },
  ],
};

export function model(
  slug: string,
  name: string,
  optionDescriptors: ReadonlyArray<ProviderOptionDescriptor> = [],
  extra: Partial<ServerProviderModel> = {},
): ServerProviderModel {
  return {
    slug,
    name,
    isCustom: false,
    capabilities: createModelCapabilities({ optionDescriptors }),
    ...extra,
  };
}

const ultracode = toggle("ultracode", "Ultracode");
const fastMode = toggle("fastMode", "Fast Mode");
export const claudeModels = [
  model("claude-opus-5-6", "Claude Opus 5.6", [effort("medium"), ultracode]),
  model("claude-sonnet-5-6", "Claude Sonnet 5.6", [effort("medium"), ultracode]),
  model("claude-opus-5-5", "Claude Opus 5.5", [effort("medium"), fastMode, ultracode]),
  model("claude-fable-5-2", "Claude Fable 5.2", [effort("medium"), fastMode, ultracode]),
  model("claude-haiku-5-5", "Claude Haiku 5.5", [effort("medium"), ultracode]),
  model("claude-opus-4-6", "Claude Opus 4.6", [effort("medium", 4)], { isLegacy: true }),
  model("claude-sonnet-4-6", "Claude Sonnet 4.6", [effort("medium", 4)], { isLegacy: true }),
];
const codexModels = [
  model("gpt-6.3-astra", "GPT-6.3 Astra", [effort("medium"), serviceTier]),
  model("gpt-6.2-sol", "GPT-6.2 Sol", [effort("medium"), serviceTier]),
  model("gpt-6.1-terra", "GPT-6.1 Terra", [effort("medium"), serviceTier]),
  model("gpt-6-luna", "GPT-6 Luna", [effort("medium", 3), serviceTier]),
];
const antigravityModels = [
  model("gemini-4-neon", "Gemini Neon", [effort("medium", 4)], { badge: "new" }),
  model("gemini-4-carbon", "Gemini Carbon", [effort("medium", 4)]),
  model("gemini-helium", "Gemini Helium", [effort("medium", 3)]),
  model("claude-opus-5-5", "Claude Opus 5.5"),
];

export const limit = (
  id: string,
  kind: ServerProviderUsageWindow["kind"],
  usedPercent: number,
): ServerProviderUsageWindow => ({ id, kind, label: id, usedPercent });

export function account(
  instanceId: ProviderInstanceId,
  driver: string,
  displayName: string,
  accentColor: string,
  models: ReadonlyArray<ServerProviderModel>,
  windows: ReadonlyArray<ServerProviderUsageWindow>,
  extra: Partial<ServerProvider> = {},
): ServerProvider {
  const checkedAt = new Date(NOW - 60_000).toISOString();
  return {
    instanceId,
    driver: ProviderDriverKind.make(driver),
    displayName,
    accentColor,
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", email: `${displayName.toLowerCase()}@example.com` },
    checkedAt,
    models: [...models],
    slashCommands: [],
    skills: [],
    usageLimits: { checkedAt, windows: [...windows] },
    ...extra,
  };
}

export const work = account(WORK, "claudeAgent", "Work", "#8a5f42", claudeModels, [
  limit("five_hour", "session", 60),
  limit("seven_day", "weekly", 30),
  limit("seven_day_fable", "weekly", 98),
]);
export const personal = account(PERSONAL, "claudeAgent", "Personal", "#f2b23e", claudeModels, [
  limit("five_hour", "session", 18),
  limit("seven_day", "weekly", 6),
  limit("seven_day_fable", "weekly", 40),
]);
export const studio = account(STUDIO, "codex", "Studio", "#e5383b", codexModels, [
  limit("primary", "session", 6),
]);
export const lab = account(LAB, "antigravity", "Lab", "#6b8e23", antigravityModels, [
  limit("gemini-5h", "session", 20),
  limit("3p-5h", "session", 85),
]);
export const accounts = [work, personal, studio, lab];

export const runtimeModeOptions: ComponentProps<typeof ModelFirstPicker>["runtimeModeOptions"] = [
  {
    mode: "approval-required",
    label: "Supervised",
    description: "Asks before it edits files or runs commands.",
    icon: LockIcon,
  },
  {
    mode: "full-access",
    label: "Full access",
    description: "Edits files and runs commands on its own.",
    icon: LockOpenIcon,
  },
];

type Selection = { readonly instanceId: ProviderInstanceId; readonly model: string };

/** The picker in the message box's button, with the state its owner would keep. */
export function PickerHarness({
  providers = accounts,
  initial = { instanceId: PERSONAL, model: "claude-opus-5-6" },
  options: initialOptions = [],
  selected: initialSelected,
  onPick,
  ultrathink = "none",
  listFooter,
  ...picker
}: {
  providers?: ReadonlyArray<ServerProvider>;
  initial?: Selection;
  options?: ReadonlyArray<ProviderOptionSelection>;
  selected?: ReadonlyArray<Selection>;
  onPick?: (selection: Selection) => void;
  ultrathink?: "none" | "prefix" | "body";
  listFooter?: ReactNode;
} & Partial<ComponentProps<typeof ProviderModelPicker>>) {
  const [selection, setSelection] = useState(initial);
  const [options, setOptions] = useState(initialOptions);
  const [selected, setSelected] = useState(initialSelected);
  const [runtimeMode, setRuntimeMode] = useState<RuntimeMode>("full-access");
  const provider = providers.find(({ instanceId }) => instanceId === selection.instanceId)!;
  return (
    <SharedTooltipProvider>
      <output aria-label="Selection">
        {[
          selection.instanceId,
          selection.model,
          ...options.map(({ id, value }) => `${id}=${value}`),
        ].join(" ")}
      </output>
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={selection.instanceId}
        model={selection.model}
        lockedProvider={null}
        instanceEntries={deriveProviderInstanceEntries(providers)}
        keybindings={keybindings}
        modelOptionsByInstance={
          new Map(providers.map(({ instanceId, models }) => [instanceId, models]))
        }
        triggerAriaLabel="Choose model"
        isComposerOwned
        onOpenProviderSetup={() => {}}
        onAddProvider={() => {}}
        {...(selected ? { selectedModels: selected } : {})}
        onToggleModel={(instanceId, slug) => {
          const current = selected ?? [selection];
          const isSame = (item: Selection) => {
            if (item.instanceId !== instanceId) return false;
            const owner = providers.find((candidate) => candidate.instanceId === instanceId);
            const resolved = resolveModelPickerSelectedModel({
              driverKind: owner?.driver,
              model: item.model,
              options: owner?.models ?? [],
            });
            return (resolved?.slug ?? item.model) === slug;
          };
          const next = current.some(isSame)
            ? current.filter((item) => !isSame(item))
            : [...current, { instanceId, model: slug }];
          // As the message box does: the last one left is simply the chosen model.
          setSelected(next.length > 1 ? next : undefined);
          if (next.length <= 1) setSelection(next[0] ?? selection);
        }}
        onInstanceModelChange={(instanceId, slug) => {
          setSelected(undefined);
          setSelection({ instanceId, model: slug });
          onPick?.({ instanceId, model: slug });
        }}
        renderContent={(content, showSettingsRef) => (
          <ModelFirstPicker
            {...content}
            {...(listFooter ? { listFooter } : {})}
            showSettingsRef={showSettingsRef}
            traits={{
              provider: provider.driver,
              instanceId: selection.instanceId,
              models: provider.models,
              model: selection.model,
              modelOptions: options,
              promptUltrathink: ultrathink,
              onModelOptionsChange: (next) => setOptions(next ?? []),
            }}
            runtimeMode={runtimeMode}
            runtimeModeOptions={runtimeModeOptions}
            onRuntimeModeChange={setRuntimeMode}
          />
        )}
        {...picker}
      />
    </SharedTooltipProvider>
  );
}
