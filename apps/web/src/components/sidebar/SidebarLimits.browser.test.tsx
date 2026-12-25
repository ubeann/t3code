import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { __setClientSettingsForTests, getClientSettings } from "../../hooks/useSettings";
import { readUsagePagePreferences, saveUsagePagePreferences } from "../usage/usagePagePreferences";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { SidebarProvider } from "../ui/sidebar";
import { SidebarLimitsPanel, SidebarLimitsView } from "./SidebarLimits";

const now = Date.parse("2026-01-01T12:00:00.000Z");
const inHours = (hours: number) => new Date(now + hours * 3_600_000).toISOString();

function limit(
  id: string,
  kind: ServerProviderUsageWindow["kind"],
  label: string,
  usedPercent: number,
  resetsInHours?: number,
): ServerProviderUsageWindow {
  return {
    id,
    kind,
    label,
    usedPercent,
    ...(resetsInHours === undefined ? {} : { resetsAt: inHours(resetsInHours) }),
  };
}

function profile(
  driver: string,
  name: string,
  plan: string,
  windows: ReadonlyArray<ServerProviderUsageWindow>,
  checkedAt = inHours(-0.1),
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(`${driver}_${name.toLowerCase().replaceAll(" ", "_")}`),
    driver: ProviderDriverKind.make(driver),
    displayName: name,
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", email: `${name.toLowerCase()}@example.com`, label: plan },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: { checkedAt, windows: [...windows] },
  };
}

// Out of provider order on purpose: Personal belongs next to Work.
const providers = [
  profile("claudeAgent", "Work", "Claude Team Subscription", [
    limit("five_hour", "session", "Session", 0),
    limit("seven_day", "weekly", "Weekly", 60, 4.7),
    limit("seven_day_fable", "weekly", "Fable", 98, 4.7),
  ]),
  profile("codex", "Studio", "ChatGPT Business Subscription", [
    limit("primary", "session", "Session", 6, 3.2),
    limit("secondary", "weekly", "Weekly", 4, 94),
  ]),
  profile("claudeAgent", "Personal", "Claude Team Subscription", [
    limit("five_hour", "session", "Session", 18, 3),
    limit("seven_day", "weekly", "Weekly", 6, 108),
    limit("seven_day_fable", "weekly", "Fable", 10, 108),
  ]),
  profile(
    "antigravity",
    "Lab",
    "Google account",
    [
      limit("3p-5h", "session", "Claude and GPT session", 0),
      limit("gemini-5h", "session", "Session", 80, 3.2),
      limit("gemini-weekly", "weekly", "Weekly", 95, 166),
    ],
    inHours(-4),
  ),
];

const cardEmail = () => document.querySelector<HTMLElement>("[data-limits-email]");
/** The card's words, without the scrambled e-mail address. */
const cardText = () =>
  (document.querySelector<HTMLElement>("[data-limits-card]")?.innerText ?? "")
    .replace(cardEmail()?.innerText ?? "", "")
    .replaceAll(/\s+/g, " ")
    .trim();

const motions = (element: Element | null | undefined) =>
  (element?.getAnimations() ?? []).map((animation) => [
    (animation as CSSTransition).transitionProperty,
    animation.effect!.getTiming().duration,
  ]);
const panel = () => document.querySelector("[data-slot=collapsible-panel]");

function view({
  expanded = true,
  open = [] as readonly string[],
  list = providers,
  onOpen = vi.fn(),
  onToggle = () => {},
  onToggleProvider = (_driver: string) => {},
  width = 256,
}) {
  return (
    <div className="dark bg-sidebar p-2" style={{ width }} data-testid="limits">
      <SidebarLimitsView
        presentations={
          new Map([
            [
              EnvironmentId.make("primary"),
              { entry: { target: { label: "Local" } }, serverConfig: { providers: list } },
            ],
          ])
        }
        now={now}
        expanded={expanded}
        openProviders={open}
        onToggle={onToggle}
        onToggleProvider={onToggleProvider}
        onOpen={onOpen}
      />
    </div>
  );
}

const rings = (header: Element) =>
  [...header.querySelectorAll<HTMLElement>("[aria-hidden]:has(> svg > circle)")].filter(
    (ring) => ring.offsetWidth > 0,
  );
const alerts = (header: Element) =>
  rings(header).map(
    (ring) => ring.querySelector("[data-limit-alert]")?.getAttribute("data-limit-alert") ?? null,
  );

const labels = (elements: readonly Element[]) =>
  elements.map((element) => element.getAttribute("aria-label"));

it("averages a provider's profiles and lists a single profile without a dropdown", async () => {
  const onOpen = vi.fn();
  const onToggleProvider = vi.fn();
  await using screen = await render(view({ onOpen, onToggleProvider }));
  const rows = screen.getByRole("listitem").getByRole("button");
  expect(labels(rows.elements())).toEqual([
    "Claude · average of 2 profiles, Session: 91% left, Weekly: 67% left, Fable: 46% left, 1 low",
    "Codex · Studio · Business, Session: 94% left · resets in 3h 12m, Weekly: 96% left · resets in 3d 22h",
    "Antigravity · Lab · Google, Session: 20% left · resets in 3h 12m, Weekly: 5% left · resets in 6d 22h, 4h 0m ago",
  ]);
  expect(
    rows.elements().map((row) => row.querySelector("[data-limit-facts]")?.textContent),
  ).toEqual(["2 profiles · 1 low", "Studio · Business", "4h 0m ago"]);
  await expect.element(rows.nth(0)).toHaveAttribute("aria-expanded", "false");
  await expect.element(rows.nth(1)).not.toHaveAttribute("aria-expanded");
  await rows.nth(0).click();
  expect(onToggleProvider).toHaveBeenCalledExactlyOnceWith("claudeAgent");
  expect(onOpen).not.toHaveBeenCalled();
  await rows.nth(1).click();
  expect(onOpen).toHaveBeenCalledOnce();
  await page.screenshot({
    element: screen.getByTestId("limits"),
    path: "__screenshots__/sidebar-limits-providers.png",
  });
});

