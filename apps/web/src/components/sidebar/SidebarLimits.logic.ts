import type { ServerProviderUsageWindow } from "@t3tools/contracts";
import {
  collectLimitPools,
  type LimitAccount,
  type LimitPool,
  planUsageWindows,
  remainingPercent,
  resetCountdown,
  windowLimitsModel,
} from "@t3tools/shared/usageLimits";

const LOW_PERCENT = 25;
const CRITICAL_PERCENT = 10;
/** The server re-reads limits every few minutes, so an hour means the account stopped answering. */
const STALE_MS = 60 * 60_000;

export type LimitLevel = "ok" | "low" | "critical";

export interface LimitCell {
  readonly window: ServerProviderUsageWindow;
  readonly remaining: number;
  readonly level: LimitLevel;
  readonly resetsInMs: number | null;
}

interface LimitFigures {
  readonly session: LimitCell | null;
  readonly weekly: LimitCell | null;
  /** Limits outside the two columns: one model's allowance, or a second quota running low. */
  readonly extras: readonly LimitCell[];
  /** The account-wide limit that runs out first. The ring shows it. */
  readonly tightest: LimitCell;
}

export interface ProfileLimits extends LimitFigures {
  readonly account: LimitAccount;
  /** The worst of every limit, including one model's allowance. */
  readonly level: LimitLevel;
  readonly staleMs: number | null;
}

export interface ProviderLimits extends LimitFigures {
  readonly driver: LimitAccount["driver"];
  readonly profiles: readonly ProfileLimits[];
  /** The worst profile's level, which the average can hide. */
  readonly level: LimitLevel;
  readonly lowProfiles: number;
  /** Set only when no profile has a recent reading. */
  readonly staleMs: number | null;
}

const LEVEL_RANK: Record<LimitLevel, number> = { ok: 0, low: 1, critical: 2 };

function limitLevel(remaining: number): LimitLevel {
  if (remaining <= CRITICAL_PERCENT) return "critical";
  return remaining <= LOW_PERCENT ? "low" : "ok";
}

function worstLevel(items: ReadonlyArray<{ readonly level: LimitLevel }>): LimitLevel {
  return items.reduce<LimitLevel>(
    (worst, { level }) => (LEVEL_RANK[level] > LEVEL_RANK[worst] ? level : worst),
    "ok",
  );
}

function limitFigures(
  windows: readonly ServerProviderUsageWindow[],
  now: number,
): LimitFigures | null {
  const cells = windows.map((window): LimitCell => {
    const remaining = remainingPercent(window);
    const countdown = resetCountdown(window, now);
    return {
      window,
      remaining,
      level: limitLevel(remaining),
      resetsInMs: countdown?.kind === "in" ? countdown.ms : null,
    };
  });
  const accountWide = cells.filter((cell) => windowLimitsModel(cell.window, null));
  const session = accountWide.find((cell) => cell.window.kind === "session") ?? null;
  const weekly =
    accountWide.find((cell) => cell.window.kind === "weekly") ??
    accountWide.find((cell) => cell !== session) ??
    null;
  const main = [session, weekly].filter((cell) => cell !== null);
  const [first, ...rest] = main.length > 0 ? main : cells;
  if (!first) return null;
  return {
    session,
    weekly,
    extras: cells.filter(
      (cell) =>
        cell !== session &&
        cell !== weekly &&
        (!windowLimitsModel(cell.window, null) || cell.level !== "ok"),
    ),
    tightest: rest.reduce((low, cell) => (cell.remaining < low.remaining ? cell : low), first),
  };
}

/** Drops quotas outside the plan, and refills a window whose reset passed after the last read. */
function currentAccount(account: LimitAccount, now: number): LimitAccount {
  const windows = planUsageWindows(account.driver, account.limits.windows).map((window) =>
    resetCountdown(window, now)?.kind === "now"
      ? { ...window, usedPercent: 0, resetsAt: undefined }
      : window,
  );
  return { ...account, limits: { ...account.limits, windows } };
}

function profileLimits(account: LimitAccount, pool: LimitPool, now: number): ProfileLimits | null {
  // The pool's own reading, so a session blocked by a spent week counts as empty here too.
  const figures = limitFigures(
    pool.windows.flatMap(
      (window) => window.members.find((member) => member.account === account)?.window ?? [],
    ),
    now,
  );
  if (!figures) return null;
  const { session, weekly, extras } = figures;
  const checkedAgo = now - Date.parse(account.limits.checkedAt);
  return {
    ...figures,
    account,
    level: worstLevel([session, weekly, ...extras].filter((cell) => cell !== null)),
    staleMs: checkedAgo > STALE_MS ? checkedAgo : null,
  };
}

/**
 * One entry per provider, with the average of its profiles. The average is the Usage page's own:
 * a bigger plan counts for more when every plan's size is known.
 */
export function providerLimits(
  accounts: readonly LimitAccount[],
  now: number,
): readonly ProviderLimits[] {
  const current = accounts.map((account) => currentAccount(account, now));
  return collectLimitPools(current, now).flatMap((pool) => {
    // Pools sort accounts by reset time. Names that swap places are hard to scan, so keep ours.
    const profiles = current
      .filter((account) => account.driver === pool.driver)
      .flatMap((account) => profileLimits(account, pool, now) ?? []);
    const figures = limitFigures(pool.windows, now);
    if (!figures || profiles.length === 0) return [];
    const ages = profiles.flatMap(({ staleMs }) => staleMs ?? []);
    return {
      ...figures,
      driver: pool.driver,
      profiles,
      level: worstLevel(profiles),
      lowProfiles: profiles.filter(({ level }) => level !== "ok").length,
      staleMs: ages.length === profiles.length ? Math.min(...ages) : null,
    };
  });
}

/** The row already names the provider, so "ChatGPT Business Subscription" reads "Business". */
export function shortPlan(plan: string | undefined): string | null {
  return plan?.replace(/^(chatgpt|claude) | (subscription|account)$/gi, "").trim() || null;
}
