import { useAtomValue } from "@effect/atom-react";
import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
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
import { type ComponentProps, memo, type ReactNode, useId } from "react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { environmentPresentations } from "../../state/presentation";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { providerClients } from "../settings/providerDriverMeta";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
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

type Presentations = Parameters<typeof collectLimitAccounts>[0];

const LEVEL_TEXT: Record<LimitLevel, string> = {
  ok: "text-sidebar-foreground",
  low: "text-warning-foreground",
  critical: "text-error-foreground",
};

function providerName(driver: LimitAccount["driver"]): string {
  return providerClients.get(driver)?.label ?? String(driver);
}

/** Any label can hold an e-mail address, as proxy accounts' names do. It shows as initials. */
function withoutEmail(label: string): string {
  return label.replace(/[^\s@]+@[^\s@]+/g, accountInitials);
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
        {share > 0 ? (
          <circle
            cx="12"
            cy="12"
            r={RADIUS}
            fill="none"
            strokeWidth="2"
            strokeLinecap="round"
            stroke={tightest.level === "critical" ? "var(--color-error)" : brand}
            strokeDasharray={`${share * CIRCUMFERENCE} ${CIRCUMFERENCE}`}
          />
        ) : null}
      </svg>
      <ProviderInstanceIcon
        driverKind={driver}
        displayName={providerName(driver)}
        iconClassName="size-3"
      />
      {showAlert && LEVEL_RANK[provider.level] > LEVEL_RANK[tightest.level] ? (
        <span
          data-limit-alert={provider.level}
          className={cn(
            "absolute -top-1 -right-1 size-1.5 rounded-full",
            provider.level === "critical" ? "bg-error" : "bg-warning",
          )}
        />
      ) : null}
    </span>
  );
}

function LimitFigure({
  cell,
  note,
}: {
  readonly cell: LimitCell | null;
  /** Replaces the reset time, which an average does not have. */
  readonly note?: string | undefined;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const m = useMessages();
  if (!cell) return <span aria-hidden />;
  return (
    <span className="flex flex-col items-end self-start tabular-nums">
      <span className={cn("text-xs font-semibold", LEVEL_TEXT[cell.level])}>
        {usageLimitDisplayPercent(cell.remaining, showUsed)}%
      </span>
      <span className="text-3xs whitespace-nowrap text-sidebar-muted-foreground">
        {/* The space keeps figures level when only one of them has a reset. */}
        {note ?? (cell.resetsInMs === null ? "\u00a0" : formatDuration(cell.resetsInMs, m))}
      </span>
    </span>
  );
}

/** "Session: 82% left · resets in 3h 0m", one per limit, for the tooltip and screen readers. */
function useLimitLines(now: number) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const gt = useGT();
  const m = useMessages();
  return ({ session, weekly, extras }: Pick<ProfileLimits, "session" | "weekly" | "extras">) =>
    [session, weekly, ...extras]
      .filter((cell) => cell !== null)
      .map((cell) => {
        const percent = usageLimitDisplayPercent(cell.remaining, showUsed);
        const label = cell.window.label;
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
  return { id: cell.window.id, text: cell.window.label, percent, level: cell.level };
}

function LimitsRow({
  heading,
  lines,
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
            "grid w-full cursor-pointer grid-cols-[1.5rem_minmax(0,1fr)_2.75rem_2.75rem] items-center gap-x-2 rounded-md px-2 py-1.5 text-start outline-none @max-[14.5rem]:grid-cols-[minmax(0,1fr)_2.375rem_2.375rem] @max-[14.5rem]:gap-x-1 hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-inset",
            stale && "opacity-60",
          )}
        />
      }
      side="right"
      label={
        <span className="flex flex-col gap-0.5 tabular-nums">
          <span className="font-medium">{heading}</span>
          {lines.map((line) => (
            <span key={line} className="text-muted-foreground">
              {line}
            </span>
          ))}
        </span>
      }
    >
      {icon}
      {/* A provider without either limit, such as Cursor, lists its own across the row. */}
      <span className={cn("flex min-w-0 flex-col ps-0.5", !session && !weekly && "col-span-3")}>
        <span className="flex min-w-0 items-center gap-1 text-xs font-medium text-sidebar-foreground">
          {title}
        </span>
        {/* Wraps, so that a limit's percentage is never cut off by the name before it. */}
        <span
          data-limit-facts
          className="flex flex-wrap gap-x-0.5 text-3xs text-sidebar-muted-foreground"
        >
          {facts.map(({ id, text, percent, level }, index) => (
            <span key={id} className="flex max-w-full gap-x-0.5">
              <span
                className={cn(
                  "flex min-w-0 gap-x-0.5",
                  level && level !== "ok" && LEVEL_TEXT[level],
                )}
              >
                <bdi className="truncate">{text}</bdi>
                {percent === undefined ? null : <span> {percent}%</span>}
              </span>
              {index < facts.length - 1 ? <span> · </span> : null}
            </span>
          ))}
        </span>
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
  /** Set when this is the provider's only profile, so one row stands for both. */
  readonly provider?: ProviderLimits;
  readonly now: number;
  readonly onOpen: () => void;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const gt = useGT();
  const m = useMessages();
  const limitLines = useLimitLines(now);
  const { account, session, weekly, extras, staleMs } = profile;
  const plan = shortPlan(account.plan);
  const age = staleMs === null ? null : gt`${{ duration: formatDuration(staleMs, m) }} ago`;
  const title = provider ? providerName(provider.driver) : name;
  const own = provider ? ownName(account) : null;
  const lead = own === title ? null : own;
  const limits = extras.map((cell) => limitFact(cell, showUsed));
  // The line has room for two facts, and the tooltip has them all. An old reading matters most.
  const facts = age
    ? [!provider && plan ? { id: "plan", text: plan } : null, { id: "age", text: age }]
    : [
        lead ? { id: "name", text: lead } : null,
        plan && !(lead && limits.length > 0) ? { id: "plan", text: plan } : null,
        ...limits,
      ];
  return (
    <LimitsRow
      heading={[title, lead, plan].filter(Boolean).join(" · ")}
      lines={[...limitLines(profile), ...(age ? [age] : [])]}
      stale={staleMs !== null}
      onClick={onOpen}
      icon={
        provider ? (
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
        <ProfileRow profile={only} name={names[0]!} provider={provider} now={now} onOpen={onOpen} />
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
        lines={[...limitLines(provider), ...[low, old].filter((line) => line !== null)]}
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
                "size-3 shrink-0 text-sidebar-muted-foreground transition-transform",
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
      {open ? (
        <ul id={listId} aria-label={name} className="flex flex-col @max-[14.5rem]:ps-1">
          {profiles.map((profile, index) => (
            <li key={profile.account.key} className="list-none">
              <ProfileRow profile={profile} name={names[index]!} now={now} onOpen={onOpen} />
            </li>
          ))}
        </ul>
      ) : null}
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
    <span className="flex shrink-0 items-center gap-1.5">
      <span className="sr-only">{summary.join("; ")}</span>
      {providers.slice(0, wide).map((provider, index) => (
        <LimitRing
          key={provider.driver}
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
      <CollapsibleSectionHeader
        expanded={expanded}
        aria-controls={expanded ? listId : undefined}
        onClick={onToggle}
        accessory={expanded ? undefined : <CollapsedLimits providers={providers} />}
      >
        {gt({ context: "sidebar section" })`Limits`}
      </CollapsibleSectionHeader>
      {expanded ? (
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
      ) : null}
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