it("opens a provider to each profile's plan, limits and resets", async () => {
  const onOpen = vi.fn();
  await using screen = await render(view({ open: ["claudeAgent"], onOpen }));
  const profiles = screen.getByRole("list", { name: "Claude" }).getByRole("button");
  expect(labels(profiles.elements())).toEqual([
    "Work · Team, Session: 100% left, Weekly: 40% left · resets in 4h 42m, Fable: 2% left · resets in 4h 42m",
    "Personal · Team, Session: 82% left · resets in 3h 0m, Weekly: 94% left · resets in 4d 12h, Fable: 90% left · resets in 4d 12h",
  ]);
  await profiles.nth(1).click();
  expect(onOpen).toHaveBeenCalledOnce();
  await page.screenshot({
    element: screen.getByTestId("limits"),
    path: "__screenshots__/sidebar-limits-profiles.png",
  });
});

it("shows a card with badges, bars and resets on hover", async () => {
  // Room for the card beside the sidebar.
  await page.viewport(800, 600);
  const cursor = (name: string, used: number) =>
    profile("cursor", name, "Pro", [
      limit("autoPercentUsed", "monthly", "Cursor Models", used),
      limit("apiPercentUsed", "monthly", "Other Models", 100),
    ]);
  const list = [
    ...providers.map((provider) => ({ ...provider, accentColor: "#8b5e3c" })),
    cursor("Work", 10),
    cursor("Personal", 30),
  ];
  await using screen = await render(
    <SharedTooltipProvider>{view({ list, open: ["claudeAgent"] })}</SharedTooltipProvider>,
  );
  const cardOf = async (row: RegExp, title: string) => {
    await userEvent.hover(screen.getByRole("button", { name: row }));
    await expect.poll(cardText).toContain(title);
    return cardText();
  };
  expect(await cardOf(/^Claude/, "Average")).toBe(
    "Claude Session Weekly WO Work Team · Fable 2% 100% 40% 4h 42m PE Personal Team · Fable 90% 82% 3h 0m 94% 4d 12h Average 91% 67%",
  );
  expect(await cardOf(/^Work/, "Claude · Team")).toBe(
    "WO Work Claude · Team Session 100% left Not started Weekly 40% left Resets in 4h 42m Fable 2% left Resets in 4h 42m",
  );
  const meters = [...document.querySelectorAll<HTMLElement>("[data-limit-meter]")];
  expect(meters.map(({ style }) => style.width)).toEqual(["100%", "40%", "2%"]);
  expect(await cardOf(/^Codex/, "Studio")).toBe(
    "ST Studio Codex · Business Session 94% left Resets in 3h 12m Weekly 96% left Resets in 3d 22h",
  );
  expect(await cardOf(/^Antigravity/, "Lab")).toBe(
    "LA Lab Antigravity · Google Session 20% left Resets in 3h 12m Weekly 5% left Resets in 6d 22h Claude and GPT session 100% left 4h 0m ago",
  );
  expect(await cardOf(/^Grok Build/, "Cursor Models")).toBe(
    "Grok Build WO Work Pro · Cursor Models 90% · Other Models 0% PE Personal Pro · Cursor Models 70% · Other Models 0% Average Cursor Models 80% · Other Models 0%",
  );
  // A profile that only has the provider's name needs no badge to tell it apart.
  const unnamed = profile("codex", "Codex", "ChatGPT Plus Subscription", [
    limit("primary", "session", "Session", 6, 3.2),
  ]);
  await screen.rerender(<SharedTooltipProvider>{view({ list: [unnamed] })}</SharedTooltipProvider>);
  expect(await cardOf(/^Codex/, "Plus")).toBe("Codex Plus Session 94% left Resets in 3h 12m");
});

it("shows every profile when hovering the closed header, and nothing once it is open", async () => {
  await page.viewport(800, 600);
  const unnamed = profile("opencode", "OpenCode", "OpenCode Go", [
    limit("go_weekly", "weekly", "Weekly", 10, 90),
  ]);
  const ten = Array.from({ length: 10 }, (_, index) =>
    profile("codex", `Team ${index}`, "ChatGPT Plus Subscription", [
      limit("primary", "session", "Session", index === 9 ? 95 : 0, 3.2),
    ]),
  );
  const shown = (list: readonly ServerProvider[], expanded = false) => (
    <SharedTooltipProvider>{view({ expanded, list: [...list] })}</SharedTooltipProvider>
  );
  const card = () => document.querySelector<HTMLElement>('[data-limits-card="all"]');
  const text = () => card()?.innerText.replaceAll(/\s+/g, " ").trim() ?? "";
  await using screen = await render(shown([...providers, unnamed]));
  const header = screen.getByRole("button", { name: /Limits/ });
  await userEvent.hover(header);
  await expect
    .poll(text)
    .toBe(
      "Usage limits Session Weekly WO Work Team · Fable 2% 100% 40% 4h 42m PE Personal Team · Fable 90% 82% 3h 0m 94% 4d 12h ST Studio Business 94% 3h 12m 96% 3d 22h LA Lab Google · 4h 0m ago 20% 3h 12m 5% 6d 22h OpenCode OpenCode Go 90% 3d 18h",
    );
  await screen.rerender(shown(ten));
  await expect.poll(text).toMatch(/Team 7 Plus 100% 3h 12m \+2 more · 1 low$/);
  await screen.rerender(shown(providers, true));
  await expect.poll(card).toBeNull();
});

