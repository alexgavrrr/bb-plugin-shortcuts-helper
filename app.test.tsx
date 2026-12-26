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

describe("shortcuts formatting and grouping", () => {
  it("formats macOS shortcuts and collapses numbered pane/thread ranges", () => {
    expect(
      formatShortcut({ key: "/", mod: true }, true),
    ).toBe("⌘/");
    expect(
      formatShortcut({ key: "v", alt: true }, true),
    ).toBe("⌥V");

    const groups = buildCheatsheetGroups(
      [
        { command: "pane.focus.1", shortcut: { key: "1", control: true } },
        { command: "pane.focus.2", shortcut: { key: "2", control: true } },
        { command: "thread.search", shortcut: { key: "k", mod: true } },
      ],
      [],
      [
        {
          id: "plugin:shortcuts-helper/voice-toggle",
          category: "Плагины и голос",
          title: "Запись голоса: старт / стоп (в черновик)",
          keys: "⌥V",
        },
      ],
      true,
    );

    const flat = groups.flatMap((g) => g.items);
    expect(flat.find((i) => i.id === "pane.focus.1..8")?.keys).toBe("⌃1–8");
    expect(flat.find((i) => i.id === "thread.search")?.keys).toBe("⌘K");

    const filtered = filterCheatsheetGroups(groups, "голос");
    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.items[0]?.id).toBe("plugin:shortcuts-helper/voice-toggle");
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

    // While transcribing, returns transcribing without clicking cancel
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
  });

  it("registers non-conflicting commands and opens searchable cheatsheet with Settings->Keyboard jump", async () => {
    const app = await loadPluginApp(() => import("./app"));
    expect(app.commands.map((c) => c.id)).toEqual([
      "cheatsheet",
      "voice-toggle",
      "voice-send",
    ]);
    expect(app.commands[0]?.defaultShortcut).toMatchObject({
      key: "/",
      mod: true,
    });
    expect(app.commands[1]?.defaultShortcut).toMatchObject({
      key: "v",
      alt: true,
    });
    expect(app.commands[2]?.defaultShortcut).toBeUndefined();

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
        },
      },
    );

    await act(async () => {
      requestToggleCheatsheet();
    });

    const filterInput = await slot.findByLabelText("Фильтр шорткатов");
    expect(await slot.findByText("Поиск тредов по подстроке")).toBeTruthy();
    expect(await slot.findByText("Запись голоса: старт / стоп (в черновик)")).toBeTruthy();
    expect(await slot.findByText("Умный поиск тредов по смыслу")).toBeTruthy();

    // Filter narrows list cleanly
    fireEvent.change(filterInput, { target: { value: "правую панель" } });
    expect(await slot.findByText("Открыть / скрыть правую панель")).toBeTruthy();
    expect(slot.queryByText("Поиск тредов по подстроке")).toBeNull();

    // Jump straight to Settings -> Keyboard
    fireEvent.click(await slot.findByText("Настроить в Keyboard"));
    expect(slot.inspection.navigateCalls).toContainEqual({
      method: "experimental_toSettings",
      target: { section: "keyboard" },
    });

    slot.lifecycle.unmount();
  });
});
