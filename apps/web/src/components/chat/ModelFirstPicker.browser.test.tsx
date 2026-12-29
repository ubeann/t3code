import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import {
  account,
  accounts,
  claudeModels,
  LAB,
  lab,
  model,
  PERSONAL,
  personal,
  PickerHarness,
  STUDIO,
  studio,
  WORK,
  work,
} from "../../../test/modelFirstPickerFixture";
import { render } from "../../../test/render";
import { __setClientSettingsForTests, getClientSettings } from "../../hooks/useSettings";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { serverEnvironment } from "../../state/server";
import { markOpenToEffort } from "./composerEventScope";

type HarnessProps = Parameters<typeof PickerHarness>[0];

const search = page.getByPlaceholder("Search models...");
const selection = page.getByRole("status", { name: "Selection" });
const option = (name: string | RegExp) => page.getByRole("option", { name });
const highlighted = () => document.querySelector("[role=option][data-highlighted]")?.textContent;
const scroller = () => document.querySelector("[data-picker-section]")!.parentElement!;

async function openPicker(
  props: HarnessProps = {},
  favorites: ReadonlyArray<{ provider: string; model: string }> = [],
  registry: AtomRegistry.AtomRegistry = appAtomRegistry,
) {
  const saved = getClientSettings();
  __setClientSettingsForTests({ ...saved, favorites: favorites as typeof saved.favorites });
  const harness = (current: HarnessProps) => (
    // Room above, as over the message box.
    <RegistryContext value={registry}>
      <div style={{ paddingTop: 480 }}>
        <PickerHarness {...current} />
      </div>
    </RegistryContext>
  );
  const screen = await render(harness(props));
  await page.getByRole("button", { name: /^Choose model/ }).click();
  await expect.element(search).toHaveFocus();
  return {
    update: (next: HarnessProps) => screen.rerender(harness({ ...props, ...next })),
    async [Symbol.asyncDispose]() {
      await screen[Symbol.asyncDispose]();
      __setClientSettingsForTests(saved);
    },
  };
}

it("changes the account without touching the model or its settings", async () => {
  await using _picker = await openPicker({
    options: [
      { id: "effort", value: "high" },
      { id: "ultracode", value: true },
    ],
  });
  const settings = "claude-opus-5-6 effort=high ultracode=true";
  await expect.element(option(/Opus 5\.6/)).toHaveLength(1);
  const workAccount = page.getByRole("radio", { name: /Work/ });
  await expect.element(workAccount).toHaveTextContent("WOWork40% left");
  await workAccount.click();
  await expect.element(selection).toHaveTextContent(`${WORK} ${settings}`);
  await expect.element(workAccount).toBeChecked();

  // Arrow keys do the same from the keyboard.
  await userEvent.keyboard("{ArrowDown}");
  await expect.element(page.getByRole("radio", { name: /Personal/ })).toHaveFocus();
  await expect.element(selection).toHaveTextContent(`${PERSONAL} ${settings}`);
});

it("shows what is left for the chosen model, which can have a limit of its own", async () => {
  await using _picker = await openPicker();
  await option(/Fable/).click();
  await expect
    .element(page.getByRole("radio", { name: /Work/ }))
    .toHaveTextContent("WOWork2% left");
  await expect
    .element(page.getByRole("radio", { name: /Personal/ }))
    .toHaveTextContent("PEPersonal60% left");
});

it.each([390, 1280])("takes no more room than it shows in a window %i wide", async (width) => {
  const { innerWidth, innerHeight } = window;
  await page.viewport(width, 900);
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight),
  };
  await using _picker = await openPicker({ popupAlign: "end" });
  const box = (slot: string) =>
    document.querySelector<HTMLElement>(`[data-slot=${slot}]`)!.offsetWidth;
  // Unlike the drawn width, this one leaves out the scale it opens with.
  expect(box("popover-positioner")).toBe(box("popover-popup"));
});

it("opens on the chosen model, so Enter changes nothing", async () => {
  const onPick = vi.fn();
  const initial = { instanceId: LAB, model: "gemini-helium" };
  await using _picker = await openPicker({ initial, onPick });
  const row = option(/Helium/)
    .element()
    .getBoundingClientRect();
  const list = scroller().getBoundingClientRect();
  expect(row.top).toBeGreaterThan(list.top);
  expect(row.bottom).toBeLessThan(list.bottom);
  await userEvent.keyboard("{Enter}");
  await expect.element(selection).toHaveTextContent(`${LAB} gemini-helium`);
  expect(onPick.mock.calls.flat().filter((pick) => pick.model !== initial.model)).toEqual([]);

  // Moving starts from there as well.
  await userEvent.keyboard("{ArrowUp}");
  expect(highlighted()).toContain("Gemini Carbon");
});