it("keeps e-mail addresses in plan and limit names out of the list and its cards", async () => {
  await page.viewport(800, 600);
  const key = profile("cursor", "Work", "Grok Build API key (alice@example.com)", [
    limit("extra", "other", "alice@example.com quota", 5),
    limit("odd", "other", "alice(work)@example.com and alice@(work)example.com", 5),
  ]);
  await using screen = await render(
    <SharedTooltipProvider>{view({ list: [key] })}</SharedTooltipProvider>,
  );
  await userEvent.hover(screen.getByRole("button", { name: /^Grok Build/ }));
  await expect.poll(cardText).toMatch(/^WO Work Grok Build · Grok Build API key \(AE\) AE quota/);
  expect(document.body.innerHTML).not.toMatch(/example\.com|alice/);
});

it.each([
  ["alice@example.com", "AE"],
  ["codex-alice@example.org.json", "CE"],
  ["Work (alice@example.com), personal", "Work (AE), personal"],
  ["Work <alice@example.com>", "Work <AE>"],
  ["alice(work)@example.com", "AE"],
  ["alice@(work)example.com", "AE"],
  ["alice (work) @ example.com", "AE"],
  ['"alice smith"@example.com', "AE"],
  ["alice@localhost", "AL"],
  ["alice@example.com@hub", "AE"],
  ["alice@example.com(work)", "AE(work)"],
  ["alice@ (work (QA)) example.com", "AE"],
  ["alice @localhost", "AL"],
  ["alice@ localhost", "AL"],
  ["Work @ 1.5x", "Work @ 1.5x"],
  ["Studio @ $20.00", "Studio @ $20.00"],
  ["Lee @ Work", "Lee @ Work"],
  ["Team (old)", "Team (old)"],
])("names a profile called %s as %s", async (displayName, shown) => {
  await page.viewport(800, 600);
  const named = {
    ...profile("codex", "Codex", "Plus", [limit("primary", "session", "Session", 0, 3.2)]),
    displayName,
  };
  await using screen = await render(
    <SharedTooltipProvider>{view({ list: [named] })}</SharedTooltipProvider>,
  );
  const row = screen.getByRole("button", { name: /^Codex/ });
  await expect
    .element(row)
    .toHaveAccessibleName(`Codex · ${shown} · Plus, Session: 100% left · resets in 3h 12m`);
  await userEvent.hover(row);
  await expect.poll(cardText).toContain(`${shown} Codex · Plus`);
  if (shown !== displayName) expect(document.body.textContent).not.toMatch(/alice|example/);
});

it("keeps every limit in the cards: covered months, averages and old readings", async () => {
  await page.viewport(800, 700);
  const go = (name: string, monthly: number) =>
    profile("opencode", name, "OpenCode Go", [
      limit("go_rolling", "session", "Go session", 10, 3),
      limit("go_weekly", "weekly", "Go weekly", 10, 90),
      limit("go_monthly", "monthly", "Go monthly", monthly, 300),
    ]);
  const old = (name: string, used: number) =>
    profile(
      "cursor",
      name,
      "Pro",
      [limit("apiPercentUsed", "monthly", "Other Models", used)],
      inHours(-3),
    );
  const list = [go("Work", 100), go("Personal", 92), old("Work", 100), old("Personal", 92)];
  const show = (shown: ServerProvider[], open: string[] = []) => (
    <SharedTooltipProvider>{view({ list: shown, open })}</SharedTooltipProvider>
  );
  await using screen = await render(show(list));
  await userEvent.hover(screen.getByRole("button", { name: /^OpenCode/ }));
  await expect.poll(cardText).toMatch(/Average Go monthly 4% 90% 90%$/);
  await userEvent.hover(screen.getByRole("button", { name: /^Grok Build/ }));
  await expect
    .poll(cardText)
    .toBe(
      "Grok Build WO Work Pro · Other Models 0% · 3h 0m ago PE Personal Pro · Other Models 8% · 3h 0m ago Average Other Models 4%",
    );
  await screen.rerender(show([go("Work", 5)]));
  const row = screen.getByRole("button", { name: /^OpenCode/ });
  // The list only has room for limits that matter now. The card has them all.
  expect(row.element().textContent).not.toContain("monthly");
  await userEvent.hover(row);
  await expect.poll(cardText).toMatch(/Go monthly 95% left Resets in 12d 12h$/i);
  await expect
    .element(row)
    .toHaveAccessibleDescription(/^Go monthly: 95% left · resets in 12d 12h$/);
  // Side by side there is no room for it, but it is still read aloud.
  await userEvent.unhover(row);
  await screen.rerender(show([go("Work", 5), go("Personal", 5)]));
  await userEvent.hover(row);
  await expect
    .element(row)
    .toHaveAccessibleDescription(
      /^Work · OpenCode Go, .*Go monthly: 95% left · resets in 12d.*; Personal · OpenCode Go, .* · resets in 12d 12h$/,
    );
});

