import type * as React from "react";

import { cn } from "~/lib/utils";

const FIRST_STEP_KEYS = new Set(["Home", "PageDown", "ArrowLeft", "ArrowDown"]);

/**
 * Picks one of a few ordered steps. A native range input does the work under the drawing, so
 * keys, touch and screen readers behave as they do for any slider.
 */
function StepSlider({
  className,
  steps,
  value,
  valueText,
  onValueChange,
  disabled,
  ...props
}: Omit<React.ComponentProps<"input">, "value" | "type" | "min" | "max" | "step" | "onChange"> & {
  /** How many steps there are. */
  steps: number;
  /** The chosen step's index, or -1 when none is. */
  value: number;
  /** The chosen step's name, for screen readers. */
  valueText: string;
  onValueChange: (value: number) => void;
}) {
  const last = steps - 1;
  const at = (index: number) =>
    `calc(var(--thumb-slot) / 2 + (100% - var(--thumb-slot)) * ${index / last})`;
  return (
    <div
      className={cn(
        "relative h-7 shrink-0 overflow-hidden rounded-md bg-foreground/8 [--thumb-slot:--spacing(7)] has-focus-visible:inset-ring-2 has-focus-visible:inset-ring-ring has-disabled:opacity-64 forced-colors:border",
        className,
      )}
      data-slot="step-slider"
    >
      {Array.from({ length: steps }, (_, index) => (
        <span
          key={index}
          aria-hidden
          className="absolute inset-y-2.5 w-px bg-foreground/28"
          style={{ insetInlineStart: at(index) }}
        />
      ))}
      {value >= 0 ? (
        <span
          aria-hidden
          className="absolute inset-y-0 start-0 flex justify-end rounded-md bg-primary/55 p-0.75 transition-[width] duration-120 ease-out motion-reduce:transition-none forced-colors:bg-[Highlight]"
          style={{ width: `calc(${at(value)} + var(--thumb-slot) / 2)` }}
        >
          <span className="h-full w-5.5 rounded-sm bg-(--background) shadow-sm/10 dark:bg-foreground forced-colors:bg-[HighlightText]" />
        </span>
      ) : null}
      <input
        {...props}
        type="range"
        min={0}
        max={last}
        step={1}
        value={Math.max(0, value)}
        disabled={disabled}
        aria-valuetext={valueText}
        onChange={(event) => onValueChange(event.currentTarget.valueAsNumber)}
        // With no step chosen the input rests on the first one, so choosing that is no change to it.
        onClick={(event) => {
          if (value < 0) onValueChange(event.currentTarget.valueAsNumber);
        }}
        onKeyDown={(event) => {
          if (value >= 0 || !FIRST_STEP_KEYS.has(event.key)) return;
          event.preventDefault();
          onValueChange(0);
        }}
        className="absolute inset-0 m-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
      />
    </div>
  );
}

export { StepSlider };