it("searches every provider, then returns to the list at the pick", async () => {
  await using _picker = await openPicker();
  await userEvent.type(search, "luna");
  await expect.element(page.getByRole("option")).toHaveLength(1);
  await userEvent.keyboard("{Enter}");
  await expect.element(selection).toHaveTextContent(`${STUDIO} gpt-6-luna`);
  await expect.element(search).toHaveValue("");
  await expect.element(search).toHaveFocus();
  expect(scroller().scrollTop).toBeGreaterThan(0);
  await expect.element(option(/GPT-6 Luna/)).toHaveAttribute("aria-selected", "true");

  await userEvent.type(search, "opus 5.5");
  // Two providers offer a model of that name.
  await expect.element(option(/Opus 5\.5 ?Antigravity/)).toBeVisible();
  await userEvent.fill(search, "nothing like it");
  await expect.element(page.getByText(/Nothing matches “nothing like it”/)).toBeVisible();
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect.element(search).toHaveValue("");
  await expect.element(search).toHaveFocus();
  await expect.element(option(/Luna/)).toBeInViewport();

  // An account's name picks the account along with the model.
  await userEvent.fill(search, "haiku work");
  await expect.element(option(/Haiku/)).toHaveTextContent("Claude Haiku 5.5, ClaudeWOWork⌘1");
  await userEvent.keyboard("{Enter}");
  await expect.element(selection).toHaveTextContent(`${WORK} claude-haiku-5-5`);
});

it("Tab goes to the settings of the model the keys moved to", async () => {
  await using _picker = await openPicker();
  await userEvent.keyboard("{ArrowDown}{Tab}");
  await expect.element(selection).toHaveTextContent(`${PERSONAL} claude-sonnet-5-6`);
  await expect.element(page.getByRole("radio", { name: /Personal/ })).toHaveFocus();
  await userEvent.tab();
  const reasoning = page.getByRole("slider", { name: "Reasoning" });
  await expect.element(reasoning).toHaveFocus();
  await expect.element(reasoning).toHaveAttribute("aria-valuetext", "Medium");
  await userEvent.keyboard("{ArrowRight}{ArrowRight}");
  await expect.element(reasoning).toHaveAttribute("aria-valuetext", "Extra high");
  await expect
    .element(selection)
    .toHaveTextContent(`${PERSONAL} claude-sonnet-5-6 effort=xhigh ultracode=false`);
});

it("the panel follows the keys and the search before anything is chosen", async () => {
  await using _picker = await openPicker();
  const title = page.getByRole("heading", { level: 2 });
  const chosen = `${PERSONAL} claude-opus-5-6`;
  await userEvent.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}");
  await expect.element(title).toHaveTextContent("Claude Fable 5.2");
  await expect
    .element(page.getByRole("radio", { name: /Personal/ }))
    .toHaveTextContent("PEPersonal60% left");
  await expect.element(page.getByRole("radio", { checked: true })).not.toBeInTheDocument();
  await expect.element(page.getByRole("slider")).not.toBeInTheDocument();
  await expect.element(selection).toHaveTextContent(chosen);

  // The pointer crosses rows on its way to the panel, which stays as it is.
  await option(/Sonnet 5\.6/).hover();
  await expect.element(title).toHaveTextContent("Claude Fable 5.2");
  await page.getByRole("radio", { name: /Work/ }).click();
  await expect.element(selection).toHaveTextContent(`${WORK} claude-fable-5-2`);
  await expect.element(page.getByRole("slider")).toBeInTheDocument();

  await userEvent.type(search, "luna");
  await expect.element(title).toHaveTextContent("GPT-6 Luna");
  await userEvent.fill(search, "haiku");
  await expect.element(title).toHaveTextContent("Claude Haiku 5.5");
  await userEvent.clear(search);
  await expect.element(title).toHaveTextContent("Claude Fable 5.2");
});

it("a search for the chosen model on another account changes the account", async () => {
  await using _picker = await openPicker();
  await userEvent.type(search, "opus 5.6 work");
  await expect.element(option(/Opus 5\.6/)).toHaveTextContent("Claude Opus 5.6, ClaudeWOWork⌘1");
  await expect.element(page.getByRole("radio", { name: /Personal/ })).toBeChecked();
  await userEvent.keyboard("{Tab}");
  await expect.element(selection).toHaveTextContent(`${WORK} claude-opus-5-6`);
  await expect.element(page.getByRole("radio", { name: /Work/ })).toBeChecked();
});

it("the pointer alone chooses nothing on the way to the settings", async () => {
  await using _picker = await openPicker();
  await option(/Haiku/).hover();
  await userEvent.keyboard("{Tab}");
  await expect.element(selection).toHaveTextContent(`${PERSONAL} claude-opus-5-6`);
});