it("says a limit has not started only when nothing was used and no reset is near", async () => {
  await page.viewport(800, 600);
  const soon = profile("codex", "Work", "ChatGPT Plus Subscription", [
    limit("primary", "session", "Session", 0, 0.5 / 60),
    limit("secondary", "weekly", "Weekly", 0.2),
  ]);
  const old = profile(
    "codex",
    "Work",
    "ChatGPT Plus Subscription",
    [limit("primary", "session", "Session", 0)],
    inHours(-3),
  );
  const show = (only: ServerProvider) => (
    <SharedTooltipProvider>{view({ list: [only] })}</SharedTooltipProvider>
  );
  await using screen = await render(show(soon));
  await userEvent.hover(screen.getByRole("button", { name: /^Codex/ }));
  await expect
    .poll(cardText)
    .toBe("WO Work Codex · Plus Session 100% left Resets momentarily Weekly 100% left");
  await screen.rerender(show(old));
  await expect.poll(cardText).toBe("WO Work Codex · Plus Session 100% left 3h 0m ago");
});

it("shows a profile's e-mail address only while it is clicked open", async () => {
  await page.viewport(800, 600);
  const onOpen = vi.fn();
  await using screen = await render(
    <SharedTooltipProvider>{view({ onOpen })}</SharedTooltipProvider>,
  );
  const codex = screen.getByRole("button", { name: /^Codex/ });
  const secret = "studio@example.com";
  await userEvent.hover(codex);
  await expect.poll(cardText).toContain("Codex · Business");
  // Scrambled, not only blurred, so the page itself does not hold the address.
  expect(cardEmail()!.textContent).toHaveLength(secret.length);
  expect(document.documentElement.innerHTML).not.toContain(secret);
  await userEvent.click(cardEmail()!);
  await expect.poll(() => cardEmail()?.textContent).toBe(secret);
  expect(getComputedStyle(cardEmail()!).filter).toBe("none");
  await userEvent.click(cardEmail()!);
  await expect.poll(() => cardEmail()?.textContent).not.toBe(secret);
  await userEvent.click(cardEmail()!);
  await expect.poll(() => cardEmail()?.textContent).toBe(secret);
  await userEvent.hover(screen.getByRole("button", { name: /^Antigravity/ }));
  await expect.poll(cardText).toContain("Antigravity · Google");
  await userEvent.hover(codex);
  await expect.poll(cardText).toContain("Codex · Business");
  expect(document.documentElement.innerHTML).not.toContain(secret);
  expect(onOpen).not.toHaveBeenCalled();
});

it.each([true, false])(
  "hides a shown e-mail address when its card closes or it changes (shared tooltip: %s)",
  async (shared) => {
    await page.viewport(800, 600);
    const show = (email: string) => {
      const only = profile("codex", "Studio", "Plus", [
        limit("primary", "session", "Session", 0, 3.2),
      ]);
      const content = view({ list: [{ ...only, auth: { ...only.auth, email } }] });
      return shared ? <SharedTooltipProvider>{content}</SharedTooltipProvider> : content;
    };
    await using screen = await render(show("alice@example.com"));
    const row = screen.getByRole("button", { name: /^Codex/ });
    const reveal = async (email: string) => {
      await userEvent.click(cardEmail()!);
      await expect.poll(() => cardEmail()?.textContent).toBe(email);
    };
    await userEvent.hover(row);
    await expect.poll(() => cardEmail()).not.toBeNull();
    await reveal("alice@example.com");
    await screen.rerender(show("bob@example.com"));
    await expect.poll(() => cardEmail()?.textContent).toHaveLength("bob@example.com".length);
    expect(document.documentElement.innerHTML).not.toMatch(/(alice|bob)@example/);
    await reveal("bob@example.com");
    // The card stays on the page while it fades out, and hovering again brings the same one back.
    const popup = document.querySelector<HTMLElement>("[data-slot=tooltip-popup]")!;
    popup.style.transitionDuration = "60s";
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => popup.hasAttribute("data-closed")).toBe(true);
    await expect.poll(() => cardEmail()?.textContent).not.toBe("bob@example.com");
    expect(cardEmail()).not.toBeNull();
    await userEvent.unhover(row);
    await userEvent.hover(row);
    await expect.poll(() => popup.hasAttribute("data-open")).toBe(true);
    expect(document.documentElement.innerHTML).not.toContain("bob@example.com");
  },
);

it("lets a shown e-mail address be selected without hiding it", async () => {
  await page.viewport(800, 600);
  await using screen = await render(<SharedTooltipProvider>{view({})}</SharedTooltipProvider>);
  await userEvent.hover(screen.getByRole("button", { name: /^Codex/ }));
  await expect.poll(() => cardEmail()).not.toBeNull();
  await userEvent.click(cardEmail()!);
  await expect.poll(() => cardEmail()?.textContent).toBe("studio@example.com");
  const { width, height } = cardEmail()!.getBoundingClientRect();
  await userEvent.dragAndDrop(cardEmail()!, cardEmail()!, {
    sourcePosition: { x: 2, y: height / 2 },
    targetPosition: { x: width - 2, y: height / 2 },
  });
  expect(getSelection()!.toString()).toContain("example");
  expect(cardEmail()!.textContent).toBe("studio@example.com");
  await userEvent.click(cardEmail()!);
  await expect.poll(() => cardEmail()?.textContent).not.toBe("studio@example.com");
});

it("leaves limits for some models out of the average, whichever provider sells them", async () => {
  await page.viewport(800, 600);
  const go = (name: string) =>
    profile("opencode", name, "OpenCode Go", [
      limit("go_rolling", "session", "Go session", 10, 3),
      limit("go_weekly", "weekly", "Go weekly", 10, 90),
      { ...limit("budget", "other", "Kimi budget", 97), modelIds: ["kimi"] },
    ]);
  await using screen = await render(
    <SharedTooltipProvider>{view({ list: [go("Work"), go("Personal")] })}</SharedTooltipProvider>,
  );
  await userEvent.hover(screen.getByRole("button", { name: /^OpenCode/ }));
  await expect.poll(cardText).toMatch(/Kimi budget 3%.*Kimi budget 3%.*Average 90% 90%$/);
});

