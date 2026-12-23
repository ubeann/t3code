import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageWindow,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { SidebarLimitsView } from "./SidebarLimits";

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
    instanceId: ProviderInstanceId.make(`${driver}_${name.toLowerCase()}`),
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

function view({
  expanded = true,
  open = [] as readonly string[],
  list = providers,
  onOpen = vi.fn(),
  onToggleProvider = vi.fn(),
}) {
  return (
    <div className="dark w-64 bg-sidebar p-2" data-testid="limits">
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
        onToggle={() => {}}
        onToggleProvider={onToggleProvider}
        onOpen={onOpen}
      />
    </div>
  );
}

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
    rows.elements().map((row) => row.querySelector(".truncate.text-3xs")?.textContent),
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
  expect(header.element().querySelectorAll("svg circle:first-child")).toHaveLength(3);
  await page.screenshot({
    element: screen.getByTestId("limits"),
    path: "__screenshots__/sidebar-limits-collapsed.png",
  });
  await screen.rerender(view({ expanded: false, list: [] }));
  expect(screen.getByRole("button", { name: /Limits/ }).elements()).toHaveLength(0);
});
