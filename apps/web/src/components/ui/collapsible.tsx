import { Collapsible as CollapsiblePrimitive } from "@base-ui/react/collapsible";

import { cn } from "~/lib/utils";

function Collapsible({ ...props }: CollapsiblePrimitive.Root.Props) {
  return <CollapsiblePrimitive.Root data-slot="collapsible" {...props} />;
}

function CollapsibleTrigger({ className, ...props }: CollapsiblePrimitive.Trigger.Props) {
  return (
    <CollapsiblePrimitive.Trigger
      className={cn("cursor-pointer", className)}
      data-slot="collapsible-trigger"
      {...props}
    />
  );
}

function CollapsiblePanel({
  className,
  animate = true,
  speed = "default",
  children,
  ...props
}: CollapsiblePrimitive.Panel.Props & {
  animate?: boolean;
  /**
   * `quick` is for panels people open many times a day. It leaves faster than it arrives, and
   * follows content that grows while it moves, such as a quick panel inside it.
   */
  speed?: "default" | "quick";
}) {
  return (
    <CollapsiblePrimitive.Panel
      className={cn(
        speed === "default" && "overflow-hidden",
        animate &&
          speed === "default" &&
          "h-(--collapsible-panel-height) transition-[height] duration-200 motion-reduce:transition-none data-ending-style:h-0 data-starting-style:h-0 data-open:data-ending-style:[height:var(--collapsible-panel-height)]",
        animate &&
          speed === "quick" &&
          "grid grid-rows-[1fr] transition-[grid-template-rows] duration-160 ease-drawer motion-reduce:transition-none data-ending-style:grid-rows-[0fr] data-ending-style:duration-110 data-starting-style:grid-rows-[0fr] data-open:data-ending-style:grid-rows-[1fr]",
        className,
      )}
      data-slot="collapsible-panel"
      {...props}
    >
      {speed === "quick" ? (
        <div className="min-h-0 min-w-0 overflow-clip">{children}</div>
      ) : (
        children
      )}
    </CollapsiblePrimitive.Panel>
  );
}

export {
  Collapsible,
  CollapsibleTrigger,
  CollapsiblePanel,
  CollapsiblePanel as CollapsibleContent,
};