it("scrolls a card that is taller than the window", async () => {
  await page.viewport(800, 320);
  const list = Array.from({ length: 10 }, (_, index) =>
    profile("codex", `Team ${index}`, "Plus", [limit("primary", "session", "Session", 0, 3.2)]),
  );
  await using screen = await render(
    <SharedTooltipProvider>{view({ list, expanded: false })}</SharedTooltipProvider>,
  );
  await userEvent.hover(screen.getByRole("button", { name: /Limits/ }));
  await expect.poll(cardText).toMatch(/\+2 more$/);
  const card = document.querySelector<HTMLElement>("[data-limits-card]")!;
  const more = card.lastElementChild!;
  await expect.poll(() => card.getBoundingClientRect().bottom).toBeLessThanOrEqual(320);
  expect(card.getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
  expect(more.getBoundingClientRect().top).toBeGreaterThan(320);
  await userEvent.wheel(card, { delta: { y: 1000 } });
  await expect.poll(() => more.getBoundingClientRect().bottom).toBeLessThanOrEqual(320);
  // The next provider's card starts at its own top.
  const other = list.map((entry, index) => ({
    ...profile("claudeAgent", `Group ${index}`, "Plus", [...entry.usageLimits!.windows]),
  }));
  await screen.rerender(
    <SharedTooltipProvider>{view({ list: [...other, ...list] })}</SharedTooltipProvider>,
  );
  // Hovering here scrolls to the row first, which would move a list that is still opening.
  const height = (element?: Element | null) => element?.getBoundingClientRect().height;
  await expect
    .poll(() => height(panel()) === height(panel()?.firstElementChild?.firstElementChild))
    .toBe(true);
  for (const provider of [/^Claude/, /^Codex/]) {
    await userEvent.hover(screen.getByRole("button", { name: provider }));
    const shown = () => document.querySelector<HTMLElement>("[data-limits-card]");
    await expect.poll(cardText).toMatch(provider);
    expect(shown()!.scrollTop).toBe(0);
    await userEvent.wheel(shown()!, { delta: { y: 1000 } });
    await expect.poll(() => shown()!.scrollTop).toBeGreaterThan(0);
  }
});

it("scrolls a tall card without the shared tooltip too", async () => {
  await page.viewport(800, 320);
  const list = Array.from({ length: 10 }, (_, index) =>
    profile("codex", `Team ${index}`, "Plus", [limit("primary", "session", "Session", 0, 3.2)]),
  );
  await using screen = await render(view({ list, expanded: false }));
  await userEvent.hover(screen.getByRole("button", { name: /Limits/ }));
  await expect.poll(cardText).toMatch(/\+2 more$/);
  const card = document.querySelector<HTMLElement>("[data-limits-card]")!;
  await userEvent.wheel(card, { delta: { y: 1000 } });
  await expect.poll(() => card.scrollTop).toBeGreaterThan(0);
});

it("gives every profile its own badge and tells screen readers whose limit is whose", async () => {
  await page.viewport(800, 600);
  const one = (driver: string, displayName: string, id = displayName) => ({
    ...profile(driver, id, "Plus", [limit("weekly", "weekly", "Weekly", 60, 72)]),
    displayName,
  });
  const list = [
    one("codex", "World"),
    one("codex", "Wolf"),
    one("codex", "Работа", "Third"),
    one("codex", "Работы", "Fourth"),
    one("codex", "!!!", "Fifth"),
    one("codex", "???", "Sixth"),
    one("opencode", "World"),
  ];
  await using screen = await render(
    <SharedTooltipProvider>{view({ list, expanded: false })}</SharedTooltipProvider>,
  );
  const header = screen.getByRole("button", { name: /Limits/ });
  await userEvent.hover(header);
  await expect
    .poll(cardText)
    .toBe(
      "Usage limits Session Weekly WO World Plus 40% 3d 0h WF Wolf Plus 40% 3d 0h РА Работа Plus 40% 3d 0h РЫ Работы Plus 40% 3d 0h 1 !!! Plus 40% 3d 0h 2 ??? Plus 40% 3d 0h WO World Plus 40% 3d 0h",
    );
  await expect
    .element(header)
    .toHaveAccessibleDescription(
      /^Codex · World · Plus, Weekly: 40% left · resets in 3d 0h; .*; OpenCode · World · Plus, Weekly: 40% left · resets in 3d 0h$/,
    );
});

it("drops a removed hub account whose key another provider shares", async () => {
  await page.viewport(800, 600);
  const checkedAt = inHours(-0.1);
  const account = (driver: string, used: number, id = "shared") => ({
    id,
    driver: ProviderDriverKind.make(driver),
    email: "lee@example.com",
    usageLimits: { checkedAt, windows: [limit("weekly", "weekly", "Weekly", used, 72)] },
  });
  const show = (accounts: ReturnType<typeof account>[]) => (
    <SharedTooltipProvider>
      <div style={{ width: 256 }}>
        <SidebarLimitsView
          presentations={
            new Map([
              [
                EnvironmentId.make("primary"),
                {
                  entry: { target: { label: "Local" } },
                  serverConfig: {
                    providers: [],
                    usageLimitSources: [{ id: "hub", label: "Hub", accounts }],
                  },
                },
              ],
            ]) as never
          }
          now={now}
          expanded={false}
          openProviders={[]}
          onToggle={() => {}}
          onToggleProvider={() => {}}
          onOpen={() => {}}
        />
      </div>
    </SharedTooltipProvider>
  );
  const [claude, codex, muse] = [
    account("claudeAgent", 10),
    account("codex", 90),
    account("muse", 30, "other"),
  ];
  await using screen = await render(show([claude!, codex!, muse!]));
  await userEvent.hover(screen.getByRole("button", { name: /Limits/ }));
  const rows = () => document.querySelectorAll("[data-limits-card] [data-limit-facts]");
  await expect.poll(() => rows().length).toBe(3);
  await screen.rerender(show([muse!, claude!]));
  await expect.poll(cardText).toMatch(/70%.*90%/);
  expect(rows()).toHaveLength(2);
  await screen.rerender(show([muse!, codex!]));
  await expect.poll(cardText).toMatch(/70%.*10%/);
  expect(rows()).toHaveLength(2);
});

function Stateful({ start = false }) {
  const [expanded, setExpanded] = useState(start);
  const [open, setOpen] = useState<readonly string[]>([]);
  return view({
    expanded,
    open,
    onToggle: () => setExpanded(!expanded),
    onToggleProvider: () => setOpen(open.length > 0 ? [] : ["claudeAgent"]),
  });
}

it("slides the list and a provider open and shut, and turns round when clicked half way", async () => {
  await using screen = await render(<Stateful />);
  const header = screen.getByRole("button", { name: /Limits/ });
  const codex = screen.getByRole("button", { name: /^Codex/ });
  const claude = screen.getByRole("button", { name: /^Claude/ });
  const height = () => screen.getByTestId("limits").element().getBoundingClientRect().height;
  const closed = height();

  (header.element() as HTMLElement).click();
  await expect.poll(() => motions(panel())).toEqual([["grid-template-rows", 160]]);
  await expect.element(codex).toBeInTheDocument();
  await expect.poll(() => motions(panel())).toEqual([]);
  const opened = height();
  expect(opened).toBeGreaterThan(closed + 100);

  await userEvent.click(claude);
  await expect.element(screen.getByRole("button", { name: /^Work/ })).toBeVisible();
  await expect.poll(height).toBeGreaterThan(opened + 60);
  await userEvent.click(claude);
  await expect.poll(height).toBe(opened);
  await expect.element(screen.getByRole("button", { name: /^Work/ })).not.toBeInTheDocument();

  const list = panel()!;
  (header.element() as HTMLElement).click();
  await expect.poll(() => motions(list)).toEqual([["grid-template-rows", 110]]);
  for (const animation of list.getAnimations()) animation.pause();
  (header.element() as HTMLElement).click();
  await expect.poll(height).toBe(opened);
  // The same list came back, rather than a new one starting over.
  expect(panel()).toBe(list);

  await userEvent.click(header);
  await expect.element(codex).not.toBeInTheDocument();
  await expect.poll(height).toBe(closed);
});

it("moves only the figures and rings that changed, and none when the list opens", async () => {
  const codex = (session: number) =>
    profile("codex", "Studio", "ChatGPT Business Subscription", [
      limit("primary", "session", "Session", session, 3.2),
      limit("secondary", "weekly", "Weekly", 4, 94),
    ]);
  await using screen = await render(view({ list: [codex(6)] }));
  const row = screen.getByRole("button", { name: /^Codex/ });
  const figure = (text: string) =>
    [...row.element().querySelectorAll("span")].find((span) => span.textContent === text);
  const arc = () => row.element().querySelectorAll("circle")[1];
  expect(motions(figure("94%"))).toEqual([]);
  expect(motions(arc())).toEqual([]);
  await screen.rerender(view({ list: [codex(40)] }));
  expect(motions(figure("60%"))).toEqual([
    ["opacity", 150],
    ["translate", 150],
  ]);
  expect(motions(arc())).toEqual([["stroke-dasharray", 300]]);
  expect(motions(figure("96%"))).toEqual([]);
});

it("makes room at once for a provider opened while the list is still opening", async () => {
  await using screen = await render(<Stateful />);
  (screen.getByRole("button", { name: /Limits/ }).element() as HTMLElement).click();
  await expect.poll(() => motions(panel())).toHaveLength(1);
  const [opening] = panel()!.getAnimations();
  opening!.pause();
  opening!.currentTime = 159;
  const before = panel()!.getBoundingClientRect().height;
  (screen.getByRole("button", { name: /^Claude/ }).element() as HTMLElement).click();
  const nested = () => panel()!.querySelector("[data-slot=collapsible-panel]");
  await expect.poll(() => motions(nested())).toHaveLength(1);
  for (const animation of nested()!.getAnimations()) animation.finish();
  await expect.poll(() => nested()!.getBoundingClientRect().height).toBeGreaterThan(60);
  expect(panel()!.getBoundingClientRect().height).toBeGreaterThan(before + 60);
});

it("keeps Tab out of a list that is closing", async () => {
  await using screen = await render(<Stateful start />);
  const header = screen.getByRole("button", { name: /Limits/ });
  await userEvent.click(header);
  await expect.poll(() => motions(panel())).toHaveLength(1);
  const list = panel()!;
  for (const animation of list.getAnimations()) animation.pause();
  await userEvent.keyboard("{Tab}");
  expect(list.isConnected).toBe(true);
  expect(list.contains(document.activeElement)).toBe(false);
});

it("glides a ring to and from empty, and holds still when only the wording or account changes", async () => {
  const settings = getClientSettings();
  using stack = new DisposableStack();
  stack.defer(() => __setClientSettingsForTests(settings));
  __setClientSettingsForTests({ ...settings, usageLimitsShowUsed: false });
  const codex = (name: string, session: number) =>
    view({
      list: [
        profile("codex", name, "Plus", [limit("primary", "session", "Session", session, 3.2)]),
      ],
    });
  await using screen = await render(codex("Studio", 85));
  const row = () => screen.getByRole("button", { name: /^Codex/ }).element();
  const moving = () =>
    [...row().querySelectorAll("circle, span")].flatMap((element) =>
      motions(element).map(([property]) => property),
    );
  const settle = () => {
    for (const animation of document.getAnimations()) animation.finish();
  };
  await screen.rerender(codex("Studio", 100));
  expect(moving()).toEqual(expect.arrayContaining(["stroke-dasharray", "opacity", "translate"]));
  settle();
  expect(getComputedStyle(row().querySelectorAll("circle")[1]!).opacity).toBe("0");
  await screen.rerender(codex("Studio", 85));
  expect(moving()).toContain("stroke-dasharray");
  settle();

  __setClientSettingsForTests({ ...settings, usageLimitsShowUsed: true });
  await screen.rerender(codex("Studio", 85));
  await expect.poll(() => row().textContent).toContain("85%");
  expect(moving()).toEqual([]);
  await screen.rerender(codex("Other", 20));
  await expect.poll(() => row().textContent).toContain("20%");
  expect(moving()).toEqual([]);
});

it("switches at once with reduced motion", async () => {
  await using stack = new AsyncDisposableStack();
  const reduce = (value: string) =>
    cdp().send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value }],
    });
  await reduce("reduce");
  stack.defer(() => reduce("").then(() => {}));
  await using screen = await render(<Stateful />);
  const header = screen.getByRole("button", { name: /Limits/ });
  const started: string[] = [];
  const note = (event: TransitionEvent) => started.push(event.propertyName);
  document.addEventListener("transitionrun", note);
  stack.defer(() => document.removeEventListener("transitionrun", note));
  await userEvent.click(header);
  await userEvent.click(screen.getByRole("button", { name: /^Claude/ }));
  await expect.element(screen.getByRole("button", { name: /^Work/ })).toBeVisible();
  await userEvent.click(header);
  await expect.poll(panel).toBeNull();
  expect(started).toEqual([]);
});

