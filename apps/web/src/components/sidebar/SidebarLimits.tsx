import { useAtomValue } from "@effect/atom-react";
import {
  normalizeProviderAccentColor,
  providerInstanceGlyphs,
  providerInstanceInitials,
  resolveProviderInstanceInitials,
} from "@t3tools/client-runtime/state/provider-instance-display";
import {
  collectLimitAccounts,
  type LimitAccount,
  usageLimitDisplayPercent,
} from "@t3tools/shared/usageLimits";
import { formatDuration, formatResetsIn } from "@t3tools/shared/usageLimitsCopy";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { part, plural, useGT, useMessages } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { type ComponentProps, memo, type ReactNode, useId, useRef, useState } from "react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { environmentPresentations } from "../../state/presentation";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { providerClients } from "../settings/providerDriverMeta";
import { redactedPlaceholder } from "../settings/RedactedSensitiveText";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { Collapsible, CollapsiblePanel } from "../ui/collapsible";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useSidebarMobile } from "../ui/sidebar";
import { barColor } from "../usage/UsageLimits";
import { accountInitials } from "../usage/UsageLimitsPooled";
import { readUsagePagePreferences, saveUsagePagePreferences } from "../usage/usagePagePreferences";
import {
  LEVEL_RANK,
  type LimitCell,
  type LimitLevel,
  type ProfileLimits,
  type ProviderLimits,
  providerLimits,
  shortPlan,
} from "./SidebarLimits.logic";

const EXPANDED_KEY = "t3code:sidebar:limits-expanded";
const OPEN_PROVIDERS_KEY = "t3code:sidebar:limits-open-providers";
const OpenProviders = Schema.Array(Schema.String);
const NO_OPEN_PROVIDERS: readonly string[] = [];
/** The closed header's rings, with room left for its title at the sidebar's narrowest. */
const MAX_RINGS = 4;
const MAX_RINGS_NARROW = 3;
/** More would not fit beside the sidebar in a small window. */
const MAX_CARD_PROFILES = 8;
/** The model picker's initials compare every pair of names, which is slow beyond this. */
const MAX_PICKER_INITIALS = 20;

type Presentations = Parameters<typeof collectLimitAccounts>[0];

const LEVEL_TEXT: Record<LimitLevel, string> = {
  ok: "text-sidebar-foreground",
  low: "text-warning-foreground",
  critical: "text-error-foreground",
};

function providerName(driver: LimitAccount["driver"]): string {
  return providerClients.get(driver)?.label ?? String(driver);
}

