import { useState } from "react";
import { createPortal } from "react-dom";
import { commands, page, userEvent } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { ensureLocalApi } from "~/localApi";

import { act, fakeTimers, render, stubGlobal } from "../../../test/render";
import { AppSidebarLayout } from "../AppSidebarLayout";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "./menu";

const CHAT = { x: 900, y: 400 };
const SHEET = { x: 60, y: 600 };
const LEFT_EDGE = { x: 0, y: 600 };

const pointAt = (position: { x: number; y: number }) =>
  userEvent.hover(page.elementLocator(document.body), { position, force: true });

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

async function openSortMenu() {
  await userEvent.click(page.getByRole("button", { name: "Sort" }));
  await wait(100);
  await expect.element(page.getByRole("menu")).toHaveFocus();
}

function Chat() {
  const [sidebar, setSidebar] = useState<Element | null>(null);
  return (
    <main
      className="h-dvh flex-1"
      ref={(node) => setSidebar(node && document.querySelector("[data-app-sidebar]"))}
    >
      <header aria-label="Chat header" className="drag-region h-12" role="group" />
      <aside aria-label="Floating preview" className="fixed top-12 left-0 z-49 size-60" />
      {/* The sidebar's own menus need a project. */}
      {sidebar &&
        createPortal(
          <Menu>
            <MenuTrigger className="absolute top-60 left-4">Sort</MenuTrigger>
            <MenuPopup>
              <MenuItem>Newest</MenuItem>
            </MenuPopup>
          </Menu>,
          sidebar,
        )}
    </main>
  );
}