it("the rail scrolls to a provider and follows the list", async () => {
  await using _picker = await openPicker();
  const icon = (name: string) => page.getByRole("button", { name, exact: true });
  await expect.element(icon("Claude")).toHaveAttribute("aria-pressed", "true");
  await icon("Antigravity").click();
  await expect.element(icon("Antigravity")).toHaveAttribute("aria-pressed", "true");
  await vi.waitFor(() =>
    expect(option(/Neon/).element().getBoundingClientRect().bottom).toBeLessThan(
      scroller().getBoundingClientRect().bottom,
    ),
  );
  await userEvent.wheel(scroller(), { delta: { y: -2000 } });
  await expect.element(icon("Claude")).toHaveAttribute("aria-pressed", "true");

  await userEvent.keyboard("{Meta>}{Shift>}{ArrowDown}{/Shift}{/Meta}");
  await expect.element(icon("Codex")).toHaveAttribute("aria-pressed", "true");
});

it("shows numbers while the shortcut's key is held, and picks by number", async () => {
  await using _picker = await openPicker();
  const second = () =>
    getComputedStyle(
      option(/Sonnet 5\.6/)
        .element()
        .querySelector("kbd")!.parentElement!,
    ).opacity;
  expect(second()).toBe("0");
  await userEvent.keyboard("{Meta>}");
  await vi.waitFor(() => expect(second()).toBe("1"));
  await userEvent.keyboard("{/Meta}");
  await vi.waitFor(() => expect(second()).toBe("0"));

  await userEvent.keyboard("{Meta>}2{/Meta}");
  await expect.element(selection).toHaveTextContent(`${PERSONAL} claude-sonnet-5-6`);
});

it("lists favorites once, on top, also those starred on another account", async () => {
  await using _picker = await openPicker({}, [
    { provider: WORK, model: "claude-haiku-5-5" },
    { provider: STUDIO, model: "gpt-6-luna" },
  ]);
  const favorites = page.getByRole("group", { name: "Favorites" });
  await expect.element(favorites.getByRole("option")).toHaveLength(2);
  await expect.element(option(/Haiku/)).toHaveLength(1);
});

it("opens older models in place", async () => {
  await using _picker = await openPicker();
  await expect.element(option(/Opus 4\.6/)).not.toBeInTheDocument();
  await option("Show more").click();
  await expect.element(option(/Opus 4\.6/)).toBeInTheDocument();
  await option("Show less").click();
  await expect.element(option(/Opus 4\.6/)).not.toBeInTheDocument();
});

it("offers setup for an account that is signed out", async () => {
  const onOpenProviderSetup = vi.fn();
  const signedOut = {
    ...personal,
    status: "error" as const,
    auth: { status: "unauthenticated" as const },
    setup: { canAuthenticate: true, canInstall: false },
  };
  await using _picker = await openPicker({
    providers: [work, signedOut, studio],
    initial: { instanceId: WORK, model: "claude-opus-5-6" },
    onOpenProviderSetup,
  });
  await expect.element(page.getByRole("radio")).toHaveLength(1);
  await page.getByRole("button", { name: "Set up Personal" }).click();
  expect(onOpenProviderSetup).toHaveBeenCalledWith(PERSONAL);
  await expect.element(search).not.toBeInTheDocument();
});

it("explains why another account cannot run the model", async () => {
  await using _picker = await openPicker({
    providers: [{ ...work, models: claudeModels.slice(1) }, personal],
  });
  const row = page.getByRole("radio", { name: /Work/ });
  await expect.element(row).toBeDisabled();
  await row.element().parentElement!.focus();
  await userEvent.hover(row.element().parentElement!);
  await expect.element(page.getByText("Work does not offer this model.")).toBeVisible();
});

it("keeps a locked thread on its provider", async () => {
  await using _picker = await openPicker({
    lockedProvider: ProviderDriverKind.make("claudeAgent"),
  });
  await expect.element(option(/Sonnet 5\.6/)).toBeInTheDocument();
  await expect.element(option(/GPT/)).not.toBeInTheDocument();
  await expect
    .element(page.getByRole("button", { name: /Codex is unavailable in this thread/ }))
    .toBeDisabled();
});

it("Shift adds a model or an account to the message", async () => {
  await using _picker = await openPicker();
  await userEvent.keyboard("{Shift>}");
  await page.getByRole("radio", { name: /Work/ }).click();
  await userEvent.keyboard("{/Shift}");
  await expect.element(page.getByText("2 models selected")).toBeVisible();
  await expect.element(page.getByRole("slider")).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Remove Claude Opus 5.6" }).first().click();
  await expect.element(page.getByRole("slider")).toBeInTheDocument();
});

it("locks the levels while the prompt sets them", async () => {
  await using _picker = await openPicker({ ultrathink: "body" });
  await expect.element(page.getByRole("slider")).toBeDisabled();
  await expect.element(page.getByText(/Your prompt contains "ultrathink"/)).toBeVisible();
});