/** A plain address that is a word of its own, with nothing but brackets or commas around it. */
const PLAIN_ADDRESS = /(?<=^|[\s()<>",;])[^\s@()<>",;]+(?:@[^\s@()<>",;]+)+(?=$|[\s()<>",;])/g;

/**
 * Any label can hold an e-mail address, as proxy accounts' names do. It shows as initials.
 * Addresses can also hold quotes, comments and spaces. Where one of those ends is a guess, so then
 * the whole label shows as initials. "Lee @ Work" stays: its "@" stands alone, before no domain.
 */
function withoutEmail(label: string): string {
  if (!label.includes("@")) return label;
  const masked = label.replace(PLAIN_ADDRESS, accountInitials);
  const at = masked.indexOf("@");
  if (at < 0) return masked;
  const domain = masked.slice(at + 1);
  const attached = /\S@|@\S/.test(masked);
  if (!attached && !/[\p{L}\p{N}]\.\p{L}{2}/u.test(domain)) return masked;
  const words = domain.split(/[^\p{L}\p{N}.-]+/u).filter(Boolean);
  const host = words.find((word) => word.includes(".")) ?? words[0] ?? "";
  return accountInitials(`${/[\p{L}\p{N}]/u.exec(masked.slice(0, at))?.[0] ?? ""}@${host}`);
}

function planName({ plan }: LimitAccount): string | null {
  const short = shortPlan(plan);
  return short && withoutEmail(short);
}

function ownName({ displayName }: LimitAccount): string | null {
  return displayName && withoutEmail(displayName);
}

/** One name per profile. Those that share one add what differs: initials, machine or a number. */
function profileNames({ driver, profiles }: ProviderLimits): readonly string[] {
  const accounts = profiles.map(({ account }) => account);
  const initials = accounts.map(({ email }) => (email ? accountInitials(email) : null));
  const places = accounts.map(({ environments, sourceLabel }) => {
    const place = environments[0]?.label ?? sourceLabel;
    return place && withoutEmail(place);
  });
  const names = accounts.map(
    (account, index) => ownName(account) ?? initials[index] ?? providerName(driver),
  );
  const sharing = (all: readonly string[], name: string) =>
    all.flatMap((other, index) => (other === name ? index : []));
  const qualified = [initials, places].reduce<readonly string[]>(
    (all, qualifiers) =>
      all.map((name, index) => {
        const differs = new Set(sharing(all, name).map((other) => qualifiers[other])).size > 1;
        const qualifier = qualifiers[index];
        return differs && qualifier && qualifier !== name ? `${name} (${qualifier})` : name;
      }),
    names,
  );
  const taken = new Set(qualified);
  return qualified.map((name) => {
    if (sharing(qualified, name).length < 2) return name;
    let number = 1;
    while (taken.has(`${name} ${number}`)) number += 1;
    taken.add(`${name} ${number}`);
    return `${name} ${number}`;
  });
}

/** The letters on each profile's logo: the model picker's, unless two would be the same. */
function profileInitials({ driver, profiles }: ProviderLimits, names: readonly string[]) {
  const own = names.map(providerInstanceInitials);
  const entries = profiles.map(({ account }, index) => ({
    driverKind: driver,
    enabled: true,
    instanceId: account.key,
    displayName: names[index]!,
  }));
  const resolved = entries.map((entry, index) =>
    entries.length > MAX_PICKER_INITIALS ||
    own.indexOf(own[index]!) === own.lastIndexOf(own[index]!)
      ? own[index]!
      : resolveProviderInstanceInitials(entry, entries),
  );
  const taken = new Set(resolved);
  return resolved.map((initials, index) => {
    if (initials && resolved.indexOf(initials) === index) return initials;
    // Names that start alike usually differ at the end, so try the last letters first.
    const [first = "", ...rest] = providerInstanceGlyphs(
      names[index]!.replaceAll(/[^\p{L}\p{N}]/gu, "").toUpperCase(),
    );
    let free = rest
      .toReversed()
      .map((glyph) => `${first}${glyph}`)
      .find((pair) => !taken.has(pair));
    for (let number = first ? 2 : 1; !free; number += 1) {
      if (!taken.has(`${first}${number}`)) free = `${first}${number}`;
    }
    taken.add(free);
    return free;
  });
}

/** What a value was before its latest change. Undefined until it changes while on screen. */
function useChangedFrom<T extends string | number | null>(value: T): T | undefined {
  const [seen, setSeen] = useState<{ value: T; from?: T }>({ value });
  if (seen.value === value) return seen.from;
  setSeen({ value, from: seen.value });
  return seen.value;
}

function QuickPanel({ open, children }: { readonly open: boolean; readonly children: ReactNode }) {
  return (
    <Collapsible open={open}>
      {/* Tab must not land on a row that is about to go. */}
      <CollapsiblePanel speed="quick" inert={!open}>
        {children}
      </CollapsiblePanel>
    </Collapsible>
  );
}

const RADIUS = 10.5;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

function LimitRing({
  provider,
  showAlert = false,
  className,
}: {
  readonly provider: ProviderLimits;
  /** Marks a profile that is lower than the ring itself shows. */
  readonly showAlert?: boolean;
  readonly className?: string | undefined;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const { driver, tightest, profiles } = provider;
  const share = usageLimitDisplayPercent(tightest.remaining, showUsed) / 100;
  const accent = profiles.length === 1 ? profiles[0]?.account.accentColor : undefined;
  const brand = normalizeProviderAccentColor(accent) ?? barColor(driver);
  const alert =
    showAlert && LEVEL_RANK[provider.level] > LEVEL_RANK[tightest.level] ? provider.level : null;
  const newAlert = useChangedFrom(alert) !== undefined;
  return (
    <span
      aria-hidden
      className={cn("relative inline-flex size-6 shrink-0 items-center justify-center", className)}
    >
      <svg viewBox="0 0 24 24" className="absolute inset-0 size-full -rotate-90">
        <circle
          cx="12"
          cy="12"
          r={RADIUS}
          fill="none"
          strokeWidth="2"
          className="stroke-sidebar-foreground/12"
        />
        <circle
          // Switching between used and left is no change in usage, so the arc does not glide.
          key={showUsed ? "used" : "left"}
          cx="12"
          cy="12"
          r={RADIUS}
          fill="none"
          strokeWidth="2"
          strokeLinecap="round"
          stroke={tightest.level === "critical" ? "var(--color-error)" : brand}
          strokeDasharray={`${share * CIRCUMFERENCE} ${CIRCUMFERENCE}`}
          className={cn(
            "transition-[stroke-dasharray,opacity] duration-300 ease-out motion-reduce:transition-none",
            // An empty arc's round cap would still draw a dot.
            share <= 0 && "opacity-0",
          )}
        />
      </svg>
      <ProviderInstanceIcon
        driverKind={driver}
        displayName={providerName(driver)}
        iconClassName="size-3"
      />
      {alert ? (
        <span
          data-limit-alert={alert}
          className={cn(
            "absolute -top-1 -right-1 size-1.5 rounded-full",
            alert === "critical" ? "bg-error" : "bg-warning",
            newAlert &&
              "transition-transform duration-200 ease-out starting:scale-0 motion-reduce:transition-none",
          )}
        />
      ) : null}
    </span>
  );
}

function LimitFigure({
  cell,
  inCard = false,
  note,
}: {
  readonly cell: LimitCell | null;
  readonly inCard?: boolean;
  /** Replaces the reset time, which an average does not have. */
  readonly note?: string | undefined;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const m = useMessages();
  // Tracked as what is left, so that switching between used and left moves nothing.
  const left = cell && usageLimitDisplayPercent(cell.remaining, false);
  const from = useChangedFrom(left);
  if (!cell || left === null) return <span aria-hidden />;
  return (
    <span className="flex flex-col items-end self-start tabular-nums">
      <span
        key={left}
        className={cn(
          "text-xs font-semibold",
          inCard && cell.level === "ok" ? "text-popover-foreground" : LEVEL_TEXT[cell.level],
          typeof from === "number" &&
            "transition-[opacity,translate] duration-150 ease-out starting:opacity-0 motion-reduce:transition-none",
          typeof from === "number" &&
            (left < from !== showUsed ? "starting:-translate-y-1" : "starting:translate-y-1"),
        )}
      >
        {usageLimitDisplayPercent(cell.remaining, showUsed)}%
      </span>
      <span
        className={cn(
          "text-3xs whitespace-nowrap",
          inCard ? "text-muted-foreground" : "text-sidebar-muted-foreground",
        )}
      >
        {/* The space keeps figures level when only one of them has a reset. */}
        {note ?? (cell.resetsInMs === null ? "\u00a0" : formatDuration(cell.resetsInMs, m))}
      </span>
    </span>
  );
}

/** "Session: 82% left · resets in 3h 0m", one per limit, for screen readers. */
function useLimitLines(now: number) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const gt = useGT();
  const m = useMessages();
  return (cells: readonly (LimitCell | null)[]) =>
    cells
      .filter((cell) => cell !== null)
      .map((cell) => {
        const percent = usageLimitDisplayPercent(cell.remaining, showUsed);
        const label = withoutEmail(cell.window.label);
        const amount = showUsed
          ? gt`${{ label }}: ${{ percent }}% used`
          : gt`${{ label }}: ${{ percent }}% left`;
        const resets = formatResetsIn(cell.window, now, m);
        return resets ? `${amount} · ${resets}` : amount;
      });
}

interface Fact {
  readonly id: string;
  readonly text: string;
  readonly percent?: number;
  readonly level?: LimitLevel;
}

function limitFact(cell: LimitCell, showUsed: boolean): Fact {
  const percent = usageLimitDisplayPercent(cell.remaining, showUsed);
  return { id: cell.window.id, text: withoutEmail(cell.window.label), percent, level: cell.level };
}

/** Wraps, so that a limit's percentage is never cut off by the name before it. */
function LimitFacts({
  facts,
  className,
}: {
  readonly facts: readonly Fact[];
  readonly className: string;
}) {
  return (
    <span data-limit-facts className={cn("flex flex-wrap gap-x-0.5 text-3xs", className)}>
      {facts.map(({ id, text, percent, level }, index) => (
        <span key={id} className="flex max-w-full gap-x-0.5">
          <span
            className={cn("flex min-w-0 gap-x-0.5", level && level !== "ok" && LEVEL_TEXT[level])}
          >
            <bdi className="truncate">{text}</bdi>
            {percent === undefined ? null : <span> {percent}%</span>}
          </span>
          {index < facts.length - 1 ? <span> · </span> : null}
        </span>
      ))}
    </span>
  );
}

/** The provider's logo with the profile's initials in its own color, as in the model picker. */
function ProfileBadge({
  account,
  name,
  initials,
  className = "w-7",
  iconClassName,
}: {
  readonly account: LimitAccount;
  readonly name: string;
  readonly className?: string;
  readonly iconClassName?: string;
  /** Absent when the profile has no name of its own, so the logo alone says it all. */
  readonly initials: string | null;
}) {
  return (
    <span className={cn("flex shrink-0 justify-center", className)}>
      <ProviderInstanceIcon
        driverKind={account.driver}
        displayName={name}
        accentColor={account.accentColor}
        showBadge={initials !== null}
        badgeText={initials ?? undefined}
        {...(iconClassName ? { iconClassName } : {})}
        indicatorBackground="var(--popover)"
      />
    </span>
  );
}

function LimitMeter({
  cell,
  now,
  stale,
  driver,
}: {
  readonly cell: LimitCell;
  readonly now: number;
  readonly stale: boolean;
  readonly driver: LimitAccount["driver"];
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const gt = useGT();
  const m = useMessages();
  const { window, remaining, level } = cell;
  const percent = usageLimitDisplayPercent(remaining, showUsed);
  // A session or week starts with its first use. An old reading cannot say that is still to come.
  const untouched =
    !stale && window.usedPercent === 0 && (window.kind === "session" || window.kind === "weekly");
  const reset =
    formatResetsIn(window, now, m) ??
    (untouched ? gt({ context: "a usage limit's session or week" })`Not started` : null);
  return (
    <span className="flex flex-col gap-1">
      <span className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate">{withoutEmail(window.label)}</span>
        <span className="shrink-0 text-muted-foreground tabular-nums">
          <span
            className={cn(
              "font-semibold",
              level === "ok" ? "text-popover-foreground" : LEVEL_TEXT[level],
            )}
          >
            {percent}%
          </span>{" "}
          {showUsed ? gt`used` : gt`left`}
        </span>
      </span>
      <span className="h-1 overflow-hidden rounded-full bg-foreground/12">
        <span
          data-limit-meter={percent}
          className="block h-full rounded-full"
          style={{
            width: `${percent}%`,
            background: level === "critical" ? "var(--color-error)" : barColor(driver),
          }}
        />
      </span>
      {reset ? (
        <span className="text-3xs text-muted-foreground first-letter:uppercase">{reset}</span>
      ) : null}
    </span>
  );
}

const CARD_GRID = "grid grid-cols-[minmax(0,1fr)_2.75rem_2.75rem] items-center gap-x-2";

interface CardProfile {
  readonly profile: ProfileLimits;
  readonly name: string;
  /** Null for a provider's only profile when it has no name of its own. */
  readonly initials: string | null;
}

function cardProfiles(provider: ProviderLimits): readonly CardProfile[] {
  const [only] = provider.profiles;
  if (only && provider.profiles.length === 1) {
    const name = providerName(provider.driver);
    const own = ownName(only.account);
    if (!own || own === name) return [{ profile: only, name, initials: null }];
  }
  const names = profileNames(provider);
  const initials = profileInitials(provider, names);
  return provider.profiles.map((profile, index) => ({
    profile,
    name: names[index]!,
    initials: initials[index]!,
  }));
}

/**
 * A hover card. Its columns mean nothing read aloud, so screen readers get sentences instead.
 * They come from a label: tooltips are hidden and read through their trigger's description, which
 * takes in hidden content too.
 */
function LimitsCard({
  kind,
  spoken,
  className,
  children,
}: {
  readonly kind: "profile" | "provider" | "all";
  readonly spoken: readonly string[];
  readonly className: string;
  readonly children: ReactNode;
}) {
  return (
    <span
      role="img"
      aria-label={spoken.join("; ")}
      data-limits-card={kind}
      className={cn(
        "flex max-h-[calc(var(--available-height)-1rem)] flex-col overflow-y-auto overscroll-contain py-1",
        className,
      )}
    >
      {children}
    </span>
  );
}

/**
 * The account's e-mail address, scrambled and blurred until clicked, and again once its card closes.
 * RedactedSensitiveText has a tooltip of its own, which would take this card's place.
 */
function HiddenEmail({ email }: { readonly email: string }) {
  const [revealed, setRevealed] = useState(false);
  const pressedAt = useRef({ x: 0, y: 0 });
  // A closing card fades out first, and hovering it again brings back the same one.
  const [hideWithCard] = useState(() => (button: HTMLButtonElement | null) => {
    const card = button?.closest("[data-slot=tooltip-popup]");
    if (!card) return;
    const observer = new MutationObserver(() => setRevealed(false));
    observer.observe(card, { attributeFilter: ["data-closed"] });
    return () => observer.disconnect();
  });
  return (
    <button
      ref={hideWithCard}
      type="button"
      data-limits-email
      // The card is for the pointer only. The Usage page has this for keyboards and screen readers.
      tabIndex={-1}
      onMouseDown={(event) => {
        pressedAt.current = { x: event.clientX, y: event.clientY };
        if (!revealed) event.preventDefault();
      }}
      onClick={(event) => {
        // Dragging over the address to copy it also ends in a click.
        const { x, y } = pressedAt.current;
        if (revealed && Math.hypot(event.clientX - x, event.clientY - y) > 3) return;
        setRevealed(!revealed);
      }}
      className={cn(
        "cursor-pointer text-start font-mono text-3xs wrap-anywhere text-muted-foreground hover:text-popover-foreground",
        revealed ? "select-text" : "blur-xs select-none",
      )}
    >
      {revealed ? email : redactedPlaceholder(email)}
    </button>
  );
}

/** What hovering a profile shows: every limit with its bar and reset. */
function ProfileCard({
  profile,
  provider,
  now,
}: {
  readonly profile: ProfileLimits;
  readonly provider: ProviderLimits;
  readonly now: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const limitLines = useLimitLines(now);
  const { account, session, weekly, extras, all, staleMs } = profile;
  const { name, initials } = cardProfiles(provider).find((entry) => entry.profile === profile)!;
  const details = [initials === null ? null : providerName(account.driver), planName(account)];
  // The row's own name already says the others.
  const unsaid = all.filter(
    (cell) => cell !== session && cell !== weekly && !extras.includes(cell),
  );
  return (
    <LimitsCard kind="profile" spoken={limitLines(unsaid)} className="w-56 gap-2">
      <span className="flex items-center gap-3">
        {/* As tall as the lines beside it: three with an e-mail address, two without. */}
        <ProfileBadge
          account={account}
          name={name}
          initials={initials}
          className={account.email ? "w-9" : "w-7"}
          iconClassName={account.email ? "size-9" : "size-7"}
        />
        <span className="flex min-w-0 flex-col">
          <span dir="auto" className="line-clamp-2 font-medium">
            {name}
          </span>
          <span className="line-clamp-2 text-3xs text-muted-foreground">
            {details.filter(Boolean).join(" · ")}
          </span>
          {account.email ? <HiddenEmail key={account.email} email={account.email} /> : null}
        </span>
      </span>
      {all.map((cell) => (
        <LimitMeter
          key={cell.window.id}
          cell={cell}
          now={now}
          stale={staleMs !== null}
          driver={account.driver}
        />
      ))}
      {staleMs === null ? null : (
        <span className="text-3xs text-muted-foreground">
          {gt`${{ duration: formatDuration(staleMs, m) }} ago`}
        </span>
      )}
    </LimitsCard>
  );
}

/** Profiles side by side, for a provider or for all of them, with the provider's average. */
function ProfilesCard({
  kind,
  title,
  providers,
  average,
  now,
}: {
  readonly kind: "provider" | "all";
  readonly title: string;
  readonly providers: readonly ProviderLimits[];
  readonly average?: ProviderLimits;
  readonly now: number;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const gt = useGT();
  const m = useMessages();
  const limitLines = useLimitLines(now);
  const entries = providers.flatMap(cardProfiles);
  const shown = entries.slice(0, MAX_CARD_PROFILES);
  const hidden = entries.slice(MAX_CARD_PROFILES);
  const hiddenLow = hidden.filter(({ profile }) => profile.level !== "ok").length;
  const columns = providers.some(({ session, weekly }) => session || weekly);
  const ago = (staleMs: number) => gt`${{ duration: formatDuration(staleMs, m) }} ago`;
  const more = [
    ...(hidden.length > 0 ? [gt`+${{ count: hidden.length }} more`] : []),
    ...(hiddenLow > 0 ? [gt`${{ count: hiddenLow }} low`] : []),
  ].join(" · ");
  const spoken = shown.map(({ profile, name, initials }) => {
    const { account, all, staleMs } = profile;
    const provider = kind === "all" && initials !== null ? providerName(account.driver) : null;
    return [
      [provider, name, planName(account)].filter(Boolean).join(" · "),
      ...limitLines(all),
      ...(staleMs === null ? [] : [ago(staleMs)]),
    ].join(", ");
  });
  return (
    <LimitsCard kind={kind} spoken={more ? [...spoken, more] : spoken} className="w-64 gap-2.5">
      <span className={CARD_GRID}>
        <span className="truncate font-medium">{title}</span>
        {columns ? (
          <>
            <span className="text-end text-3xs text-muted-foreground">{gt`Session`}</span>
            <span className="text-end text-3xs text-muted-foreground">{gt`Weekly`}</span>
          </>
        ) : null}
      </span>
      {shown.map(({ profile, name, initials }) => {
        const { account, session, weekly, extras, staleMs } = profile;
        const plan = planName(account);
        return (
          <span
            // Hubs can give accounts of two providers the same key.
            key={`${account.driver}:${account.key}`}
            className={cn(CARD_GRID, staleMs !== null && "opacity-60")}
          >
            <span
              className={cn("flex min-w-0 items-center gap-2", !session && !weekly && "col-span-3")}
            >
              <ProfileBadge account={account} name={name} initials={initials} />
              <span className="flex min-w-0 flex-col">
                <span dir="auto" className="line-clamp-2 font-medium">
                  {name}
                </span>
                <LimitFacts
                  className="text-muted-foreground"
                  facts={[
                    ...(plan ? [{ id: "plan", text: plan }] : []),
                    ...extras.map((cell) => limitFact(cell, showUsed)),
                    ...(staleMs === null ? [] : [{ id: "age", text: ago(staleMs) }]),
                  ]}
                />
              </span>
            </span>
            {session || weekly ? (
              <>
                <LimitFigure cell={session} inCard />
                <LimitFigure cell={weekly} inCard />
              </>
            ) : null}
          </span>
        );
      })}
      {more ? <span className="text-3xs text-muted-foreground">{more}</span> : null}
      {average ? (
        <span className={cn(CARD_GRID, "border-t pt-2 text-muted-foreground")}>
          <span className={cn("flex min-w-0 flex-col", !columns && "col-span-3")}>
            {gt`Average`}
            <LimitFacts
              className="text-muted-foreground"
              // One model's average says little, and each profile above has its own.
              facts={average.extras
                .filter(({ someModels }) => !columns || !someModels)
                .map((cell) => limitFact(cell, showUsed))}
            />
          </span>
          {columns ? (
            <>
              <LimitFigure cell={average.session} inCard note="" />
              <LimitFigure cell={average.weekly} inCard note="" />
            </>
          ) : null}
        </span>
      ) : null}
    </LimitsCard>
  );
}

function LimitsRow({
  heading,
  lines,
  card,
  stale,
  icon,
  title,
  facts,
  session,
  weekly,
  note,
  ...buttonProps
}: {
  readonly heading: string;
  readonly lines: readonly string[];
  /** Shown on hover. It repeats what `heading` and `lines` already tell a screen reader. */
  readonly card: ReactNode;
  readonly stale: boolean;
  readonly icon: ReactNode;
  readonly title: ReactNode;
  readonly facts: readonly Fact[];
  readonly session: LimitCell | null;
  readonly weekly: LimitCell | null;
  readonly note?: string;
} & Pick<ComponentProps<"button">, "onClick" | "aria-expanded" | "aria-controls">) {
  return (
    <SharedTooltipTrigger
      render={
        <button
          {...buttonProps}
          type="button"
          aria-label={[heading, ...lines].join(", ")}
          className={cn(
            "grid w-full cursor-pointer grid-cols-[1.5rem_minmax(0,1fr)_2.75rem_2.75rem] items-center gap-x-2 rounded-md px-2 py-1.5 text-start outline-none @max-[14.5rem]:grid-cols-[minmax(0,1fr)_2.375rem_2.375rem] @max-[14.5rem]:gap-x-1 hover:bg-sidebar-row-hover active:bg-sidebar-foreground/12 focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-inset",
            stale && "opacity-60",
          )}
        />
      }
      side="right"
      align="start"
      // A card taller than the window scrolls, also without the shared tooltip.
      className="pointer-events-auto"
      label={card}
    >
      {icon}
      {/* A provider without either limit, such as Cursor, lists its own across the row. */}
      <span className={cn("flex min-w-0 flex-col ps-0.5", !session && !weekly && "col-span-3")}>
        <span className="flex min-w-0 items-center gap-1 text-xs font-medium text-sidebar-foreground">
          {title}
        </span>
        <LimitFacts facts={facts} className="text-sidebar-muted-foreground" />
      </span>
      {session || weekly ? (
        <>
          <LimitFigure cell={session} note={note} />
          <LimitFigure cell={weekly} note={note} />
        </>
      ) : null}
    </SharedTooltipTrigger>
  );
}

function ProfileRow({
  profile,
  name,
  provider,
  now,
  onOpen,
}: {
  readonly profile: ProfileLimits;
  readonly name: string;
  readonly provider: ProviderLimits;
  readonly now: number;
  readonly onOpen: () => void;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const gt = useGT();
  const m = useMessages();
  const limitLines = useLimitLines(now);
  const { account, session, weekly, extras, staleMs } = profile;
  // The provider's only profile stands for the provider too.
  const alone = provider.profiles.length === 1;
  const plan = planName(account);
  const age = staleMs === null ? null : gt`${{ duration: formatDuration(staleMs, m) }} ago`;
  const title = alone ? providerName(provider.driver) : name;
  const own = alone ? ownName(account) : null;
  const lead = own === title ? null : own;
  const limits = extras.map((cell) => limitFact(cell, showUsed));
  // The line has room for two facts, and the tooltip has them all. An old reading matters most.
  const facts = age
    ? [!alone && plan ? { id: "plan", text: plan } : null, { id: "age", text: age }]
    : [
        lead ? { id: "name", text: lead } : null,
        plan && !(lead && limits.length > 0) ? { id: "plan", text: plan } : null,
        ...limits,
      ];
  return (
    <LimitsRow
      heading={[title, lead, plan].filter(Boolean).join(" · ")}
      lines={[...limitLines([session, weekly, ...extras]), ...(age ? [age] : [])]}
      card={
        <ProfileCard
          key={`${account.driver}:${account.key}`}
          profile={profile}
          provider={provider}
          now={now}
        />
      }
      stale={staleMs !== null}
      onClick={onOpen}
      icon={
        alone ? (
          <LimitRing provider={provider} className="@max-[14.5rem]:hidden" />
        ) : (
          <span
            aria-hidden
            className="-my-1.5 w-px justify-self-center self-stretch bg-sidebar-border @max-[14.5rem]:hidden"
          />
        )
      }
      title={
        <span dir="auto" className="truncate">
          {title}
        </span>
      }
      facts={facts.filter((fact) => fact !== null)}
      session={session}
      weekly={weekly}
    />
  );
}

function ProviderGroup({
  provider,
  now,
  open,
  onToggle,
  onOpen,
}: {
  readonly provider: ProviderLimits;
  readonly now: number;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly onOpen: () => void;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const gt = useGT();
  const m = useMessages();
  const listId = useId();
  const limitLines = useLimitLines(now);
  const { profiles, lowProfiles, level, staleProfiles, staleMs, session, weekly } = provider;
  const names = profileNames(provider);
  const [only] = profiles;
  if (only && profiles.length === 1) {
    return (
      <li className="list-none">
        <ProfileRow
          key={only.account.key}
          profile={only}
          name={names[0]!}
          provider={provider}
          now={now}
          onOpen={onOpen}
        />
      </li>
    );
  }
  const name = providerName(provider.driver);
  const count = gt`${plural(
    { count: profiles.length },
    {
      one: part`${{ count: profiles.length }} profile`,
      other: part`${{ count: profiles.length }} profiles`,
    },
  )}`;
  const low = lowProfiles > 0 ? gt`${{ count: lowProfiles }} low` : null;
  const old =
    staleMs !== null
      ? gt`${{ duration: formatDuration(staleMs, m) }} ago`
      : staleProfiles > 0
        ? gt`${{ count: staleProfiles }} out of date`
        : null;
  const average = gt({ context: "short for average, under a percentage" })`avg`;
  return (
    <li className="list-none">
      <LimitsRow
        heading={gt`${{ name }} · average of ${{ count }}`}
        lines={[
          ...limitLines([session, weekly, ...provider.extras]),
          ...[low, old].filter((line) => line !== null),
        ]}
        card={
          <ProfilesCard
            // The next card would otherwise open scrolled as far as this one.
            key={provider.driver}
            kind="provider"
            title={name}
            providers={[provider]}
            average={provider}
            now={now}
          />
        }
        stale={staleMs !== null}
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        icon={<LimitRing provider={provider} className="@max-[14.5rem]:hidden" />}
        title={
          <>
            <span className="truncate">{name}</span>
            <ChevronDownIcon
              aria-hidden
              className={cn(
                "size-3 shrink-0 text-sidebar-muted-foreground transition-transform motion-reduce:transition-none",
                !open && "-rotate-90",
              )}
            />
          </>
        }
        facts={[
          { id: "count", text: count },
          ...(low ? [{ id: "low", text: low, level }] : old ? [{ id: "age", text: old }] : []),
          ...(session || weekly ? [] : provider.extras.map((cell) => limitFact(cell, showUsed))),
        ]}
        session={session}
        weekly={weekly}
        note={average}
      />
      <QuickPanel open={open}>
        <ul id={listId} aria-label={name} className="flex flex-col @max-[14.5rem]:ps-1">
          {profiles.map((profile, index) => (
            <li key={profile.account.key} className="list-none">
              <ProfileRow
                profile={profile}
                name={names[index]!}
                provider={provider}
                now={now}
                onOpen={onOpen}
              />
            </li>
          ))}
        </ul>
      </QuickPanel>
    </li>
  );
}

/** The closed header: a ring per provider, and the same figures in words for screen readers. */
function CollapsedLimits({ providers }: { readonly providers: readonly ProviderLimits[] }) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const gt = useGT();
  const total = providers.length;
  // "+N" takes a ring's place, so it never stands for a single provider that would have fitted.
  const narrow = total > MAX_RINGS_NARROW ? MAX_RINGS_NARROW - 1 : total;
  const wide = Math.min(total, MAX_RINGS);
  const summary = providers.map(({ driver, tightest, lowProfiles }) => {
    const label = providerName(driver);
    const percent = usageLimitDisplayPercent(tightest.remaining, showUsed);
    const amount = showUsed
      ? gt`${{ label }}: ${{ percent }}% used`
      : gt`${{ label }}: ${{ percent }}% left`;
    return lowProfiles > 0 ? `${amount}, ${gt`${{ count: lowProfiles }} low`}` : amount;
  });
  return (
    <span className="flex shrink-0 items-center gap-1.5 transition-opacity duration-110 ease-out starting:opacity-0 motion-reduce:transition-none">
      <span className="sr-only">{summary.join("; ")}</span>
      {providers.slice(0, wide).map((provider, index) => (
        <LimitRing
          // Another account's reading is not a change in usage either.
          key={`${provider.driver}:${provider.profiles.length === 1 ? provider.profiles[0]!.account.key : ""}`}
          provider={provider}
          showAlert
          className={index >= narrow ? "@max-[14.5rem]:hidden" : undefined}
        />
      ))}
      {total > narrow ? (
        <span aria-hidden className="tabular-nums @min-[14.5rem]:hidden">
          +{total - narrow}
        </span>
      ) : null}
      {total > wide ? (
        <span aria-hidden className="tabular-nums @max-[14.5rem]:hidden">
          +{total - wide}
        </span>
      ) : null}
    </span>
  );
}

export function SidebarLimitsView({
  presentations,
  now,
  expanded,
  openProviders,
  onToggle,
  onToggleProvider,
  onOpen,
}: {
  readonly presentations: Presentations;
  readonly now: number;
  readonly expanded: boolean;
  readonly openProviders: readonly string[];
  readonly onToggle: () => void;
  readonly onToggleProvider: (driver: string) => void;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const listId = useId();
  const providers = providerLimits(collectLimitAccounts(presentations), now);
  if (providers.length === 0) return null;
  return (
    <section aria-label={gt`Usage limits`} className="@container -mb-1 flex flex-col">
      <SharedTooltipTrigger
        disabled={expanded}
        side="right"
        align="start"
        className="pointer-events-auto"
        label={
          <ProfilesCard
            key="all"
            kind="all"
            title={gt`Usage limits`}
            providers={providers}
            now={now}
          />
        }
        render={
          <CollapsibleSectionHeader
            expanded={expanded}
            aria-controls={expanded ? listId : undefined}
            onClick={onToggle}
            accessory={expanded ? undefined : <CollapsedLimits providers={providers} />}
          >
            {gt({ context: "sidebar section" })`Limits`}
          </CollapsibleSectionHeader>
        }
      />
      <QuickPanel open={expanded}>
        <div id={listId} className="max-h-[40vh] overflow-y-auto">
          <div
            aria-hidden
            className="grid grid-cols-[minmax(0,1fr)_2.75rem_2.75rem] gap-x-2 px-2 text-end text-3xs text-sidebar-muted-foreground @max-[14.5rem]:grid-cols-[minmax(0,1fr)_2.375rem_2.375rem] @max-[14.5rem]:gap-x-1"
          >
            <span />
            <span>{gt`Session`}</span>
            <span>{gt`Weekly`}</span>
          </div>
          <ul className="flex flex-col">
            {providers.map((provider) => (
              <ProviderGroup
                key={provider.driver}
                provider={provider}
                now={now}
                open={openProviders.includes(provider.driver)}
                onToggle={() => onToggleProvider(provider.driver)}
                onOpen={onOpen}
              />
            ))}
          </ul>
        </div>
      </QuickPanel>
    </section>
  );
}

export function SidebarLimitsPanel({ presentations }: { readonly presentations: Presentations }) {
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const [expanded, setExpanded] = useLocalStorage(EXPANDED_KEY, false, Schema.Boolean);
  const [openProviders, setOpenProviders] = useLocalStorage(
    OPEN_PROVIDERS_KEY,
    NO_OPEN_PROVIDERS,
    OpenProviders,
  );
  return (
    <SidebarLimitsView
      presentations={presentations}
      now={now}
      expanded={expanded}
      openProviders={openProviders}
      onToggle={() => setExpanded((value) => !value)}
      onToggleProvider={(driver) =>
        setOpenProviders((open) =>
          open.includes(driver) ? open.filter((other) => other !== driver) : [...open, driver],
        )
      }
      onOpen={() => {
        if (isMobile) setOpenMobile(false);
        saveUsagePagePreferences({ ...readUsagePagePreferences(), metric: "limits" });
        void navigate({ to: "/usage" });
      }}
    />
  );
}

export const SidebarLimits = memo(function SidebarLimits() {
  return (
    <SidebarLimitsPanel
      presentations={useAtomValue(environmentPresentations.presentationsWithProvidersAtom)}
    />
  );
});
