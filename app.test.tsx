// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import {
  buildCheatsheetGroups,
  filterCheatsheetGroups,
  formatShortcut,
} from "./shortcuts";
import { triggerVoiceInput } from "./voice";
import { requestToggleCheatsheet } from "./app";

describe("shortcuts formatting and multi-binding grouping", () => {
  it("formats macOS shortcuts, collapses ranges, and keeps multiple shortcuts per action", () => {
    expect(formatShortcut({ key: "/", mod: true }, true)).toBe("⌘/");
    expect(formatShortcut({ key: "v", alt: true }, true)).toBe("⌥V");
    expect(formatShortcut({ key: "Space", alt: true }, true)).toBe("⌥Space");

    const groups = buildCheatsheetGroups(
      [
        { command: "pane.focus.1", shortcut: { key: "1", control: true } },
        { command: "pane.focus.2", shortcut: { key: "2", control: true } },
        { command: "thread.new", desktopOnly: false, shortcut: { key: "o", mod: true, shift: true } },
        { command: "thread.new", desktopOnly: true, shortcut: { key: "n", mod: true } },
        { command: "thread.search", shortcut: { key: "k", mod: true } },
      ],
      [],
      [
        {
          id: "plugin:shortcuts-helper/voice-toggle",
          category: "Плагины и голос",
          title: "Запись голоса: старт / стоп (в черновик)",
          keys: ["⌥V", "⌥Space"],
        },
      ],
      true,
    );

    const flat = groups.flatMap((g) => g.items);
    expect(flat.find((i) => i.id === "pane.focus.1..8")?.keys).toEqual(["⌃1–8"]);
    expect(flat.find((i) => i.id === "thread.new")?.keys).toEqual(["⌘N", "⇧⌘O"]);
    expect(flat.find((i) => i.id === "plugin:shortcuts-helper/voice-toggle")?.keys).toEqual([
      "⌥V",
      "⌥Space",
    ]);

    const filteredBySpace = filterCheatsheetGroups(groups, "space");
    expect(filteredBySpace).toHaveLength(1);
    expect(filteredBySpace[0]?.items[0]?.id).toBe("plugin:shortcuts-helper/voice-toggle");
  });
});

describe("triggerVoiceInput", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("targets only the focused split pane's microphone button", () => {
    const click1 = vi.fn();
    const click2 = vi.fn();

    document.body.innerHTML = `
      <div id="pane-1">
        <textarea id="input-1"></textarea>
        <button aria-label="Start voice input" id="mic-1"></button>
      </div>
      <div id="pane-2">
        <textarea id="input-2"></textarea>
        <button aria-label="Start voice input" id="mic-2"></button>
      </div>
    `;
    document.getElementById("mic-1")!.addEventListener("click", click1);
    document.getElementById("mic-2")!.addEventListener("click", click2);
    (document.getElementById("input-2") as HTMLTextAreaElement).focus();

    const res = triggerVoiceInput("toggle");
    expect(res).toEqual({ action: "started" });
    expect(click1).not.toHaveBeenCalled();
    expect(click2).toHaveBeenCalledTimes(1);
  });

  it("stops active recording to draft and never interrupts active transcription", () => {
    const stopClick = vi.fn();
    const cancelClick = vi.fn();

    document.body.innerHTML = `
      <div id="pane-1">
        <button aria-label="Cancel recording" id="cancel-btn"></button>
        <button aria-label="Stop and add to draft" id="stop-btn"></button>
        <button aria-label="Send voice input" id="send-btn"></button>
      </div>
    `;
    document.getElementById("stop-btn")!.addEventListener("click", stopClick);
    document.getElementById("cancel-btn")!.addEventListener("click", cancelClick);

    expect(triggerVoiceInput("toggle")).toEqual({ action: "stopped" });
    expect(stopClick).toHaveBeenCalledTimes(1);
    expect(cancelClick).not.toHaveBeenCalled();

    document.body.innerHTML = `
      <div id="pane-1">
        <button aria-label="Cancel transcription" id="cancel-t"></button>
        <button aria-label="Transcribing voice input" disabled></button>
      </div>
    `;
    const cancelT = vi.fn();
    document.getElementById("cancel-t")!.addEventListener("click", cancelT);
    expect(triggerVoiceInput("toggle")).toEqual({ action: "transcribing" });
    expect(cancelT).not.toHaveBeenCalled();
  });

  it("returns unavailable cleanly when no voice button exists", () => {
    document.body.innerHTML = `<div>No composer here</div>`;
    expect(triggerVoiceInput("toggle")).toEqual({ action: "unavailable" });
  });
});

