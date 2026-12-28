import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useGT } from "gt-react";
import { PinIcon, PinOffIcon } from "lucide-react";
import * as Schema from "effect/Schema";
import { useEffect, useState } from "react";
import { create } from "zustand";

import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { type RightPanelSurface, useRightPanelStore } from "~/rightPanelStore";
import { isThreadPoppedOut } from "~/threadPopoutStore";
import { dockFloatingPreviewInPanel } from "../preview/agentOpenedPreviews";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { createSidebarPeek, useSidebarPeekPhase } from "../ui/sidebarPeek";
import { Toggle } from "../ui/toggle";

const PINNED_STORAGE_KEY = "t3code:right-panel-pinned";

/** Threads whose panel something other than the user opened, and that the user has not seen. */
const useUnseenPanelStore = create<{ readonly threadKeys: ReadonlySet<string> }>(() => ({
  threadKeys: new Set(),
}));

function setPanelUnseen(threadKey: string, unseen: boolean) {
  const { threadKeys } = useUnseenPanelStore.getState();
  if (threadKeys.has(threadKey) === unseen) return;
  const next = new Set(threadKeys);
  if (unseen) next.add(threadKey);
  else next.delete(threadKey);
  useUnseenPanelStore.setState({ threadKeys: next });
}

function hidePanels(matches: (threadKey: string) => boolean) {
  const { byThreadKey } = useRightPanelStore.getState();
  const hidden = Object.entries(byThreadKey).filter(
    ([threadKey, panel]) => panel.isOpen && !panel.maximized && matches(threadKey),
  );
  if (hidden.length === 0) return;
  useRightPanelStore.setState({
    byThreadKey: {
      ...byThreadKey,
      ...Object.fromEntries(
        hidden.map(([threadKey, panel]) => [threadKey, { ...panel, isOpen: false }]),
      ),
    },
  });
}

/** Hides a panel that opens by itself, so it never lands on a chat the user is typing in. */
function holdBackAutomaticOpens() {
  return useRightPanelStore.subscribe((state, previous) => {
    if (state.byThreadKey === previous.byThreadKey) return;
    for (const [threadKey, panel] of Object.entries(state.byThreadKey)) {
      if (!panel.isOpen || previous.byThreadKey[threadKey]?.isOpen) continue;
      const openedByUser =
        state.userActionRevisionByThreadKey[threadKey] !==
        previous.userActionRevisionByThreadKey[threadKey];
      if (openedByUser) continue;
      hidePanels((key) => key === threadKey);
      setPanelUnseen(threadKey, true);
    }
  });
}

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
  const [pinned, setPinned] = useLocalStorage(PINNED_STORAGE_KEY, false, Schema.Boolean);
  const over = input.offered && !pinned && threadRef !== null;

  const keepOpen = useStableCallback(() => {
    if (!threadRef) return;
    useRightPanelStore.getState().show(threadRef);
    dockFloatingPreviewInPanel(threadRef);
  });
  const hide = useStableCallback(input.onHide);
  const [sheet] = useState<{ current: HTMLElement | null }>({ current: null });
  const [peek] = useState(() =>
    createSidebarPeek({
      isAtEdge: ({ clientX, view: eventView }) =>
        eventView !== null &&
        clientX >= eventView.innerWidth - 1 &&
        eventView.document.querySelector("[data-window-fullscreen]") !== null,
      isOverSheet: (target) => {
        const page = target.closest("[data-electron-browser-host] [data-preview-viewport]");
        if (!page || !sheet.current) return false;
        return page.getBoundingClientRect().left >= sheet.current.getBoundingClientRect().left;
      },
      onUse: keepOpen,
    }),
  );
  const [sheetRef] = useState(() => (node: HTMLElement | null) => {
    sheet.current = node;
    peek.sheetRef(node);
  });

  const canGlance = over && !open && input.available;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens to the window's pointer, focus, Escape and blur while the panel is hidden
  useEffect(
    () => (canGlance && threadKey !== null ? peek.connect(() => {}, view) : undefined),
    [canGlance, peek, threadKey, view],
  );
  const glancing = useSidebarPeekPhase(peek) === "shown" && canGlance;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the panel store while unpinned
  useEffect(() => (over ? holdBackAutomaticOpens() : undefined), [over]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a panel left open on another thread would cover that chat on the way back
  useEffect(() => {
    if (!over) return;
    hidePanels((key) => {
      const ref = parseScopedThreadKey(key);
      return key !== threadKey && ref !== null && !isThreadPoppedOut(ref);
    });
  }, [over, threadKey]);

  const unseen = useUnseenPanelStore(
    (state) => threadKey !== null && state.threadKeys.has(threadKey),
  );
  const shown = open || glancing;
  const [openedThreadKey, setOpenedThreadKey] = useState<string | null>(null);
  if (shown && openedThreadKey !== threadKey) setOpenedThreadKey(threadKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a panel on screen has been seen
  useEffect(() => {
    if (shown && threadKey !== null) setPanelUnseen(threadKey, false);
  }, [shown, threadKey]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for a click on the chat while the panel covers it
  useEffect(() => {
    if (!over || !open || threadKey === null || !workspaceElement) return;
    const readPanel = () => useRightPanelStore.getState().byThreadKey[threadKey];
    let pressed: ReturnType<typeof readPanel>;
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
          if (before === readPanel() && !connection.signal.aborted) hide();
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
    sheetRef,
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
