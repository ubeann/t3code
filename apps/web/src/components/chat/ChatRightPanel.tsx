import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { CSSProperties } from "react";
import { BrowserSurfacePlaceContext } from "../../browser/BrowserSurfaceSlot";
import { previewRuntimeTabId } from "../../browser/previewRuntimeTabId";
import { usePreviewPanelInlineSize } from "../../hooks/usePreviewPanelInlineSize";
import { cn } from "~/lib/utils";
import { useThreadPreviewState } from "../../previewStateStore";
import { RightPanelSheet } from "../RightPanelSheet";
import { RightPanelTabs, type RightPanelTabsProps } from "../RightPanelTabs";
import { PEEK_SHEET, PEEK_SHEET_SHADOW } from "../ui/sidebarPeek";

type ChatRightPanelProps = Omit<
  RightPanelTabsProps,
  | "mode"
  | "inlineSize"
  | "maximized"
  | "previewSessions"
  | "desktopByTabId"
  | "previewRuntimeTabId"
  | "widthStorageKey"
  | "overChat"
> & {
  readonly threadRef: ScopedThreadRef;
  readonly sheet: boolean;
  readonly maximized: boolean;
  readonly workspaceLayoutElement: HTMLElement | null;
  readonly widthStorageKey: string | undefined;
  readonly sheetAnimationDurationMs: number;
  readonly onCloseSheet: () => void;
  /** Lies over the chat column instead of beside it. */
  readonly overChat: boolean;
  /** Hidden with its content still mounted. */
  readonly parked: boolean;
  readonly overChatRef: (node: HTMLElement | null) => void;
};

/**
 * The right panel, inline beside the chat column or as a sheet on narrow
 * layouts. Resize drag width and browser preview session state live here rather
 * than in ChatView so frequent updates stay localized to the panel.
 */
export function ChatRightPanel(props: ChatRightPanelProps) {
  const {
    threadRef,
    sheet,
    workspaceLayoutElement,
    widthStorageKey,
    sheetAnimationDurationMs,
    onCloseSheet,
    overChat,
    parked,
    overChatRef,
    maximized,
    layoutControls,
    pinControl,
    ...tabs
  } = props;
  const inlineSize = usePreviewPanelInlineSize({
    container: workspaceLayoutElement,
    widthStorageKey,
    overSibling: overChat,
  });
  const previewState = useThreadPreviewState(threadRef);
  const resolvePreviewRuntimeTabId = (tabId: string) =>
    previewRuntimeTabId(threadRef, previewState.serverEpoch, tabId);
  if (!sheet) {
    const out = tabs.open === true;
    return (
      // Wraps both layouts, so pinning never remounts the content. It has no z-index and slides
      // with `right`: a stacking context, which a transform also makes, would put the resize handle
      // and the find bar under the browser page.
      <div
        ref={overChatRef}
        className={cn(
          overChat
            ? [
                "absolute inset-y-0 transition-[right] starting:-right-(--over-chat-width)",
                PEEK_SHEET,
                out
                  ? ["right-0", PEEK_SHEET_SHADOW]
                  : "pointer-events-none -right-(--over-chat-width)",
              ]
            : "contents",
          parked && "invisible",
        )}
        style={{ "--over-chat-width": `${inlineSize.width}px` } as CSSProperties}
        data-right-panel-over-chat={overChat}
      >
        <BrowserSurfacePlaceContext
          value={!overChat ? "still" : out || parked ? "sliding" : "leaving"}
        >
          <RightPanelTabs
            {...tabs}
            mode="inline"
            maximized={maximized}
            overChat={overChat}
            pinControl={pinControl}
            inlineSize={inlineSize}
            previewSessions={previewState.sessions}
            desktopByTabId={previewState.desktopByTabId}
            previewRuntimeTabId={resolvePreviewRuntimeTabId}
          />
        </BrowserSurfacePlaceContext>
      </div>
    );
  }
  return (
    <RightPanelSheet
      animationDurationMs={sheetAnimationDurationMs}
      open={tabs.open === true}
      onClose={onCloseSheet}
    >
      <RightPanelTabs
        {...tabs}
        mode="sheet"
        inlineSize={inlineSize}
        layoutControls={layoutControls}
        previewSessions={previewState.sessions}
        desktopByTabId={previewState.desktopByTabId}
        previewRuntimeTabId={resolvePreviewRuntimeTabId}
      />
    </RightPanelSheet>
  );
}