async function renderLayout({ open = false, fullscreen = false } = {}) {
  await page.viewport(1280, 800);
  localStorage.setItem("chat_thread_sidebar_open", String(open));
  await using stack = new AsyncDisposableStack();
  stack.use(vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel"));
  stack.use(
    stubGlobal("desktopBridge", {
      getClientPlatform: () => "darwin",
      getWindowFullscreenState: () => fullscreen,
      onWindowFullscreenStateChange: () => () => {},
      onMenuAction: () => () => {},
    }),
  );
  const screen = stack.use(
    await render(
      <AppSidebarLayout>
        <Chat />
      </AppSidebarLayout>,
    ),
  );
  stack.use(fakeTimers());
  // Vitest ticks the fake clock while a user event runs; here only wait() moves it.
  stack.use(vi.spyOn(vi, "advanceTimersByTime").mockReturnValue(vi));
  const sidebar = screen.container.querySelector<HTMLElement>("[data-app-sidebar]")!;
  const toggle = screen.getByRole("button", { name: "Toggle main sidebar" });
  await pointAt(CHAT);
  const slide = () => Promise.all(sidebar.getAnimations().map(({ finished }) => finished));
  const disposables = stack.move();
  return {
    screen,
    sidebar,
    toggle,
    /** Usable and slid all the way in. */
    isOut: async () => {
      await slide();
      return sidebar.closest("[inert]") === null && sidebar.getBoundingClientRect().left === 0;
    },
    chatLeft: () => screen.getByRole("main").element().getBoundingClientRect().left,
    openFromToggle: async () => {
      await userEvent.hover(toggle);
      await wait(100);
      await slide();
    },
    [Symbol.asyncDispose]: () => disposables.disposeAsync(),
  };
}

describe("sidebar peek", () => {
  it("covers the chat after a rest on the toggle and hides after the pointer leaves", async () => {
    await using layout = await renderLayout();
    const titlebar = layout.screen.getByRole("group", { name: "Chat header" }).element();
    const isDragRegion = () =>
      getComputedStyle(titlebar).getPropertyValue("-webkit-app-region") === "drag";

    await userEvent.hover(layout.toggle);
    await wait(99);
    expect(await layout.isOut()).toBe(false);
    await wait(1);
    expect(await layout.isOut()).toBe(true);
    expect(layout.chatLeft()).toBe(0);
    expect(isDragRegion()).toBe(false);

    await userEvent.hover(layout.screen.getByRole("button", { name: "Add project" }));
    await wait(5_000);
    expect(await layout.isOut()).toBe(true);

    await pointAt(CHAT);
    await wait(249);
    expect(await layout.isOut()).toBe(true);
    await wait(1);
    expect(await layout.isOut()).toBe(false);
    expect(layout.sidebar.getBoundingClientRect().right).toBeLessThanOrEqual(0);
    expect(isDragRegion()).toBe(true);
  });

  it("ignores a quick pass, a held button, touch and pen", async () => {
    await using layout = await renderLayout();
    await userEvent.hover(layout.toggle);
    await wait(99);
    await pointAt(CHAT);
    await wait(5_000);
    expect(await layout.isOut()).toBe(false);

    await commands.pointerDown();
    await userEvent.hover(layout.toggle);
    await wait(5_000);
    expect(await layout.isOut()).toBe(false);
    await commands.pointerUp();
    await pointAt(CHAT);

    for (const pointerType of ["touch", "pen"]) {
      for (const type of ["pointerover", "pointermove"]) {
        layout.toggle
          .element()
          .dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType }));
      }
      await wait(5_000);
      expect(await layout.isOut()).toBe(false);
    }
  });

  it.each([{ fullscreen: true }, { fullscreen: false }])(
    "opens from the left edge only in full screen (fullscreen: $fullscreen)",
    async ({ fullscreen }) => {
      await using layout = await renderLayout({ fullscreen });
      await pointAt(LEFT_EDGE);
      await wait(5_000);
      expect(await layout.isOut()).toBe(fullscreen);
    },
  );

  it("docks on click, and collapsing under the cursor does not bring the sheet back", async () => {
    await using layout = await renderLayout();
    await layout.openFromToggle();
    await userEvent.click(layout.toggle);
    expect(await layout.isOut()).toBe(true);
    expect(layout.chatLeft()).toBe(layout.sidebar.getBoundingClientRect().width);

    await userEvent.click(layout.toggle);
    await wait(5_000);
    expect(await layout.isOut()).toBe(false);
    expect(layout.chatLeft()).toBe(0);

    await pointAt(CHAT);
    await layout.openFromToggle();
    expect(await layout.isOut()).toBe(true);
  });

  it("stays hidden when a drag collapses the sidebar at the full-screen edge", async () => {
    await using layout = await renderLayout({ open: true, fullscreen: true });
    const { right } = layout.sidebar.getBoundingClientRect();
    await pointAt({ x: right, y: LEFT_EDGE.y });
    await commands.pointerDown();
    await pointAt({ x: 100, y: LEFT_EDGE.y });
    await pointAt(LEFT_EDGE);
    await commands.pointerUp();
    await wait(5_000);
    expect(layout.chatLeft()).toBe(0);
    expect(await layout.isOut()).toBe(false);

    await pointAt(CHAT);
    await pointAt(LEFT_EDGE);
    await wait(100);
    expect(await layout.isOut()).toBe(true);
  });

  it("ignores a press at the full-screen edge and leaves the page its clicks beside it", async () => {
    await using layout = await renderLayout({ fullscreen: true });
    await pointAt(LEFT_EDGE);
    await wait(75);
    await commands.pointerDown();
    await wait(5_000);
    expect(await layout.isOut()).toBe(false);
    await commands.pointerUp();
    expect(document.elementFromPoint(1, LEFT_EDGE.y)).toBe(
      layout.screen.getByRole("main").element(),
    );
  });

  it("still docks by dragging the restore handle in full screen", async () => {
    await using layout = await renderLayout({ fullscreen: true });
    await pointAt({ x: 16, y: 400 });
    await commands.pointerDown();
    await pointAt({ x: 320, y: 400 });
    await commands.pointerUp();
    expect(await layout.isOut()).toBe(true);
    expect(layout.chatLeft()).toBe(layout.sidebar.getBoundingClientRect().width);
  });

  const showContextMenu = () =>
    ensureLocalApi().contextMenu.show([{ id: "rename", label: "Rename" }], SHEET, "mouse");

  it.each([
    {
      hold: "an open menu",
      start: async () => {
        await openSortMenu();
        return () => userEvent.click(page.getByRole("main"), { force: true });
      },
    },
    {
      hold: "a context menu",
      start: async () => {
        await pointAt(SHEET);
        const menu = showContextMenu();
        await expect.element(page.getByRole("menuitem", { name: "Rename" })).toBeVisible();
        return async () => {
          await ensureLocalApi().contextMenu.close();
          await menu;
        };
      },
    },
    {
      hold: "a native context menu, which blurs the window",
      start: async () => {
        await pointAt(SHEET);
        const native = Promise.withResolvers<null>();
        const opened = Promise.withResolvers<void>();
        const bridge = stubGlobal("desktopBridge", {
          getClientPlatform: () => "linux",
          showContextMenu: () => {
            opened.resolve();
            return native.promise;
          },
        });
        const menu = showContextMenu();
        await opened.promise;
        window.dispatchEvent(new Event("blur"));
        return async () => {
          native.resolve(null);
          await menu;
          bridge[Symbol.dispose]();
        };
      },
    },
    {
      hold: "a focused text field",
      start: async () => {
        await userEvent.click(page.getByRole("combobox", { name: "Search threads" }));
        return async () => (document.activeElement as HTMLElement).blur();
      },
    },
    {
      hold: "a pressed button",
      start: async () => {
        await userEvent.hover(page.getByRole("button", { name: "Add project" }));
        await commands.pointerDown();
        return () => commands.pointerUp();
      },
    },
  ])("stays out for $hold and a full wait after it ends", async ({ start }) => {
    await using layout = await renderLayout();
    await layout.openFromToggle();
    const release = await start();
    await pointAt(CHAT);
    await wait(5_000);
    expect(await layout.isOut()).toBe(true);
    await release();
    await wait(250);
    expect(await layout.isOut()).toBe(true);
    await wait(250);
    expect(await layout.isOut()).toBe(false);
  });

  it("hides on Escape, once its menu is closed, and hands its focus to the toggle", async () => {
    await using layout = await renderLayout();
    await layout.openFromToggle();
    await openSortMenu();
    await userEvent.keyboard("{Escape}");
    await wait(100);
    await expect.element(layout.screen.getByRole("button", { name: "Sort" })).toHaveFocus();
    expect(await layout.isOut()).toBe(true);

    await userEvent.keyboard("{Escape}");
    expect(await layout.isOut()).toBe(false);
    await expect.element(layout.toggle).toHaveFocus();
    await wait(5_000);
    expect(await layout.isOut()).toBe(false);
  });

  it("hides after the pointer leaves, even if the keyboard left focus on one of its buttons", async () => {
    await using layout = await renderLayout();
    await layout.openFromToggle();
    await openSortMenu();
    await userEvent.keyboard("{Escape}");
    await wait(100);
    await expect.element(layout.screen.getByRole("button", { name: "Sort" })).toHaveFocus();

    await pointAt(CHAT);
    await wait(500);
    expect(await layout.isOut()).toBe(false);
    await expect.element(layout.toggle).toHaveFocus();
  });

  it("hides with its menu when the window loses focus", async () => {
    await using layout = await renderLayout();
    await layout.openFromToggle();
    await openSortMenu();
    await act(() => window.dispatchEvent(new Event("blur")));
    expect(await layout.isOut()).toBe(false);
    await wait(100);
    await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
  });
});