it("says so when a model has nothing to set, or a provider nothing to list", async () => {
  const empty = account(LAB, "antigravity", "Lab", "#6b8e23", [], [], {
    status: "error",
    message: "Antigravity did not answer.",
    setup: undefined,
  });
  await using _picker = await openPicker({
    providers: [work, { ...studio, models: [model("plain", "Plain")] }, empty],
    initial: { instanceId: STUDIO, model: "plain" },
  });
  await expect.element(page.getByText("This model has no other settings.")).toBeInTheDocument();
  await expect.element(page.getByText("Antigravity did not answer.")).toBeInTheDocument();
});

it("sets every option of a model from its own row", async () => {
  await using _picker = await openPicker({
    initial: { instanceId: STUDIO, model: "gpt-6.3-astra" },
    options: [{ id: "effort", value: "low" }],
  });
  await page.getByText("Fast", { exact: true }).click();
  await expect.element(page.getByRole("switch", { name: "Fast" })).toBeChecked();
  await expect
    .element(selection)
    .toHaveTextContent(`${STUDIO} gpt-6.3-astra effort=low serviceTier=fast`);
});

it("lines up the account names, whatever the letters on their badges", async () => {
  await using _picker = await openPicker();
  const left = (name: string) =>
    page.getByRole("radio").getByText(name, { exact: true }).element().getBoundingClientRect().left;
  expect(left("Work")).toBe(left("Personal"));
});

it("lines up the name of an account without a badge", async () => {
  const { accentColor: _accentColor, ...plain } = studio;
  await using _picker = await openPicker({
    providers: [work, plain],
    initial: { instanceId: STUDIO, model: "gpt-6.3-astra" },
  });
  const panel = page.getByText("Account", { exact: true }).element().closest("div")!.parentElement!;
  const left = (name: string) =>
    [...panel.querySelectorAll("span")]
      .find((span) => span.childElementCount === 0 && span.textContent === name)!
      .getBoundingClientRect().left;
  expect(panel.textContent).toBe("AccountStudio94% left");
  expect(left("Studio")).toBe(left("Account"));
});

it("picks the searched model on the account clicked beside it", async () => {
  await using _picker = await openPicker();
  await userEvent.type(search, "haiku");
  await page.getByRole("radio", { name: /Work/ }).click();
  await expect.element(selection).toHaveTextContent(`${WORK} claude-haiku-5-5`);
  await expect.element(search).toHaveValue("");
  // Back in the search, Enter still means the model just picked.
  await search.click();
  await vi.waitFor(() => expect(highlighted()).toContain("Haiku"));
  await userEvent.keyboard("{Enter}");
  await expect.element(selection).toHaveTextContent(`${WORK} claude-haiku-5-5`);
});

it("runs a search for an account on no other, also when that one is blocked", async () => {
  const onPick = vi.fn();
  await using _picker = await openPicker({
    onPick,
    getModelDisabledReason: (instanceId) => (instanceId === WORK ? "Work is busy." : null),
  });
  await userEvent.type(search, "haiku work");
  await expect.element(option(/Haiku/)).toHaveAttribute("aria-disabled", "true");
  await userEvent.keyboard("{Enter}");
  await userEvent.keyboard("{Tab}");
  expect(onPick).not.toHaveBeenCalled();
});

it("Tab after adding a model keeps every model", async () => {
  await using _picker = await openPicker();
  await userEvent.keyboard("{ArrowDown}{Shift>}{Enter}{/Shift}");
  await expect.element(page.getByText("2 models selected")).toBeVisible();
  await userEvent.keyboard("{ArrowDown}{Tab}");
  await expect.element(page.getByText("2 models selected")).toBeVisible();
});

it("stays on the pick after a search, however it was made", async () => {
  await using _picker = await openPicker({}, [{ provider: WORK, model: "claude-opus-5-6" }]);
  const luna = `${STUDIO} gpt-6-luna`;
  await userEvent.type(search, "luna");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(highlighted()).toContain("GPT-6 Luna"));
  await userEvent.keyboard("{Enter}");
  await expect.element(selection).toHaveTextContent(luna);

  await userEvent.type(search, "helium");
  await userEvent.keyboard("{Meta>}1{/Meta}");
  await vi.waitFor(() => expect(highlighted()).toContain("Gemini Helium"));

  await userEvent.type(search, "luna");
  await option(/Luna/).click();
  await vi.waitFor(() => expect(highlighted()).toContain("GPT-6 Luna"));

  await userEvent.type(search, "zzzz");
  await page.getByRole("button", { name: "Clear search" }).click();
  await vi.waitFor(() => expect(highlighted()).toContain("GPT-6 Luna"));

  // The rail leaves a search as well.
  await userEvent.type(search, "opus");
  await page.getByRole("button", { name: "Claude", exact: true }).click();
  await expect.element(search).toHaveValue("");
  await expect
    .element(page.getByRole("button", { name: "Claude", exact: true }))
    .toHaveAttribute("aria-pressed", "true");
  await expect.element(search).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(selection).toHaveTextContent(luna);
});

