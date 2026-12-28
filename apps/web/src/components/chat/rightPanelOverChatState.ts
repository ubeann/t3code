import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import * as Schema from "effect/Schema";
import { create } from "zustand";

import { getLocalStorageItem, useLocalStorage } from "~/hooks/useLocalStorage";
import { RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY } from "~/rightPanelLayout";
import { ISSUES_PANEL_REF, PULL_REQUESTS_PANEL_REF, useRightPanelStore } from "~/rightPanelStore";

const PINNED_STORAGE_KEY = "t3code:right-panel-pinned";

export const useRightPanelPinned = () => useLocalStorage(PINNED_STORAGE_KEY, false, Schema.Boolean);

function readPinned(): boolean {
  try {
    return getLocalStorageItem(PINNED_STORAGE_KEY, Schema.Boolean) ?? false;
  } catch {
    return false;
  }
}

/** Threads whose panel something other than the user opened, and that the user has not seen. */
const useUnseenPanelStore = create<{ readonly threadKeys: ReadonlySet<string> }>(() => ({
  threadKeys: new Set(),
}));

export const useRightPanelUnseen = (threadKey: string | null) =>
  useUnseenPanelStore((state) => threadKey !== null && state.threadKeys.has(threadKey));

export function setRightPanelUnseen(threadKey: string, unseen: boolean) {
  const { threadKeys } = useUnseenPanelStore.getState();
  if (threadKeys.has(threadKey) === unseen) return;
  const next = new Set(threadKeys);
  if (unseen) next.add(threadKey);
  else next.delete(threadKey);
  useUnseenPanelStore.setState({ threadKeys: next });
}

const PAGE_PANEL_KEYS = new Set([PULL_REQUESTS_PANEL_REF, ISSUES_PANEL_REF].map(scopedThreadKey));
const isThreadPanel = (key: string) =>
  !PAGE_PANEL_KEYS.has(key) && parseScopedThreadKey(key) !== null;

/** Hides thread panels without counting as a user's choice. Maximized ones cover no chat. */
function hideThreadPanels(threadKeys: ReadonlyArray<string>) {
  const { byThreadKey } = useRightPanelStore.getState();
  const hidden = threadKeys.flatMap((key) => {
    const panel = byThreadKey[key];
    return panel?.isOpen && !panel.maximized && isThreadPanel(key)
      ? [[key, { ...panel, isOpen: false }] as const]
      : [];
  });
  if (hidden.length === 0) return;
  useRightPanelStore.setState({ byThreadKey: { ...byThreadKey, ...Object.fromEntries(hidden) } });
}

const pendingHides = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * Tracks a window showing a thread. Its panel hides once the thread is left, or it would cover
 * that chat on the way back. A remount in the same commit is not leaving.
 */
export function enterRightPanelThread(threadKey: string, liesOverChat: () => boolean): () => void {
  clearTimeout(pendingHides.get(threadKey));
  pendingHides.delete(threadKey);
  return () => {
    if (!liesOverChat()) return;
    pendingHides.set(
      threadKey,
      setTimeout(() => {
        pendingHides.delete(threadKey);
        hideThreadPanels([threadKey]);
      }),
    );
  };
}

/**
 * Keeps unpinned panels off chats the user did not open them on: ones left open when the app
 * closed, and ones an agent opens, in any thread and on any page.
 */
export function startRightPanelOverChat(): () => void {
  const liesOverChats = () =>
    !readPinned() && !window.matchMedia(RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY).matches;
  if (liesOverChats()) hideThreadPanels(Object.keys(useRightPanelStore.getState().byThreadKey));
  return useRightPanelStore.subscribe((state, previous) => {
    if (state.byThreadKey === previous.byThreadKey) return;
    const openedByItself = Object.keys(state.byThreadKey).filter(
      (key) =>
        state.byThreadKey[key]?.isOpen &&
        !state.byThreadKey[key].maximized &&
        !previous.byThreadKey[key]?.isOpen &&
        state.userActionRevisionByThreadKey[key] === previous.userActionRevisionByThreadKey[key] &&
        isThreadPanel(key),
    );
    if (openedByItself.length === 0 || !liesOverChats()) return;
    hideThreadPanels(openedByItself);
    for (const key of openedByItself) setRightPanelUnseen(key, true);
  });
}