describe("Shortcuts & Voice Hotkey app", () => {
  afterEach(() => {
    cleanup();
    document.body.innerHTML = "";
  });

  it("registers Opt+V and Opt+Space for voice, displays both on one cheatsheet row, and handles macOS NBSP Option+Space", async () => {
    const app = await loadPluginApp(() => import("./app"));
    expect(app.commands.map((c) => c.id)).toEqual([
      "cheatsheet",
      "voice-toggle",
      "voice-toggle-alt",
      "voice-send",
    ]);
    expect(app.commands[0]?.defaultShortcut).toMatchObject({ key: "/", mod: true });
    expect(app.commands[1]?.defaultShortcut).toMatchObject({ key: "v", alt: true });
    expect(app.commands[2]?.defaultShortcut).toMatchObject({ key: "Space", alt: true });
    expect(app.commands[3]?.defaultShortcut).toBeUndefined();

    const slot = renderSlot(
      app.appOverlays[0]!,
      {},
      {
        sdk: {
          system: {
            config: async () =>
              ({
                keybindings: [
                  { command: "thread.search", shortcut: { key: "k", mod: true } },
                  { command: "panel.toggle", shortcut: { key: "j", mod: true } },
                ],
                keybindingOverrides: [],
              }) as never,
          },
          plugins: {
            list: async () =>
              ({
                plugins: [{ id: "smart-thread-search", enabled: true }],
              }) as never,
          },
        },
        experimental_commandShortcuts: {
          cheatsheet: { label: "⌘/", ariaKeyshortcuts: "Meta+/" },
          "voice-toggle": { label: "⌥V", ariaKeyshortcuts: "Alt+V" },
          "voice-toggle-alt": { label: "⌥Space", ariaKeyshortcuts: "Alt+Space" },
        },
      },
    );

    // Test macOS Option+Space NBSP fallback triggers mic button when overlay is closed
    const micBtn = document.createElement("button");
    micBtn.setAttribute("aria-label", "Start voice input");
    const micClick = vi.fn();
    micBtn.addEventListener("click", micClick);
    document.body.appendChild(micBtn);

    fireEvent.keyDown(window, {
      key: "\u00a0",
      code: "Space",
      altKey: true,
    });
    expect(micClick).toHaveBeenCalledTimes(1);

    // Open cheatsheet and verify both ⌥V and ⌥Space render on the same row
    await act(async () => {
      requestToggleCheatsheet();
    });

    const filterInput = await slot.findByLabelText("Фильтр шорткатов");
    expect(await slot.findByText("Запись голоса: старт / стоп (в черновик)")).toBeTruthy();
    expect(await slot.findByText("⌥V")).toBeTruthy();
    expect(await slot.findByText("⌥Space")).toBeTruthy();

    fireEvent.change(filterInput, { target: { value: "правую панель" } });
    expect(await slot.findByText("Открыть / скрыть правую панель")).toBeTruthy();
    expect(slot.queryByText("Поиск тредов по подстроке")).toBeNull();

    fireEvent.click(await slot.findByText("Настроить в Keyboard"));
    expect(slot.inspection.navigateCalls).toContainEqual({
      method: "experimental_toSettings",
      target: { section: "keyboard" },
    });

    slot.lifecycle.unmount();
  });
});