it("keeps an older model in sight once it is chosen", async () => {
  await using _picker = await openPicker();
  await userEvent.type(search, "opus 4.6");
  await userEvent.keyboard("{Enter}");
  await expect.element(option(/Opus 4\.6/)).toBeInViewport();
  await expect.element(option(/Sonnet 4\.6/)).not.toBeInTheDocument();
  await option("Show more").click();
  await expect.element(option(/Sonnet 4\.6/)).toBeInTheDocument();
});

it("the right arrow and the effort shortcut settle a preview before they focus its settings", async () => {
  await using _picker = await openPicker();
  const reasoning = page.getByRole("slider", { name: "Reasoning" });
  await userEvent.keyboard("{ArrowDown}{ArrowRight}");
  await expect.element(selection).toHaveTextContent(`${PERSONAL} claude-sonnet-5-6`);
  await expect.element(reasoning).toHaveFocus();

  await search.click();
  await userEvent.keyboard("{ArrowDown}");
  await expect.element(reasoning).not.toBeInTheDocument();
  const trigger = document.querySelector<HTMLElement>("[data-chat-provider-model-picker]")!;
  markOpenToEffort(trigger);
  trigger.click();
  await expect.element(selection).toHaveTextContent(`${PERSONAL} claude-opus-5-5`);
  await expect.element(reasoning).toHaveFocus();
});

it("shows a typed Ultrathink above the levels, and any level replaces it", async () => {
  await using _picker = await openPicker({ ultrathink: "prefix" });
  const reasoning = page.getByRole("slider", { name: "Reasoning" });
  await expect.element(reasoning).toHaveAttribute("aria-valuetext", "Ultrathink");
  await expect.element(reasoning).toHaveValue("5");
  await reasoning.element().focus();
  await userEvent.keyboard("{Home}");
  await expect
    .element(selection)
    .toHaveTextContent(`${PERSONAL} claude-opus-5-6 effort=low ultracode=false`);
});

it("reaches the shown model's star from the keyboard, after its settings", async () => {
  await using _picker = await openPicker({}, [{ provider: WORK, model: "claude-opus-5-6" }]);
  await userEvent.keyboard("{Tab}{Tab}{Tab}{Tab}");
  const star = document.activeElement as HTMLElement;
  expect(star.getAttribute("aria-label")).toBe("Remove from favorites");
  expect(getComputedStyle(star.parentElement!).opacity).toBe("1");
  await search.click();
  await userEvent.keyboard("{ArrowDown}");
  await expect.element(star).toHaveAttribute("aria-label", "Add to favorites");
});