it("counts a spent week as no session, and a passed reset as full", async () => {
  const list = [
    profile("claudeAgent", "Spent", "Claude Team Subscription", [
      limit("five_hour", "session", "Session", 0, 2),
      limit("seven_day", "weekly", "Weekly", 100, 24),
    ]),
    profile("claudeAgent", "Fresh", "Claude Team Subscription", [
      limit("five_hour", "session", "Session", 90, -0.05),
      limit("seven_day", "weekly", "Weekly", 0, 24),
    ]),
  ];
  await using screen = await render(view({ list, open: ["claudeAgent"] }));
  expect(labels(screen.getByRole("listitem").getByRole("button").elements())).toEqual([
    "Claude · average of 2 profiles, Session: 50% left, Weekly: 50% left, 1 low",
    "Spent · Team, Session: 0% left · resets in 1d 0h, Weekly: 0% left · resets in 1d 0h",
    "Fresh · Team, Session: 100% left, Weekly: 100% left · resets in 1d 0h",
  ]);
});

it("collapses to one ring per provider and hides without any limits", async () => {
  await using screen = await render(view({ expanded: false }));
  expect(screen.getByRole("listitem").elements()).toHaveLength(0);
  const header = screen.getByRole("button", { name: /Limits/ });
  await expect.element(header).toHaveAttribute("aria-expanded", "false");
  await expect
    .element(header)
    .toHaveAccessibleName(
      "Limits Claude: 67% left, 1 low; Codex: 94% left; Antigravity: 5% left, 1 low",
    );
  // Claude's ring looks fine, so a dot flags the profile it hides. Antigravity's ring is red itself.
  expect(alerts(header.element())).toEqual(["critical", null, null]);
  await page.screenshot({
    element: screen.getByTestId("limits"),
    path: "__screenshots__/sidebar-limits-collapsed.png",
  });
  await screen.rerender(view({ expanded: false, list: [] }));
  expect(screen.getByRole("button", { name: /Limits/ }).elements()).toHaveLength(0);
});

