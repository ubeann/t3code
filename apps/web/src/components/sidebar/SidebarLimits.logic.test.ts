import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type {
  ServerProviderUsageLimits,
  ServerProviderUsageWindow,
} from "@t3tools/contracts/providerUsageLimits";
import { applyUsageLimitsUpdate } from "@t3tools/provider-core/server/usageLimits";
import type { LimitAccount } from "@t3tools/shared/usageLimits";
import { describe, expect, it } from "vite-plus/test";

import { providerLimits } from "./SidebarLimits.logic";

const now = Date.parse("2026-01-01T12:00:00.000Z");
const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();

function limit(
  id: string,
  kind: ServerProviderUsageWindow["kind"],
  usedPercent: number,
  resetsAt?: string,
): ServerProviderUsageWindow {
  return { id, kind, label: id, usedPercent, ...(resetsAt ? { resetsAt } : {}) };
}

let accounts = 0;
function account(
  driver: string,
  windows: readonly ServerProviderUsageWindow[],
  limits: Partial<ServerProviderUsageLimits> = {},
): LimitAccount {
  accounts += 1;
  return {
    key: `account-${accounts}`,
    driver: ProviderDriverKind.make(driver),
    displayName: `Account ${accounts}`,
    email: undefined,
    plan: undefined,
    accentColor: undefined,
    environments: [{ environmentId: EnvironmentId.make("primary"), label: "Local" }],
    sourceLabel: null,
    redeem: null,
    limits: { checkedAt: at(-1), windows: [...windows], ...limits },
  };
}

function read(...list: readonly LimitAccount[]) {
  const [provider, ...others] = providerLimits(list, now);
  expect(others).toEqual([]);
  if (!provider) throw new Error("Expected one provider");
  const { session, weekly, tightest, extras, level } = provider;
  return {
    session: session?.remaining ?? null,
    weekly: weekly?.remaining ?? null,
    ring: tightest.remaining,
    extras: extras.map((cell) => [cell.window.id, cell.remaining]),
    level,
  };
}

describe("which limit goes where", () => {
  it("keeps Cursor's two monthly allowances out of the Weekly column", () => {
    const cursor = account("cursor", [
      limit("totalPercentUsed", "monthly", 50),
      limit("apiPercentUsed", "monthly", 80),
      limit("autoPercentUsed", "monthly", 10),
    ]);
    expect(read(cursor)).toEqual({
      session: null,
      weekly: null,
      ring: 20,
      extras: [
        ["autoPercentUsed", 90],
        ["apiPercentUsed", 20],
      ],
      level: "low",
    });
  });

  it("keeps a Cursor account that reports only a total next to one that reports both", () => {
    const both = account("cursor", [
      limit("totalPercentUsed", "monthly", 5),
      limit("autoPercentUsed", "monthly", 0),
      limit("apiPercentUsed", "monthly", 10),
    ]);
    const total = account("cursor", [limit("totalPercentUsed", "monthly", 100)]);
    expect(read(both, total)).toMatchObject({ ring: 0, level: "critical" });
    const [cursor] = providerLimits([both, total], now);
    expect(cursor?.profiles.map(({ tightest }) => tightest.remaining)).toEqual([90, 0]);
  });

  it("does not show Antigravity's second quota as Gemini's", () => {
    const antigravity = account("antigravity", [
      limit("3p-5h", "session", 95),
      limit("3p-weekly", "weekly", 40),
      limit("gemini-5h", "session", 30),
    ]);
    expect(read(antigravity)).toEqual({
      session: 70,
      weekly: null,
      ring: 70,
      extras: [["3p-5h", 5]],
      level: "critical",
    });
  });

  it("puts a spent monthly plan limit on the ring and names it", () => {
    const openCode = account("opencode", [
      limit("go_rolling", "session", 10),
      limit("go_weekly", "weekly", 10),
      limit("go_monthly", "monthly", 100),
      limit("budget_team", "other", 20),
    ]);
    expect(read(openCode)).toEqual({
      session: 90,
      weekly: 90,
      ring: 0,
      extras: [["go_monthly", 0]],
      level: "critical",
    });
  });

  it("shows a monthly-only plan instead of dropping it", () => {
    expect(read(account("codex", [limit("primary", "monthly", 40)]))).toMatchObject({
      session: null,
      weekly: null,
      ring: 60,
      extras: [["monthly", 60]],
    });
  });

  it("does not call Claude low because its extra-usage cap is spent", () => {
    const claude = account("claudeAgent", [
      limit("five_hour", "session", 10),
      limit("seven_day", "weekly", 20),
      limit("monthly_spend", "monthly", 100),
    ]);
    expect(read(claude)).toMatchObject({ ring: 80, extras: [], level: "ok" });
  });
});

describe("numbers", () => {
  it("rounds an average the way the Usage page does", () => {
    const codex = (used: number) => account("codex", [limit("primary", "session", used)]);
    expect(read(codex(0), codex(1)).session).toBe(100);
  });

  it("refills a window only when it reset after its last reading", () => {
    const claude = (used: number, resetsAt: string) =>
      account("claudeAgent", [limit("five_hour", "session", used, resetsAt)], {
        checkedAt: at(-10),
      });
    expect(read(claude(84, at(-5))).session).toBe(100);
    expect(read(claude(84, at(-10))).session).toBe(16);
  });

  it("keeps the newer reading when the server's partial update has an older reset", () => {
    const limits = applyUsageLimitsUpdate({
      previous: { checkedAt: at(-60), windows: [limit("five_hour", "session", 20, at(-3))] },
      update: { windows: [limit("five_hour", "session", 84)] },
      checkedAt: at(-1),
    });
    expect(limits?.windows[0]?.resetsAt).toBe(at(-3));
    expect(read(account("claudeAgent", limits!.windows, limits)).session).toBe(16);
  });

  it("does not let a week that may be over block a fresh session", () => {
    const limits = applyUsageLimitsUpdate({
      previous: {
        checkedAt: at(-60),
        windows: [
          limit("five_hour", "session", 40, at(-10)),
          limit("seven_day", "weekly", 100, at(-3)),
        ],
      },
      update: { windows: [limit("five_hour", "session", 10, at(180))] },
      checkedAt: at(-1),
    });
    expect(read(account("claudeAgent", limits!.windows, limits))).toEqual({
      session: 90,
      weekly: null,
      ring: 90,
      extras: [],
      level: "ok",
    });
    // The same within the minute of the reset, while the sidebar's clock still reads 12:00.
    const sameMinute = account(
      "claudeAgent",
      [limit("five_hour", "session", 10, at(180)), limit("seven_day", "weekly", 100, at(20 / 60))],
      { checkedAt: at(40 / 60) },
    );
    expect(read(sameMinute)).toMatchObject({ session: 90, weekly: null });
    // A spent week that is still running does block it.
    const spent = account("claudeAgent", [
      limit("five_hour", "session", 10, at(180)),
      limit("seven_day", "weekly", 100, at(600)),
    ]);
    expect(read(spent)).toMatchObject({ session: 0, weekly: 0 });
  });

  it("counts profiles without a recent reading, and has an age only when all are old", () => {
    const claude = (minutes: number) =>
      account("claudeAgent", [limit("five_hour", "session", 0)], { checkedAt: at(minutes) });
    expect(providerLimits([claude(-1), claude(-300)], now)[0]).toMatchObject({
      staleProfiles: 1,
      staleMs: null,
    });
    expect(providerLimits([claude(-120), claude(-300)], now)[0]).toMatchObject({
      staleProfiles: 2,
      staleMs: 120 * 60_000,
    });
  });
});
