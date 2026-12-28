import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useGT } from "gt-react";
import { PinIcon, PinOffIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { useOwnerWindow } from "~/lib/ownerWindow";
import {
  type RightPanelSurface,
  selectThreadRightPanelState,
  useRightPanelStore,
  withoutConversationSurfaces,
} from "~/rightPanelStore";
import { dockFloatingPreviewInPanel } from "../preview/agentOpenedPreviews";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { createSidebarPeek, useSidebarPeekPhase } from "../ui/sidebarPeek";
import { Toggle } from "../ui/toggle";
import {
  enterRightPanelThread,
  setRightPanelUnseen,
  useRightPanelPinned,
  useRightPanelUnseen,
} from "./rightPanelOverChatState";

/** Surfaces that hold a place worth keeping and stand still while `visible` is false. */
export function staysMountedWhileHidden(surface: RightPanelSurface | null): boolean {
  switch (surface?.kind) {
    case "preview":
    case "terminal":
    case "diff":
    case "files":
    case "file":
      return true;
    default:
      return false;
  }
}

function createRightPanelPeek(onUse: () => void) {
  let sheet: HTMLElement | null = null;
  const peek = createSidebarPeek({
    isAtEdge: ({ clientX, view }) =>
      view !== null &&
      clientX >= view.innerWidth - 1 &&
      view.document.querySelector("[data-window-fullscreen]") !== null,
    isOverSheet: (target) => {
      const page = target.closest("[data-electron-browser-host] [data-preview-viewport]");
      if (!page || !sheet) return false;
      return page.getBoundingClientRect().left >= sheet.getBoundingClientRect().left;
    },
    onUse,
  });
  return {
    ...peek,
    sheetRef(node: HTMLElement | null) {
      sheet = node;
      peek.sheetRef(node);
    },
  };
}

interface RightPanelOverChatInput {
  readonly threadRef: ScopedThreadRef | null;
  /** The layout has room for a panel, which is neither a sheet nor maximized. */
  readonly offered: boolean;
  readonly available: boolean;
  readonly open: boolean;
  readonly workspaceElement: HTMLElement | null;
  readonly onHide: () => void;
}

/**
 * An unpinned right panel lies over the chat, which keeps its width. Hovering its toggle only
 * glances at it: the stored panel stays closed until a press or focus inside keeps it open.
 */
export function useRightPanelOverChat(input: RightPanelOverChatInput) {
  const { threadRef, open, workspaceElement } = input;
  const view = useOwnerWindow();
  const threadKey = threadRef ? scopedThreadKey(threadRef) : null;
  const [pinned, setPinned] = useRightPanelPinned();
  const over = input.offered && !pinned && threadRef !== null;

  const keepOpen = useStableCallback(() => {
    if (!threadRef) return;
    const panels = useRightPanelStore.getState();
    const inPopout = view !== window;
    const panel = selectThreadRightPanelState(panels.byThreadKey, threadRef);
    if ((inPopout ? withoutConversationSurfaces(panel) : panel).isOpen) return;
    // Rather than `show`: in a pop-out it also leaves a selected tab that the pop-out cannot draw.
    panels.toggleVisibility(threadRef, inPopout);
    dockFloatingPreviewInPanel(threadRef);
  });
  const hide = useStableCallback(input.onHide);
  // One per thread, or a glance would carry over to the next thread and count its panel as seen.
  const [glance, setGlance] = useState(() => ({ threadKey, peek: createRightPanelPeek(keepOpen) }));
  if (glance.threadKey !== threadKey) {
    setGlance({ threadKey, peek: createRightPanelPeek(keepOpen) });
  }
  const { peek } = glance;

  const canGlance = over && !open && input.available;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens to the window's pointer, focus, Escape and blur while the panel is hidden
  useEffect(
    () => (canGlance && threadKey !== null ? peek.connect(() => {}, view) : undefined),
    [canGlance, peek, threadKey, view],
  );
  const glancing = useSidebarPeekPhase(peek) === "shown" && canGlance;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hides the stored panel of a thread this window leaves
  useEffect(
    () => (threadKey === null ? undefined : enterRightPanelThread(threadKey, over)),
    [over, threadKey],
  );

  const unseen = useRightPanelUnseen(threadKey);
  const shown = open || glancing;
  const [openedThreadKey, setOpenedThreadKey] = useState<string | null>(null);
  if (shown && openedThreadKey !== threadKey) setOpenedThreadKey(threadKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a panel on screen has been seen
  useEffect(() => {
    if (shown && threadKey !== null) setRightPanelUnseen(threadKey, false);
  }, [shown, threadKey]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for a click on the chat while the panel covers it
  useEffect(() => {
    if (!over || !open || threadKey === null || !workspaceElement) return;
    const readPanel = () => {
      const state = useRightPanelStore.getState();
      return {
        panel: state.byThreadKey[threadKey],
        // A link that must look something up first claims the panel with this alone.
        revision: state.userActionRevisionByThreadKey[threadKey],
      };
    };
    let pressed: ReturnType<typeof readPanel> | undefined;
    const connection = new AbortController();
    const options = { capture: true, signal: connection.signal };
    view.addEventListener(
      "pointerdown",
      ({ target }) => {
        const chat = workspaceElement.querySelector(":scope > [data-chat-column]");
        pressed = target instanceof Node && chat?.contains(target) ? readPanel() : undefined;
      },
      options,
    );
    view.addEventListener(
      "click",
      () => {
        const before = pressed;
        pressed = undefined;
        if (!before) return;
        // After the click's own handlers: a file link or a diff in the chat changes the panel.
        view.setTimeout(() => {
          const after = readPanel();
          const claimed = after.panel !== before.panel || after.revision !== before.revision;
          if (!claimed && !connection.signal.aborted) hide();
        });
      },
      options,
    );
    return () => connection.abort();
  }, [hide, open, over, threadKey, view, workspaceElement]);

  return {
    over,
    glancing,
    shown,
    /** Opened on this thread before, so its content may stay mounted while hidden. */
    keepsMounted: over && openedThreadKey === threadKey,
    unseen: over && unseen,
    pinned,
    onTogglePinned: () => {
      // Pinning a glance keeps it.
      if (!pinned) keepOpen();
      setPinned(!pinned);
    },
    sheetRef: peek.sheetRef,
    toggleRef: peek.triggerRef,
  };
}

export function RightPanelPinControl(props: {
  readonly pinned: boolean;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const label = props.pinned ? gt`Unpin panel from beside the chat` : gt`Pin panel beside the chat`;
  return (
    <SharedTooltipTrigger
      render={
        <Toggle
          className="shrink-0 [-webkit-app-region:no-drag]"
          pressed={props.pinned}
          onPressedChange={props.onToggle}
          aria-label={label}
          variant="ghost"
          size="sm"
        >
          {props.pinned ? <PinOffIcon className="size-4" /> : <PinIcon className="size-4" />}
        </Toggle>
      }
      label={label}
      side="bottom"
    />
  );
}