it("flags a low profile on the closed ring too", async () => {
  const claude = (name: string, used: number) =>
    profile("claudeAgent", name, "Claude Team Subscription", [
      limit("five_hour", "session", "Session", used),
    ]);
  await using screen = await render(
    view({ expanded: false, list: [claude("Work", 0), claude("Personal", 85)] }),
  );
  expect(alerts(screen.getByRole("button", { name: /Limits/ }).element())).toEqual(["low"]);
});

it("keeps the title and every figure readable in a narrow sidebar", async () => {
  const six = ["claudeAgent", "codex", "antigravity", "cursor", "opencode", "muse"].map((driver) =>
    profile(driver, "Work", "Plan", [limit("weekly", "weekly", "Weekly", 40, 100)]),
  );
  await using screen = await render(view({ expanded: false, list: six }));
  const header = screen.getByRole("button", { name: /Limits/ });
  const title = () => header.element().firstElementChild as HTMLElement;
  const fits = (element: HTMLElement) => element.scrollWidth <= element.clientWidth;
  for (const { width, shown, more } of [
    { width: 256, shown: 4, more: "+2" },
    { width: 208, shown: 2, more: "+4" },
  ]) {
    await screen.rerender(view({ expanded: false, list: six, width }));
    expect(rings(header.element())).toHaveLength(shown);
    await expect.element(header.getByText(more)).toBeVisible();
    expect(fits(title())).toBe(true);
    expect(fits(header.element() as HTMLElement)).toBe(true);
  }
  await screen.rerender(view({ width: 208, open: ["claudeAgent"] }));
  const rows = screen.getByRole("listitem").getByRole("button").elements();
  expect(rows).toHaveLength(5);
  for (const row of rows) {
    for (const text of row.querySelectorAll<HTMLElement>(".truncate")) {
      expect(fits(text), text.textContent ?? "").toBe(true);
    }
  }
  const long = [
    profile("opencode", "Work", "OpenCode Go", [
      limit("go_rolling", "session", "Go session", 10, 3),
      limit("go_weekly", "weekly", "Go weekly", 10, 90),
      limit("go_monthly", "monthly", "Go monthly", 100),
    ]),
    profile("cursor", "A profile with quite a long name", "Pro", [
      limit("autoPercentUsed", "monthly", "Cursor Models", 10),
      limit("apiPercentUsed", "monthly", "Other Models", 100),
    ]),
  ];
  for (const width of [256, 208]) {
    await screen.rerender(view({ width, list: long }));
    const facts = [
      ...screen.getByTestId("limits").element().querySelectorAll<HTMLElement>("[data-limit-facts]"),
    ];
    expect(facts.map((line) => line.textContent)).toEqual([
      "Work · Go monthly 0%",
      "A profile with quite a long name · Cursor Models 90% · Other Models 0%",
    ]);
    // Only the long name may be cut. A cut limit would hide its percentage.
    const cut = facts.flatMap((line) =>
      [...line.querySelectorAll<HTMLElement>("*")].filter(
        (part) => part.scrollWidth > Math.ceil(part.getBoundingClientRect().width) + 1,
      ),
    );
    expect(cut.every((part) => part.textContent?.startsWith("A profile"))).toBe(true);
    for (const line of facts) expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth);
  }
  await page.screenshot({
    element: screen.getByTestId("limits"),
    path: "__screenshots__/sidebar-limits-narrow.png",
  });
});