describe("when a provider's models change while the picker is open", () => {
  const added = model("claude-next", "Claude Next");
  const withFirst = (extra = [added]) =>
    accounts.map((provider) =>
      provider === work || provider === personal
        ? { ...provider, models: [...extra, ...claudeModels] }
        : provider,
    );
  const title = page.getByRole("heading", { level: 2 });

  it("Enter still picks the model that is highlighted and previewed", async () => {
    await using picker = await openPicker();
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    await picker.update({ providers: withFirst() });
    await expect.element(option(/Claude Next/)).toBeInTheDocument();
    await vi.waitFor(() => expect(highlighted()).toContain("Opus 5.5"));
    await expect.element(title).toHaveTextContent("Claude Opus 5.5");
    // The keys go on from there too.
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(title).toHaveTextContent("Claude Fable 5.2");
    await userEvent.keyboard("{ArrowUp}{Enter}");
    await expect.element(selection).toHaveTextContent(`${PERSONAL} claude-opus-5-5`);
  });

  it("stays on the chosen model, also while focus is in the panel", async () => {
    const onPick = vi.fn();
    await using picker = await openPicker({ onPick });
    await picker.update({ providers: withFirst(), onPick });
    await vi.waitFor(() => expect(highlighted()).toContain("Opus 5.6"));
    await userEvent.keyboard("{Tab}");
    await expect.element(page.getByRole("radio", { name: /Personal/ })).toHaveFocus();
    await picker.update({ providers: accounts, onPick });
    await expect.element(option(/Claude Next/)).not.toBeInTheDocument();
    await search.click();
    await vi.waitFor(() => expect(highlighted()).toContain("Opus 5.6"));
    await userEvent.keyboard("{Enter}");
    expect(onPick.mock.calls.flat().filter((pick) => pick.model !== "claude-opus-5-6")).toEqual([]);
  });

  it("goes on from the same model after a list that shrank meanwhile", async () => {
    await using picker = await openPicker({ initial: { instanceId: LAB, model: "gemini-helium" } });
    await userEvent.keyboard("{Tab}");
    await expect.element(search).not.toHaveFocus();
    const fewer = { ...studio, models: studio.models.slice(0, 1) };
    const shorter = { ...personal, models: claudeModels.slice(0, 1) };
    await picker.update({
      providers: [{ ...work, models: claudeModels.slice(0, 1) }, shorter, fewer, lab],
    });
    await expect.element(option(/Luna/)).not.toBeInTheDocument();
    await search.click();
    await vi.waitFor(() => expect(highlighted()).toContain("Gemini Helium"));
    await userEvent.keyboard("{ArrowUp}");
    await vi.waitFor(() => expect(highlighted()).toContain("Gemini Carbon"));
  });

  it("goes on from the same model after the right arrow led to its settings", async () => {
    await using picker = await openPicker();
    await userEvent.keyboard("{ArrowDown}{ArrowRight}");
    await expect.element(page.getByRole("slider")).toHaveFocus();
    await picker.update({ providers: withFirst() });
    await expect.element(option(/Claude Next/)).toBeInTheDocument();
    await search.click();
    await vi.waitFor(() => expect(highlighted()).toContain("Sonnet 5.6"));
    await userEvent.keyboard("{ArrowDown}");
    await vi.waitFor(() => expect(highlighted()).toContain("Opus 5.5"));
  });

  it("goes back to the chosen model once the previewed one is gone", async () => {
    await using picker = await openPicker({ providers: withFirst() });
    await userEvent.keyboard("{ArrowUp}");
    await expect.element(title).toHaveTextContent("Claude Next");
    await picker.update({ providers: accounts });
    await expect.element(title).toHaveTextContent("Claude Opus 5.6");
    await vi.waitFor(() => expect(highlighted()).toContain("Opus 5.6"));
    await picker.update({ providers: withFirst() });
    await expect.element(option(/Claude Next/)).toBeInTheDocument();
    await expect.element(title).toHaveTextContent("Claude Opus 5.6");
  });

  it("keeps a search on the result it showed", async () => {
    await using picker = await openPicker();
    await userEvent.type(search, "haiku");
    await picker.update({ providers: withFirst([model("claude-haiku", "Haiku")]) });
    await expect.element(page.getByRole("option")).toHaveLength(2);
    await vi.waitFor(() => expect(highlighted()).toContain("Haiku 5.5"));
    await expect.element(title).toHaveTextContent("Claude Haiku 5.5");
    await userEvent.keyboard("{Enter}");
    await expect.element(selection).toHaveTextContent(`${PERSONAL} claude-haiku-5-5`);
  });
});

it.each([450, 550, 700])("keeps every control clear of the footer %ipx high", async (height) => {
  const before = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(390, height);
  await using stack = new AsyncDisposableStack();
  stack.defer(() => page.viewport(before.width, before.height));
  stack.use(await openPicker({ initial: { instanceId: WORK, model: "claude-opus-5-6" } }));
  await userEvent.type(search, "haiku");
  await userEvent.keyboard("{Tab}");
  await expect.element(selection).toHaveTextContent(`${WORK} claude-haiku-5-5`);
  const hit = (element: Element) => {
    const { left, top, width, height: tall } = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(left + width / 2, top + tall / 2));
  };
  const access = page.getByRole("button", { name: /Full access/ }).element();
  expect(access.getBoundingClientRect().bottom).toBeLessThanOrEqual(height);
  expect(hit(access)).toBe(true);
  expect(hit(page.getByRole("radio", { name: /Work/ }).element())).toBe(true);
  expect(hit(search.element())).toBe(true);
});

it.each(["Tab", "ArrowRight"])("%s out of a search leaves the list at the pick", async (key) => {
  await using _picker = await openPicker();
  await userEvent.type(search, "helium");
  await userEvent.keyboard(`{${key}}`);
  await expect.element(selection).toHaveTextContent(`${LAB} gemini-helium`);
  await expect.element(search).not.toHaveFocus();
  await expect.element(option(/Helium/)).toBeInViewport();
  expect(highlighted() ?? "Gemini Helium").toContain("Gemini Helium");
  await search.click();
  await vi.waitFor(() => expect(highlighted()).toContain("Gemini Helium"));
  await userEvent.keyboard("{Enter}");
  await expect.element(selection).toHaveTextContent(`${LAB} gemini-helium`);
});

