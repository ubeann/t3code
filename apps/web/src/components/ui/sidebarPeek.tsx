import { MAX_PANEL_ANIMATION_DURATION_MS } from "@t3tools/contracts/settings";
import { useEffect, useSyncExternalStore } from "react";

import { closeOpenPopups } from "~/components/ui/open-popups";
import { cn } from "~/lib/utils";
import { readOpenContextMenuPosition } from "~/localApi";

const OPEN_AFTER_MS = 100;
const OPEN_FROM_EDGE_AFTER_MS = 300;
const HIDE_AFTER_MS = 250;
/** The 200 ms of `PEEK_SHEET`, plus a few slow frames. */
export const PEEK_SLIDE_OUT_MS = 250;

/**
 * How a sheet moves and looks on either side. The panel animation setting is for docked panels.
 * The background is for themes whose panels are see-through: the page must not show under a sheet.
 */
export const PEEK_SHEET =
  "bg-sidebar duration-(--panel-animation-duration) ease-out [--panel-animation-duration:200ms] motion-reduce:[--panel-animation-duration:0ms]";
export const PEEK_SHEET_SHADOW = "shadow-lg/5";

const OPEN_POPUP_TRIGGER = '[aria-haspopup][aria-expanded="true"]';
const PRESSED_OR_TYPING = ":active, :is(input, textarea, [contenteditable]):focus";

/** `closing` is the slide out, or the wait until the docked sidebar's gap has widened under it. */
type SidebarPeekPhase = "idle" | "opening" | "shown" | "closing";

interface SidebarPeekOptions {
  /** The pointer is at a window edge that opens the sheet, after a longer rest than a trigger. */
  readonly isAtEdge?: (event: PointerEvent) => boolean;
  /** Something drawn over the sheet from outside it, such as a browser page. */
  readonly isOverSheet?: (target: Element) => boolean;
  /** A press or focus inside the sheet. */
  readonly onUse?: () => void;
}

/** Shows a collapsed sidebar as a sheet over the page while the mouse is on a trigger or on it. */
export function createSidebarPeek({ isAtEdge, isOverSheet, onUse }: SidebarPeekOptions = {}) {
  let phase: SidebarPeekPhase = "idle";
  // Only a pointer that comes from elsewhere opens the sheet. Collapsing can leave it on a
  // trigger, so it counts as there until it is seen elsewhere.
  let pointer: "trigger" | "edge" | "sheet" | "elsewhere" = "trigger";
  let sheet: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const triggers = new Set<HTMLElement>();
  const listeners = new Set<() => void>();

  const after = (delayMs: number, run: () => void) => {
    clearTimeout(timer);
    timer = setTimeout(run, delayMs);
  };
  const enter = (next: SidebarPeekPhase) => {
    clearTimeout(timer);
    if (phase === next) return;
    phase = next;
    for (const listener of listeners) listener();
  };
  const close = (durationMs: number) => {
    enter("closing");
    after(durationMs, () => enter("idle"));
  };

  const raisedContextMenu = () => {
    const position = readOpenContextMenuPosition();
    const box = sheet?.getBoundingClientRect();
    return position !== undefined && box && position.x >= box.left && position.x <= box.right;
  };
  const raisedPopup = () => Boolean(sheet?.querySelector(OPEN_POPUP_TRIGGER));
  const isHeld = () =>
    raisedPopup() || raisedContextMenu() || Boolean(sheet?.querySelector(PRESSED_OR_TYPING));

  const isInSheet = (target: Element) =>
    Boolean(sheet?.contains(target)) || Boolean(isOverSheet?.(target));

  const locate = (event: PointerEvent) => {
    const { target } = event;
    if (!(target instanceof Element)) return "elsewhere";
    if (isInSheet(target)) return "sheet";
    if (isAtEdge?.(event)) return "edge";
    for (const trigger of triggers) if (trigger.contains(target)) return "trigger";
    // A card or menu the sheet raised continues it, as do window controls lying over it.
    const continuesSheet =
      target.closest('[data-slot$="-popup"]') ??
      (phase === "shown" ? target.closest("[data-workspace-titlebar-controls]") : null);
    return continuesSheet ? pointer : "elsewhere";
  };

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getPhase: () => phase,
    sheetRef(node: HTMLElement | null) {
      sheet = node;
    },
    triggerRef(node: HTMLElement | null) {
      if (!node) return undefined;
      triggers.add(node);
      return () => {
        triggers.delete(node);
      };
    },
    connect(moveFocusOut: () => void, view: Window = window) {
      const { document } = view;
      const hide = () => {
        moveFocusOut();
        close(PEEK_SLIDE_OUT_MS);
      };
      // A hold must be gone for a whole wait: a menu's action may still be moving focus to a field.
      const hideOnceFree = (wasFree: boolean) =>
        after(HIDE_AFTER_MS, () => {
          const free = !isHeld();
          if (free && wasFree) hide();
          else hideOnceFree(free);
        });
      const movePointer = (to: typeof pointer, pressed: boolean) => {
        const from = pointer;
        if (from === to) return;
        pointer = to;
        if (phase === "shown") {
          if (to === "elsewhere") hideOnceFree(!isHeld());
          else clearTimeout(timer);
        } else if (phase === "opening") {
          enter("idle");
        } else if (from === "elsewhere" && (to === "trigger" || to === "edge") && !pressed) {
          if (phase === "closing") {
            enter("shown");
          } else {
            enter("opening");
            after(to === "edge" ? OPEN_FROM_EDGE_AFTER_MS : OPEN_AFTER_MS, () => enter("shown"));
          }
        }
      };
      const onPointer = (event: PointerEvent) => {
        if (event.pointerType === "mouse") movePointer(locate(event), event.buttons !== 0);
      };
      const cancelOpening = () => {
        if (phase === "opening") enter("idle");
      };
      const reportUse = ({ target }: Event) => {
        if (phase === "shown" && target instanceof Element && isInSheet(target)) onUse?.();
      };
      const onPointerDown = (event: PointerEvent) => {
        cancelOpening();
        reportUse(event);
      };
      const onPointerLeave = (event: PointerEvent) => {
        if (event.pointerType === "mouse") movePointer("elsewhere", false);
      };
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
        if (phase !== "shown") return;
        event.preventDefault();
        hide();
      };
      const onBlur = () => {
        cancelOpening();
        if (phase !== "shown") return;
        // A native context menu takes the window's focus and hides the pointer from the page.
        if (raisedContextMenu()) return movePointer("elsewhere", false);
        if (raisedPopup()) closeOpenPopups();
        // A press on a browser page blurs the window first, and only then reaches this document.
        if (isOverSheet && pointer === "sheet") return after(HIDE_AFTER_MS, hide);
        hide();
      };

      const connection = new AbortController();
      const { signal } = connection;
      view.addEventListener("pointermove", onPointer, { capture: true, signal });
      view.addEventListener("pointerdown", onPointerDown, { capture: true, signal });
      // Scrolling beside the edge is not asking for the sheet.
      const onWheel = () => {
        if (pointer === "edge") cancelOpening();
      };
      view.addEventListener("wheel", onWheel, { capture: true, passive: true, signal });
      document.addEventListener("focusin", reportUse, { signal });
      // Also fires when the page moves under a still pointer.
      view.addEventListener("pointerover", onPointer, { capture: true, signal });
      document.documentElement.addEventListener("pointerleave", onPointerLeave, { signal });
      // Ahead of the window's own Escape handlers, such as stopping the run.
      document.addEventListener("keydown", onKeyDown, { signal });
      view.addEventListener("blur", onBlur, { signal });
      pointer = document.documentElement.matches(":hover") ? "trigger" : "elsewhere";
      enter("idle");
      return () => {
        connection.abort();
        if (phase === "shown") close(MAX_PANEL_ANIMATION_DURATION_MS);
        else enter("idle");
      };
    },
  };
}

