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
import { type ComponentProps, Fragment, memo, type ReactNode, useId } from "react";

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
import {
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
const MAX_COLLAPSED_RINGS = 6;

const LEVEL_TEXT: Record<LimitLevel, string> = {
  ok: "text-sidebar-foreground",
  low: "text-warning-foreground",
  critical: "text-error-foreground",
};

function providerName(driver: LimitAccount["driver"]): string {
  return providerClients.get(driver)?.label ?? String(driver);
}

/** The profile's own name. Without one, the e-mail's initials keep two accounts apart. */
function profileName({ displayName, email, driver }: LimitAccount): string {
  return displayName ?? (email ? accountInitials(email) : providerName(driver));
}

const RADIUS = 10.5;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

function LimitRing({
  provider,
  showAlert = false,
}: {
  readonly provider: ProviderLimits;
  /** Marks a profile that is nearly out when the ring itself does not show it. */
  readonly showAlert?: boolean;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const { driver, tightest, profiles } = provider;
  const share = usageLimitDisplayPercent(tightest.remaining, showUsed) / 100;
  const accent = profiles.length === 1 ? profiles[0]?.account.accentColor : undefined;
  const brand = normalizeProviderAccentColor(accent) ?? barColor(driver);
  return (
    <span aria-hidden className="relative inline-flex size-6 shrink-0 items-center justify-center">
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
      {showAlert && provider.level === "critical" && tightest.level !== "critical" ? (
        <span className="absolute -top-1 -right-1 size-1.5 rounded-full bg-error" />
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
  readonly note?: string;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const m = useMessages();
  if (!cell) return <span aria-hidden />;
  return (
    <span className="flex flex-col items-end tabular-nums">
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

function LimitsRow({
  heading,
  lines,
  stale,
  icon,
  title,
  subtitle,
  figures,
  ...buttonProps
}: {
  readonly heading: string;
  readonly lines: readonly string[];
  readonly stale: boolean;
  readonly icon: ReactNode;
  readonly title: ReactNode;
  readonly subtitle: ReactNode;
  readonly figures: ReactNode;
} & Pick<ComponentProps<"button">, "onClick" | "aria-expanded" | "aria-controls">) {
  return (
    <SharedTooltipTrigger
      render={
        <button
          {...buttonProps}
          type="button"
          aria-label={[heading, ...lines].join(", ")}
          className={cn(
            "grid w-full cursor-pointer grid-cols-[1.5rem_minmax(0,1fr)_2.75rem_2.75rem] items-center gap-x-2 rounded-md px-2 py-1.5 text-start outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-inset",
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
      <span className="flex min-w-0 flex-col ps-0.5">
        <span className="flex min-w-0 items-center gap-1 text-xs font-medium text-sidebar-foreground">
          {title}
        </span>
        <span className="truncate text-3xs text-sidebar-muted-foreground">{subtitle}</span>
      </span>
      {figures}
    </SharedTooltipTrigger>
  );
}

function ProfileRow({
  profile,
  provider,
  now,
  onOpen,
}: {
  readonly profile: ProfileLimits;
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
  const name = profileName(account);
  const plan = shortPlan(account.plan);
  const age = staleMs === null ? null : gt`${{ duration: formatDuration(staleMs, m) }} ago`;
  const title = provider ? providerName(provider.driver) : name;
  const ownName = provider && account.displayName !== title ? account.displayName : null;
  // The line has room for two facts, and the tooltip has them all. An old reading matters most.
  const facts: ReadonlyArray<{ readonly text: string | null; readonly level?: LimitLevel }> = age
    ? [{ text: provider ? null : plan }, { text: age }]
    : [
        { text: ownName ?? plan },
        ...extras.map((cell) => ({
          text: `${cell.window.label} ${usageLimitDisplayPercent(cell.remaining, showUsed)}%`,
          level: cell.level,
        })),
        { text: ownName && extras.length === 0 ? plan : null },
      ];
  const subtitle = facts.filter(({ text }) => text);
  return (
    <LimitsRow
      heading={[provider && title, provider ? ownName : name, plan].filter(Boolean).join(" · ")}
      lines={[...limitLines(profile), ...(age ? [age] : [])]}
      stale={staleMs !== null}
      onClick={onOpen}
      icon={
        provider ? (
          <LimitRing provider={provider} />
        ) : (
          <span
            aria-hidden
            className="-my-1.5 w-px justify-self-center self-stretch bg-sidebar-border"
          />
        )
      }
      title={
        <span dir="auto" className="truncate">
          {title}
        </span>
      }
      subtitle={subtitle.map(({ text, level }, index) => (
        <Fragment key={text}>
          {index > 0 ? " · " : null}
          <span className={cn(level && level !== "ok" && LEVEL_TEXT[level])}>{text}</span>
        </Fragment>
      ))}
      figures={
        <>
          <LimitFigure cell={session} />
          <LimitFigure cell={weekly} />
        </>
      }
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
  const gt = useGT();
  const m = useMessages();
  const listId = useId();
  const limitLines = useLimitLines(now);
  const { profiles, lowProfiles, level, staleMs } = provider;
  const [only] = profiles;
  if (only && profiles.length === 1) {
    return (
      <li className="list-none">
        <ProfileRow profile={only} provider={provider} now={now} onOpen={onOpen} />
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
  const age = staleMs === null ? null : gt`${{ duration: formatDuration(staleMs, m) }} ago`;
  const average = gt({ context: "short for average, under a percentage" })`avg`;
  return (
    <li className="list-none">
      <LimitsRow
        heading={gt`${{ name }} · average of ${{ count }}`}
        lines={[...limitLines(provider), ...[low, age].filter((line) => line !== null)]}
        stale={staleMs !== null}
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        icon={<LimitRing provider={provider} />}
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
        subtitle={
          <>
            {count}
            {low ? (
              <>
                {" · "}
                <span className={LEVEL_TEXT[level]}>{low}</span>
              </>
            ) : null}
          </>
        }
        figures={
          <>
            <LimitFigure cell={provider.session} note={average} />
            <LimitFigure cell={provider.weekly} note={average} />
          </>
        }
      />
      {open ? (
        <ul id={listId} aria-label={name} className="flex flex-col">
          {profiles.map((profile) => (
            <li key={profile.account.key} className="list-none">
              <ProfileRow profile={profile} now={now} onOpen={onOpen} />
            </li>
          ))}
        </ul>
      ) : null}
    </li>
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
  readonly presentations: Parameters<typeof collectLimitAccounts>[0];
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
  const hidden = providers.length - MAX_COLLAPSED_RINGS;
  return (
    <section aria-label={gt`Usage limits`} className="-mb-1 flex flex-col">
      <CollapsibleSectionHeader
        expanded={expanded}
        aria-controls={expanded ? listId : undefined}
        onClick={onToggle}
        accessory={
          expanded ? undefined : (
            <span className="flex items-center gap-2">
              {providers.slice(0, MAX_COLLAPSED_RINGS).map((provider) => (
                <LimitRing key={provider.driver} provider={provider} showAlert />
              ))}
              {hidden > 0 ? <span className="tabular-nums">+{hidden}</span> : null}
            </span>
          )
        }
      >
        {gt({ context: "sidebar section" })`Limits`}
      </CollapsibleSectionHeader>
      {expanded ? (
        <div id={listId} className="max-h-[40vh] overflow-y-auto">
          <div
            aria-hidden
            className="grid grid-cols-[minmax(0,1fr)_2.75rem_2.75rem] gap-x-2 px-2 text-end text-3xs text-sidebar-muted-foreground"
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

export const SidebarLimits = memo(function SidebarLimits() {
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const now = Date.parse(useNowMinute());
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
        void navigate({ to: "/usage" });
      }}
    />
  );
});