it("the panel and Enter stay on the highlighted row, however it came about", async () => {
  await using _picker = await openPicker();
  const title = page.getByRole("heading", { level: 2 });
  // A provider's icon scrolls the list and leaves the preview as it is.
  await userEvent.keyboard("{ArrowDown}");
  await page.getByRole("button", { name: "Codex", exact: true }).click();
  await expect.element(title).toHaveTextContent("Claude Sonnet 5.6");
  expect(highlighted()).toContain("Sonnet 5.6");
  // A number picks another row than the highlighted one.
  await userEvent.keyboard("{Meta>}5{/Meta}");
  await expect.element(selection).toHaveTextContent(`${PERSONAL} claude-haiku-5-5`);
  await vi.waitFor(() => expect(highlighted()).toContain("Haiku 5.5"));
  // "Show more" gives its place to the first older model.
  await userEvent.keyboard("{ArrowDown}{Enter}");
  await expect.element(title).toHaveTextContent("Claude Opus 4.6");
  expect(highlighted()).toContain("Opus 4.6");
});

const withoutTerra = accounts.map((provider) =>
  provider === studio ? { ...studio, models: studio.models.slice(0, 1) } : provider,
);

it("previews the row Enter would pick once the chosen model is gone", async () => {
  const initial = { instanceId: STUDIO, model: "gpt-6.1-terra" };
  await using picker = await openPicker({ initial });
  await picker.update({ providers: withoutTerra });
  await vi.waitFor(() => expect(highlighted()).toContain("Gemini Carbon"));
  await expect.element(page.getByRole("heading", { level: 2 })).toHaveTextContent("Gemini Carbon");
  await userEvent.keyboard("{Enter}");
  await expect.element(selection).toHaveTextContent(`${LAB} gemini-4-carbon`);
});

it("takes no other row on the way back once the chosen model is gone", async () => {
  const initial = { instanceId: STUDIO, model: "gpt-6.1-terra" };
  const onPick = vi.fn();
  await using picker = await openPicker({ initial, onPick });
  await userEvent.keyboard("{Tab}");
  await expect.element(search).not.toHaveFocus();
  await picker.update({ providers: withoutTerra });
  // Leaving and coming back once more makes no difference.
  for (const leave of ["{Tab}", ""]) {
    await search.click();
    await userEvent.keyboard("{Enter}");
    expect(onPick).not.toHaveBeenCalled();
    expect(highlighted()).toBeUndefined();
    if (leave) await userEvent.keyboard(leave);
  }
  await userEvent.keyboard("{ArrowDown}");
  await expect.element(page.getByRole("heading", { level: 2 })).toHaveTextContent("Gemini Helium");
  expect(highlighted()).toContain("Gemini Helium");
});

describe.each([
  ["is not listed", { instanceId: STUDIO, model: "gpt-6.1-terra" }],
  ["is a default that stands for none", { instanceId: LAB, model: "antigravity-default" }],
])("when the chosen model %s", (_, initial) => {
  it.each([
    ["a provider's icon", () => page.getByRole("button", { name: "Codex", exact: true }).click()],
    ["an empty field", () => userEvent.clear(search)],
  ])("takes no row after a search that ends with %s", async (_, end) => {
    const onPick = vi.fn();
    await using _picker = await openPicker({ initial, onPick, providers: withoutTerra });
    await userEvent.type(search, "haiku");
    await expect.element(option(/Haiku/)).toBeInTheDocument();
    await end();
    await userEvent.keyboard("{Enter}");
    await expect.element(option(/Astra/)).toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    expect(onPick).not.toHaveBeenCalled();
    expect(highlighted()).toBeUndefined();
    await option(/Astra/).click();
    await expect.element(selection).toHaveTextContent(`${STUDIO} gpt-6.3-astra`);
  });
});

it("takes no row after a search that left the same rows", async () => {
  const initial = { instanceId: STUDIO, model: "gpt-6.1-terra" };
  const onPick = vi.fn();
  const providers = withoutTerra.filter(({ instanceId }) => instanceId === STUDIO);
  await using _picker = await openPicker({ initial, onPick, providers });
  await userEvent.type(search, "astra");
  await page.getByRole("button", { name: "Codex", exact: true }).click();
  await expect.element(search).toHaveValue("");
  await userEvent.keyboard("{Enter}");
  expect(onPick).not.toHaveBeenCalled();
  expect(highlighted()).toBeUndefined();
});

it("previews a row that was added and taken out again", async () => {
  await using _picker = await openPicker();
  const title = page.getByRole("heading", { level: 2 });
  await userEvent.type(search, "luna");
  await userEvent.keyboard("{Shift>}{Enter}{Enter}{/Shift}");
  await expect.element(title).toHaveTextContent("GPT-6 Luna");
  expect(highlighted()).toContain("GPT-6 Luna");
});