export type SidebarPeek = ReturnType<typeof createSidebarPeek>;

const subscribeToNothing = () => () => {};

export function useSidebarPeekPhase(peek: SidebarPeek | undefined): SidebarPeekPhase {
  const getPhase = () => peek?.getPhase() ?? "idle";
  return useSyncExternalStore(peek?.subscribe ?? subscribeToNothing, getPhase, getPhase);
}

export function useSidebarPeekShown(peek: SidebarPeek): boolean {
  return useSidebarPeekPhase(peek) === "shown";
}

/** Connects `peek` while its sidebar is collapsed and styles the sidebar as the sheet. */
export function useSidebarPeek(
  peek: SidebarPeek | undefined,
  collapsed: boolean,
  moveFocusOut: () => void,
) {
  const phase = useSidebarPeekPhase(peek);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens to the window's pointer, Escape and blur while the sidebar is collapsed
  useEffect(
    () => (collapsed ? peek?.connect(moveFocusOut) : undefined),
    [collapsed, moveFocusOut, peek],
  );
  const shown = collapsed && phase === "shown";
  return {
    shown,
    // A window drag region takes the pointer from whatever covers it.
    rootClassName: shown
      ? "[&_.drag-region]:[-webkit-app-region:initial]! [&~*_.drag-region]:[-webkit-app-region:initial]!"
      : undefined,
    // z-50 covers the floating preview (49). The toggle and dialogs share it but come later in the page.
    containerClassName: cn(
      (phase === "shown" || phase === "closing") && ["z-50 transition-[left]", PEEK_SHEET],
      shown && ["left-0!", PEEK_SHEET_SHADOW],
    ),
  };
}

/** One pixel is enough where a full-screen window stops the cursor, and leaves the page its clicks. */
export function SidebarPeekEdge({ peek }: { readonly peek: SidebarPeek }) {
  return (
    <div
      aria-hidden="true"
      className="fixed inset-y-0 left-0 z-49 w-px [-webkit-app-region:no-drag]"
      data-slot="sidebar-peek-edge"
      ref={peek.triggerRef}
    />
  );
}
