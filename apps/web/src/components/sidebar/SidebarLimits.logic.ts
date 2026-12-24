import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import {
  collectLimitPools,
  displayLimitWindows,
  type LimitAccount,
  type LimitPool,
  type LimitPoolWindow,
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
  /** Whether it covers named models only, such as Claude's Fable allowance. */
  readonly someModels: boolean;
}

interface LimitFigures {
  readonly session: LimitCell | null;
  readonly weekly: LimitCell | null;
  /** Limits outside the two columns that need showing, such as one model's allowance. */
  readonly extras: readonly LimitCell[];
  /** The shared limit that runs out first. The ring shows it. */
  readonly tightest: LimitCell;
  /** Every limit, the two columns first. */
  readonly all: readonly LimitCell[];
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
  readonly staleProfiles: number;
  /** Set only when no profile has a recent reading. */
  readonly staleMs: number | null;
}

export const LEVEL_RANK: Record<LimitLevel, number> = { ok: 0, low: 1, critical: 2 };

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

/** Antigravity sells separate quotas for Gemini and for other models: "gemini-5h", "3p-5h". */
function quotaFamily(driver: LimitAccount["driver"], { id }: LimitCell["window"]): string {
  return driver === "antigravity" ? id.replace(/-[^-]+$/, "") : "";
}

function limitFigures(
  driver: LimitAccount["driver"],
  windows: ReadonlyArray<ServerProviderUsageWindow | LimitPoolWindow>,
  now: number,
): LimitFigures | null {
  const cells = windows.map((window): LimitCell => {
    // A pool rounds what is left by itself, so deriving it from "used" can be one off.
    const remaining = "members" in window ? window.remainingPercent : remainingPercent(window);
    const countdown = resetCountdown(window, now);
    const readings = "members" in window ? window.members.map((member) => member.window) : [window];
    return {
      window,
      someModels:
        !windowLimitsModel(window, null) || readings.some(({ modelIds }) => modelIds !== undefined),
      remaining,
      level: limitLevel(remaining),
      resetsInMs: countdown?.kind === "in" ? countdown.ms : null,
    };
  });
  const [main] = cells;
  if (!main) return null;
  // Limits that stop every model. Cursor and "other" windows each cover only some of them.
  const shared = cells.filter(
    ({ window }) =>
      driver !== "cursor" &&
      window.kind !== "other" &&
      windowLimitsModel(window, null) &&
      quotaFamily(driver, window) === quotaFamily(driver, main.window),
  );
  const session = shared.find((cell) => cell.window.kind === "session") ?? null;
  const weekly = shared.find((cell) => cell.window.kind === "weekly") ?? null;
  const tightest = (shared.length > 0 ? shared : cells).reduce((low, cell) =>
    cell.remaining < low.remaining ? cell : low,
  );
  const columns = [session, weekly].filter((cell) => cell !== null);
  return {
    session,
    weekly,
    tightest,
    all: [...columns, ...cells.filter((cell) => !columns.includes(cell))],
    extras: cells.filter(
      (cell) =>
        cell !== session &&
        cell !== weekly &&
        ((!session && !weekly) ||
          cell === tightest ||
          cell.level !== "ok" ||
          !windowLimitsModel(cell.window, null)),
    ),
  };
}

/** The windows of the account's plan that say something, each with a reading that still holds. */
function currentAccount(account: LimitAccount, now: number): LimitAccount {
  const { driver, limits } = account;
  let plan = planUsageWindows(driver, limits.windows);
  if (driver === "cursor") {
    // Its total repeats the two allowances, but only for an account that reports them.
    const shown = collectLimitPools([account], now).flatMap(displayLimitWindows);
    plan = shown.flatMap(({ id }) => plan.find((window) => window.id === id) ?? []);
  }
  // Claude's spend cap is for extra usage, so reaching it does not stop the subscription.
  const hasClaudePlan =
    driver === "claudeAgent" && plan.some(({ id }) => id === "five_hour" || id === "seven_day");
  const hasSession = plan.some(({ kind }) => kind === "session");
  const checkedAt = Date.parse(limits.checkedAt);
  // The sidebar's clock moves once a minute, so a new reading can be ahead of it.
  const latest = Math.max(now, checkedAt || 0);
  const windows = plan.flatMap((window) => {
    if (hasClaudePlan && window.id === "monthly_spend") return [];
    if (resetCountdown(window, latest)?.kind !== "now") return window;
    const current = { ...window, resetsAt: undefined };
    if (Date.parse(window.resetsAt ?? "") > checkedAt) {
      return { ...current, usedPercent: 0 };
    }
    // A partial update moves the whole account's read time, so this reading can be from before or
    // after its reset. Keep it, but do not let a spent week that may be over block the session.
    return hasSession && window.kind === "weekly" && window.usedPercent >= 100 ? [] : current;
  });
  return { ...account, limits: { ...limits, windows } };
}

function profileLimits(account: LimitAccount, pool: LimitPool, now: number): ProfileLimits | null {
  // The pool's own reading, so a session blocked by a spent week counts as empty here too.
  const figures = limitFigures(
    pool.driver,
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
    const figures = limitFigures(pool.driver, pool.windows, now);
    if (!figures || profiles.length === 0) return [];
    const ages = profiles.flatMap(({ staleMs }) => staleMs ?? []);
    return {
      ...figures,
      driver: pool.driver,
      profiles,
      level: worstLevel(profiles),
      lowProfiles: profiles.filter(({ level }) => level !== "ok").length,
      staleProfiles: ages.length,
      staleMs: ages.length === profiles.length ? Math.min(...ages) : null,
    };
  });
}

/** The row already names the provider, so "ChatGPT Business Subscription" reads "Business". */
export function shortPlan(plan: string | undefined): string | null {
  return plan?.replace(/^(chatgpt|claude) | (subscription|account)$/gi, "").trim() || null;
}