it("tells apart profiles that share a name and never shows an e-mail address", async () => {
  const windows = [limit("primary", "session", "Session", 0)];
  const checkedAt = inHours(-0.1);
  const codex = (email: string, id: string, displayName = "Codex") => ({
    ...profile("codex", "Codex", "ChatGPT Plus Subscription", windows),
    displayName,
    instanceId: ProviderInstanceId.make(id),
    auth: { status: "authenticated" as const, email, label: "ChatGPT Plus Subscription" },
  });
  const proxied = (id: string) => ({
    id,
    driver: ProviderDriverKind.make("codex"),
    usageLimits: { checkedAt, windows },
  });
  const serverConfig = {
    providers: [
      codex("lee@example.com", "codex"),
      codex("alice@example.com", "codex_2"),
      codex("alan@example.com", "codex_3"),
      codex("kim@example.com", "codex_4", "kim@example.com"),
      codex("sam@example.com", "codex_5", "Codex (AE) 1"),
    ],
    usageLimitSources: [
      {
        id: "hub",
        label: "alice@example.com",
        accounts: [proxied("codex-alice@example.org.json"), proxied("codex-alan@example.org.json")],
      },
    ],
  };
  await using screen = await render(
    <SidebarLimitsView
      presentations={
        new Map([
          [EnvironmentId.make("primary"), { entry: { target: { label: "Local" } }, serverConfig }],
        ]) as never
      }
      now={now}
      expanded
      openProviders={["codex"]}
      onToggle={() => {}}
      onToggleProvider={() => {}}
      onOpen={() => {}}
    />,
  );
  const profiles = screen.getByRole("list", { name: "Codex" }).getByRole("button");
  expect(labels(profiles.elements()).map((label) => label?.split(/ · |, /)[0])).toEqual([
    "Codex (LE)",
    "Codex (AE) 2",
    "Codex (AE) 3",
    "KE",
    "Codex (AE) 1",
    "CE 1",
    "CE 2",
  ]);
  expect(document.body.innerHTML).not.toContain("@example");
});

it("reads the clock as UTC, remembers what is open and opens the Limits page", async () => {
  using _clock = { [Symbol.dispose]: () => void vi.useRealTimers() };
  vi.setSystemTime(now);
  localStorage.clear();
  saveUsagePagePreferences({ metric: "cost", windowDays: 7 });
  const presentations = new Map([
    [
      EnvironmentId.make("primary"),
      { entry: { target: { label: "Local" } }, serverConfig: { providers } },
    ],
  ]);
  const history = createMemoryHistory({ initialEntries: ["/"] });
  const show = () => {
    const root = createRootRoute({
      component: () => (
        <SidebarProvider>
          <div className="w-64">
            <SidebarLimitsPanel presentations={presentations} />
            <Outlet />
          </div>
        </SidebarProvider>
      ),
    });
    const router = createRouter({
      routeTree: root.addChildren([
        createRoute({ getParentRoute: () => root, path: "/" }),
        createRoute({ getParentRoute: () => root, path: "/usage" }),
      ]),
      history,
    });
    return render(<RouterProvider router={router as never} />, { router: false });
  };
  {
    await using screen = await show();
    await screen.getByRole("button", { name: /Limits/ }).click();
    await screen.getByRole("button", { name: /^Claude/ }).click();
    await expect.element(screen.getByRole("button", { name: /^Personal/ })).toBeVisible();
  }
  await using screen = await show();
  const personal = screen.getByRole("button", { name: /^Personal/ });
  // Off by the machine's own UTC offset when the minute is read as local time.
  await expect
    .element(personal)
    .toHaveAccessibleName(/^Personal · Team, Session: 82% left · resets in 3h 0m,/);
  await personal.click();
  await expect.poll(() => history.location.pathname).toBe("/usage");
  expect(readUsagePagePreferences()).toEqual({ metric: "limits", windowDays: 7 });
});