it("shows the model that is left, and the row again on the way back to it", async () => {
  await using _picker = await openPicker();
  const title = page.getByRole("heading", { level: 2 });
  await userEvent.keyboard("{ArrowDown}{Shift>}{Enter}{/Shift}");
  await page.getByRole("button", { name: "Remove Claude Sonnet 5.6" }).click();
  await expect.element(title).toHaveTextContent("Claude Opus 5.6");
  await search.click();
  await vi.waitFor(() => expect(highlighted()).toContain("Sonnet 5.6"));
  await expect.element(title).toHaveTextContent("Claude Sonnet 5.6");
});

it("previews a search's result again on the way back to it", async () => {
  await using _picker = await openPicker();
  await userEvent.type(search, "luna");
  await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
  await page.getByRole("button", { name: "Remove GPT-6 Luna" }).click();
  await search.click();
  await vi.waitFor(() => expect(highlighted()).toContain("GPT-6 Luna"));
  await expect.element(page.getByRole("heading", { level: 2 })).toHaveTextContent("GPT-6 Luna");
  await userEvent.keyboard("{Tab}");
  await expect.element(selection).toHaveTextContent(`${STUDIO} gpt-6-luna`);
});

it("forgets a search's result once the search finds nothing", async () => {
  const onPick = vi.fn();
  await using _picker = await openPicker({ onPick });
  await userEvent.type(search, "lunaz");
  await page.getByRole("button", { name: "Clear search" }).click();
  await vi.waitFor(() => expect(highlighted()).toContain("Opus 5.6"));
  await userEvent.keyboard("{Enter}");
  await expect.element(selection).toHaveTextContent(`${PERSONAL} claude-opus-5-6`);
  expect(onPick.mock.calls.flat().filter((pick) => pick.model !== "claude-opus-5-6")).toEqual([]);
});

it("the right arrow stays in the search when the model has no settings", async () => {
  await using _picker = await openPicker();
  await userEvent.type(search, "lab opus");
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(selection).toHaveTextContent(`${LAB} claude-opus-5-5`);
  await expect.element(search).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(selection).toHaveTextContent(`${LAB} claude-opus-5-5`);
  await userEvent.keyboard("luna{Enter}");
  await expect.element(selection).toHaveTextContent(`${STUDIO} gpt-6-luna`);
});

it("Tab goes to the panel, past a notice under the list", async () => {
  await using _picker = await openPicker({
    listFooter: (
      <button type="button" className="shrink-0">
        Notice
      </button>
    ),
  });
  await userEvent.type(search, "luna");
  await userEvent.keyboard("{Tab}");
  await expect.element(selection).toHaveTextContent(`${STUDIO} gpt-6-luna`);
  await expect.element(page.getByRole("slider", { name: "Reasoning" })).toHaveFocus();
});

it("reads the project's own models of a provider once its section or a search needs them", async () => {
  const environmentId = EnvironmentId.make("local");
  const workspaceCwd = "/project";
  using read = vi
    .spyOn(serverEnvironment.refreshProviders, "run")
    .mockReturnValue(Effect.never as never);
  using stack = new DisposableStack();
  const registry = stack.adopt(
    AtomRegistry.make({
      initialValues: [[serverEnvironment.providersValueAtom(environmentId), accounts]],
    }),
    (value) => value.dispose(),
  );
  await using _picker = await openPicker(
    { environmentId, workspaceCwd, initial: { instanceId: STUDIO, model: "gpt-6-luna" } },
    [],
    registry,
  );
  const asked = () =>
    new Set(
      read.mock.calls.map(
        ([, target]) => (target as { input: { instanceId: string } }).input.instanceId,
      ),
    );
  await vi.waitFor(() => expect(asked()).toEqual(new Set([STUDIO])));
  await userEvent.type(search, "zzzz");
  await expect.element(page.getByText("Searching project models...")).toBeVisible();
  // Each account has a snapshot of its own, so both of Claude's are read.
  await vi.waitFor(() => expect(asked()).toEqual(new Set([PERSONAL, WORK, STUDIO, LAB])));
  expect(read).toHaveBeenCalledTimes(4);

  // Out of a search and into the next one is no reason to ask again.
  await userEvent.clear(search);
  await expect.element(option(/Astra/)).toBeInTheDocument();
  await userEvent.type(search, "zzzz");
  await expect.element(page.getByText("Searching project models...")).toBeVisible();
  expect(read).toHaveBeenCalledTimes(4);
});

it("says how to sign in to a backend that is out while another works", async () => {
  await using _picker = await openPicker({
    providers: [
      work,
      {
        ...studio,
        subProviders: [
          { name: "Alpha" },
          { name: "Beta", unavailableReason: "Run fx login beta to sign in." },
        ],
      },
    ],
    initial: { instanceId: WORK, model: "claude-opus-5-6" },
  });
  await expect.element(page.getByText("Beta: Run fx login beta to sign in.")).toBeInTheDocument();
});
