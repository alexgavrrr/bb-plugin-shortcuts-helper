// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { experimental_useActiveComposer } from "@get-bb/plugin-sdk/app";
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

async function flushMutations() {
  await act(async () => {
    await Promise.resolve();
  });
}

function mountVoiceBar(
  html: string,
  parent: HTMLElement = document.body,
): HTMLDivElement {
  const bar = document.createElement("div");
  bar.setAttribute("data-promptbox-voice-controls", "");
  bar.innerHTML = html;
  parent.appendChild(bar);
  return bar;
}

function beginVoiceBarExit(bar: HTMLElement) {
  bar.setAttribute("data-voice-transition", "exiting");
  bar.setAttribute("aria-hidden", "true");
  bar.setAttribute("inert", "");
}

describe("voice auto-paragraph integration", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    cleanup();
    document.body.innerHTML = "";
  });

  it("1. appends \\n\\n and focuses on 180ms exiting transition (before unmount) for both DOM-first and text-first orderings, including Opt+Space stop", async () => {
    const app = await loadPluginApp(() => import("./app"));
    const slot = renderSlot(
      app.appOverlays[0]!,
      {},
      {
        composer: { text: "" },
        experimental_commandShortcuts: {
          "voice-toggle-alt": { label: "⌥Space", ariaKeyshortcuts: "Alt+Space" },
        },
      },
    );

    const composerEl = document.createElement("div");
    composerEl.setAttribute("data-app-composer", "");
    document.body.appendChild(composerEl);

    // Start recording
    const bar = mountVoiceBar(
      `<button aria-label="Cancel recording"></button>
       <button aria-label="Stop and add to draft" id="stop-btn"></button>
       <button aria-label="Send voice input"></button>`,
      composerEl,
    );
    await flushMutations();

    // Stop via macOS Option+Space NBSP fallback — must NOT cancel the session
    const stopClick = vi.fn();
    document.getElementById("stop-btn")!.addEventListener("click", stopClick);
    fireEvent.keyDown(window, { key: "\u00a0", code: "Space", altKey: true });
    expect(stopClick).toHaveBeenCalledTimes(1);

    // Transition to transcribing
    bar.innerHTML = `<button aria-label="Transcribing voice input" disabled></button>`;
    await flushMutations();

    // Case A: BB starts 180ms exit animation (without removing DOM node yet) BEFORE composer.text updates
    beginVoiceBarExit(bar);
    await flushMutations();
    expect(slot.inspection.composer.text).toBe("");
    expect(slot.inspection.composer.focusCount).toBe(0);

    await slot.behavior.setComposerText("Первый абзац");
    expect(slot.inspection.composer.text).toBe("Первый абзац\n\n");
    expect(slot.inspection.composer.focusCount).toBe(1);

    // Removing the exited bar 180ms later must not double-append
    bar.remove();
    await flushMutations();
    expect(slot.inspection.composer.text).toBe("Первый абзац\n\n");
    expect(slot.inspection.composer.focusCount).toBe(1);

    // Case B: Second dictation where composer.text updates BEFORE exit animation starts
    const bar2 = mountVoiceBar(
      `<button aria-label="Stop and add to draft"></button>`,
      composerEl,
    );
    await flushMutations();
    bar2.innerHTML = `<button aria-label="Transcribing voice input" disabled></button>`;
    await flushMutations();
    await slot.behavior.setComposerText("Первый абзац\n\nВторой абзац");
    expect(slot.inspection.composer.text).toBe("Первый абзац\n\nВторой абзац");

    beginVoiceBarExit(bar2);
    await flushMutations();
    expect(slot.inspection.composer.text).toBe("Первый абзац\n\nВторой абзац\n\n");
    expect(slot.inspection.composer.focusCount).toBe(2);

    bar2.remove();
    await flushMutations();
    expect(slot.inspection.composer.focusCount).toBe(2);

    slot.lifecycle.unmount();
  });

  it("2. handles existing text, single trailing newline, and double trailing newline correctly", async () => {
    const app = await loadPluginApp(() => import("./app"));
    const slot = renderSlot(
      app.appOverlays[0]!,
      {},
      { composer: { text: "Контекст" } },
    );

    // Existing text without newline -> adds \n\n
    let bar = mountVoiceBar(
      `<button aria-label="Transcribing voice input" disabled></button>`,
    );
    await flushMutations();
    beginVoiceBarExit(bar);
    await flushMutations();
    await slot.behavior.setComposerText("Контекст дописан");
    bar.remove();
    await flushMutations();
    expect(slot.inspection.composer.text).toBe("Контекст дописан\n\n");
    expect(slot.inspection.composer.focusCount).toBe(1);

    // Text ending in single \n -> adds only one \n
    await slot.behavior.setComposerText("Строка");
    bar = mountVoiceBar(
      `<button aria-label="Transcribing voice input" disabled></button>`,
    );
    await flushMutations();
    await slot.behavior.setComposerText("Строка продолжение\n");
    beginVoiceBarExit(bar);
    await flushMutations();
    bar.remove();
    await flushMutations();
    expect(slot.inspection.composer.text).toBe("Строка продолжение\n\n");
    expect(slot.inspection.composer.focusCount).toBe(2);

    // Text already ending in \n\n -> inserts nothing, only focuses
    await slot.behavior.setComposerText("Абзац");
    bar = mountVoiceBar(
      `<button aria-label="Transcribing voice input" disabled></button>`,
    );
    await flushMutations();
    await slot.behavior.setComposerText("Абзац готов\n\n");
    beginVoiceBarExit(bar);
    await flushMutations();
    bar.remove();
    await flushMutations();
    expect(slot.inspection.composer.text).toBe("Абзац готов\n\n");
    expect(slot.inspection.composer.focusCount).toBe(3);

    slot.lifecycle.unmount();
  });

  it("3. does not append on Transcribing and sending, Send click, voice-send command, or onSubmitted", async () => {
    const app = await loadPluginApp(() => import("./app"));
    const slot = renderSlot(
      app.appOverlays[0]!,
      {},
      { composer: { text: "" } },
    );

    // 3a. Transcribing and sending (even if send fails and leaves text in composer)
    let bar = mountVoiceBar(
      `<button aria-label="Stop and add to draft"></button>`,
    );
    await flushMutations();
    bar.innerHTML = `<button aria-label="Transcribing and sending" disabled></button>`;
    await flushMutations();
    await slot.behavior.setComposerText("Ошибка отправки");
    beginVoiceBarExit(bar);
    await flushMutations();
    bar.remove();
    await flushMutations();
    expect(slot.inspection.composer.text).toBe("Ошибка отправки");
    expect(slot.inspection.composer.focusCount).toBe(0);

    // 3b. Clicking "Send voice input" directly
    await slot.behavior.setComposerText("");
    bar = mountVoiceBar(
      `<button aria-label="Stop and add to draft"></button>
       <button aria-label="Send voice input" id="send-btn"></button>`,
    );
    await flushMutations();
    fireEvent.click(document.getElementById("send-btn")!);
    beginVoiceBarExit(bar);
    await flushMutations();
    bar.remove();
    await flushMutations();
    await slot.behavior.setComposerText("Остаток после сбоя");
    expect(slot.inspection.composer.text).toBe("Остаток после сбоя");
    expect(slot.inspection.composer.focusCount).toBe(0);

    // 3c. voice-send command
    await slot.behavior.setComposerText("");
    bar = mountVoiceBar(
      `<button aria-label="Stop and add to draft"></button>
       <button aria-label="Send voice input"></button>`,
    );
    await flushMutations();
    const voiceSendCmd = app.commands.find((c) => c.id === "voice-send")!;
    voiceSendCmd.run({} as never);
    beginVoiceBarExit(bar);
    await flushMutations();
    bar.remove();
    await flushMutations();
    await slot.behavior.setComposerText("После команды send");
    expect(slot.inspection.composer.text).toBe("После команды send");
    expect(slot.inspection.composer.focusCount).toBe(0);

    slot.lifecycle.unmount();

    // 3d. composer.onSubmitted fires while voice UI is active
    const Overlay = app.appOverlays[0]!.component;
    let capturedComposer: ReturnType<typeof experimental_useActiveComposer> = null;
    const submitSlot = renderSlot(
      {
        component: () => {
          capturedComposer = experimental_useActiveComposer();
          return <Overlay />;
        },
      },
      {},
      { composer: { text: "Черновик" } },
    );

    const bar4 = mountVoiceBar(
      `<button aria-label="Transcribing voice input" disabled></button>`,
    );
    await flushMutations();
    await act(async () => {
      await capturedComposer!.submit();
    });
    beginVoiceBarExit(bar4);
    await flushMutations();
    bar4.remove();
    await flushMutations();
    await submitSlot.behavior.setComposerText("Текст после submit");
    expect(submitSlot.inspection.composer.text).toBe("Текст после submit");
    expect(submitSlot.inspection.composer.focusCount).toBe(0);

    submitSlot.lifecycle.unmount();
  });

  it("4. does not append on Cancel recording, empty transcription, timeout, or non-composer VoiceInputTextarea", async () => {
    vi.useFakeTimers();
    const app = await loadPluginApp(() => import("./app"));
    const slot = renderSlot(
      app.appOverlays[0]!,
      {},
      { composer: { text: "Исходник" } },
    );

    // Cancel recording click
    let bar = mountVoiceBar(
      `<button aria-label="Cancel recording" id="cancel-btn"></button>
       <button aria-label="Stop and add to draft"></button>`,
    );
    await flushMutations();
    fireEvent.click(document.getElementById("cancel-btn")!);
    beginVoiceBarExit(bar);
    await flushMutations();
    bar.remove();
    await flushMutations();
    expect(slot.inspection.composer.text).toBe("Исходник");
    expect(slot.inspection.composer.focusCount).toBe(0);

    // Empty / failed transcription -> timeout expires cleanly
    bar = mountVoiceBar(
      `<button aria-label="Transcribing voice input" disabled></button>`,
    );
    await flushMutations();
    beginVoiceBarExit(bar);
    await flushMutations();
    bar.remove();
    await flushMutations();

    await act(async () => {
      vi.advanceTimersByTime(1600);
    });
    await slot.behavior.setComposerText("Исходник позже");
    expect(slot.inspection.composer.text).toBe("Исходник позже");
    expect(slot.inspection.composer.focusCount).toBe(0);

    // Non-composer VoiceInputTextarea ("Stop and add text") must not trigger
    const otherVoice = document.createElement("div");
    otherVoice.innerHTML = `<button aria-label="Stop and add text"></button>`;
    document.body.appendChild(otherVoice);
    await flushMutations();
    otherVoice.remove();
    await flushMutations();
    await slot.behavior.setComposerText("Исходник позже ещё");
    expect(slot.inspection.composer.text).toBe("Исходник позже ещё");
    expect(slot.inspection.composer.focusCount).toBe(0);

    slot.lifecycle.unmount();
  });

  it("5. does not append when dictated text is inserted into the middle or before trailing \\n\\n", async () => {
    const app = await loadPluginApp(() => import("./app"));
    const slot = renderSlot(
      app.appOverlays[0]!,
      {},
      { composer: { text: "Привет мир" } },
    );

    // 5a. Mid-text insertion
    let bar = mountVoiceBar(
      `<button aria-label="Stop and add to draft"></button>`,
    );
    await flushMutations();
    bar.innerHTML = `<button aria-label="Transcribing voice input" disabled></button>`;
    await flushMutations();
    beginVoiceBarExit(bar);
    await flushMutations();
    bar.remove();
    await flushMutations();

    await slot.behavior.setComposerText("Привет добрый мир");
    expect(slot.inspection.composer.text).toBe("Привет добрый мир");
    expect(slot.inspection.composer.focusCount).toBe(0);

    // 5b. Insertion before trailing \n\n ("Привет|\n\n" -> "Привет мир\n\n")
    await slot.behavior.setComposerText("Привет\n\n");
    bar = mountVoiceBar(
      `<button aria-label="Transcribing voice input" disabled></button>`,
    );
    await flushMutations();
    await slot.behavior.setComposerText("Привет мир\n\n");
    beginVoiceBarExit(bar);
    await flushMutations();
    bar.remove();
    await flushMutations();
    expect(slot.inspection.composer.text).toBe("Привет мир\n\n");
    expect(slot.inspection.composer.focusCount).toBe(0);

    slot.lifecycle.unmount();
  });

  it("6. isolates split panes ([data-app-composer]), avoids stuck suppressed state, and ignores single-pane thread switch", async () => {
    const app = await loadPluginApp(() => import("./app"));
    const slot = renderSlot(
      app.appOverlays[0]!,
      {},
      {
        context: { projectId: "proj_1", threadId: "thr_1" },
        composer: { text: "" },
      },
    );

    // 6a. Single-pane thread switch while transcribing bar is still visible
    const singleBar = mountVoiceBar(
      `<button aria-label="Transcribing voice input" disabled></button>`,
    );
    await flushMutations();
    await slot.behavior.setComposerScope({
      kind: "thread",
      projectId: "proj_1",
      threadId: "thr_2",
      environmentId: null,
    });
    beginVoiceBarExit(singleBar);
    await flushMutations();
    singleBar.remove();
    await flushMutations();

    await slot.behavior.setComposerText("Текст в новом треде");
    expect(slot.inspection.composer.text).toBe("Текст в новом треде");
    expect(slot.inspection.composer.focusCount).toBe(0);

    // 6b. Two split panes: pane 1 is transcribing while user switches to pane 2 and dictates there
    await slot.behavior.setComposerScope({
      kind: "thread",
      projectId: "proj_1",
      threadId: "thr_1",
      environmentId: null,
    });
    await slot.behavior.setComposerText("");

    document.body.innerHTML = `
      <div data-app-composer id="pane-1">
        <textarea id="input-1"></textarea>
      </div>
      <div data-app-composer id="pane-2">
        <textarea id="input-2"></textarea>
      </div>
    `;
    const pane1 = document.getElementById("pane-1")!;
    const pane2 = document.getElementById("pane-2")!;
    const input1 = document.getElementById("input-1") as HTMLTextAreaElement;
    const input2 = document.getElementById("input-2") as HTMLTextAreaElement;

    // Start transcribing in pane 1
    input1.focus();
    const bar1 = mountVoiceBar(
      `<button aria-label="Transcribing voice input" disabled></button>`,
      pane1,
    );
    await flushMutations();

    // Switch focus and active composer to pane 2 (suppressed must NOT get stuck)
    input2.focus();
    await slot.behavior.setComposerScope({
      kind: "thread",
      projectId: "proj_1",
      threadId: "thr_2",
      environmentId: null,
    });
    await slot.behavior.setComposerText("");

    // Pane 1 finishing in background must NOT touch pane 2
    beginVoiceBarExit(bar1);
    await flushMutations();
    bar1.remove();
    await flushMutations();
    expect(slot.inspection.composer.text).toBe("");
    expect(slot.inspection.composer.focusCount).toBe(0);

    // Fresh dictation in pane 2 works cleanly
    const bar2 = mountVoiceBar(
      `<button aria-label="Stop and add to draft"></button>`,
      pane2,
    );
    await flushMutations();
    bar2.innerHTML = `<button aria-label="Transcribing voice input" disabled></button>`;
    await flushMutations();
    await slot.behavior.setComposerText("Диктовка во второй панели");
    beginVoiceBarExit(bar2);
    await flushMutations();
    bar2.remove();
    await flushMutations();

    expect(slot.inspection.composer.text).toBe("Диктовка во второй панели\n\n");
    expect(slot.inspection.composer.focusCount).toBe(1);

    slot.lifecycle.unmount();
  });

  it("7. cancels auto-paragraph on manual keydown/paste, but ignores F-keys and media keys", async () => {
    const app = await loadPluginApp(() => import("./app"));
    const slot = renderSlot(
      app.appOverlays[0]!,
      {},
      { composer: { text: "" } },
    );

    // 7a. F-keys and media keys during transcription must NOT cancel
    let bar = mountVoiceBar(
      `<button aria-label="Transcribing voice input" disabled></button>`,
    );
    await flushMutations();
    fireEvent.keyDown(window, { key: "F5" });
    fireEvent.keyDown(window, { key: "F12" });
    fireEvent.keyDown(window, { key: "AudioVolumeUp" });
    fireEvent.keyDown(window, { key: "MediaPlayPause" });
    await slot.behavior.setComposerText("После F-клавиш");
    beginVoiceBarExit(bar);
    await flushMutations();
    bar.remove();
    await flushMutations();
    expect(slot.inspection.composer.text).toBe("После F-клавиш\n\n");
    expect(slot.inspection.composer.focusCount).toBe(1);

    // 7b. Manual keydown during transcription cancels
    await slot.behavior.setComposerText("");
    bar = mountVoiceBar(
      `<button aria-label="Transcribing voice input" disabled></button>`,
    );
    await flushMutations();
    fireEvent.keyDown(window, { key: "a" });
    beginVoiceBarExit(bar);
    await flushMutations();
    bar.remove();
    await flushMutations();
    await slot.behavior.setComposerText("Диктовка");
    expect(slot.inspection.composer.text).toBe("Диктовка");
    expect(slot.inspection.composer.focusCount).toBe(1);

    // 7c. Manual paste while awaiting text delivery cancels
    await slot.behavior.setComposerText("");
    bar = mountVoiceBar(
      `<button aria-label="Transcribing voice input" disabled></button>`,
    );
    await flushMutations();
    beginVoiceBarExit(bar);
    await flushMutations();
    bar.remove();
    await flushMutations();
    fireEvent.paste(document);
    await slot.behavior.setComposerText("Вставленный текст");
    expect(slot.inspection.composer.text).toBe("Вставленный текст");
    expect(slot.inspection.composer.focusCount).toBe(1);

    slot.lifecycle.unmount();
  });

  it("8. disables observer when autoParagraphAfterVoice is false and handles live true -> false -> true toggles", async () => {
    const RealMutationObserver = globalThis.MutationObserver;
    let observerCreateCount = 0;
    let observerDisconnectCount = 0;
    class TrackingMutationObserver extends RealMutationObserver {
      constructor(callback: MutationCallback) {
        super(callback);
        observerCreateCount += 1;
      }
      override disconnect(): void {
        observerDisconnectCount += 1;
        super.disconnect();
      }
    }
    vi.stubGlobal("MutationObserver", TrackingMutationObserver);

    try {
      const app = await loadPluginApp(() => import("./app"));

      // 8a. Mounted with false -> MutationObserver is never constructed
      const disabledSlot = renderSlot(
        app.appOverlays[0]!,
        {},
        {
          settings: { autoParagraphAfterVoice: false },
          composer: { text: "" },
        },
      );
      expect(observerCreateCount).toBe(0);

      const barDisabled = mountVoiceBar(
        `<button aria-label="Transcribing voice input" disabled></button>`,
      );
      await flushMutations();
      beginVoiceBarExit(barDisabled);
      await flushMutations();
      barDisabled.remove();
      await flushMutations();
      await disabledSlot.behavior.setComposerText("Без автоабзаца");
      expect(disabledSlot.inspection.composer.text).toBe("Без автоабзаца");
      expect(disabledSlot.inspection.composer.focusCount).toBe(0);
      disabledSlot.lifecycle.unmount();

      // 8b. Live toggle true -> false -> true
      observerCreateCount = 0;
      observerDisconnectCount = 0;
      const liveSettings: Record<string, string | number | boolean> = {
        autoParagraphAfterVoice: true,
      };
      const slot = renderSlot(
        app.appOverlays[0]!,
        {},
        {
          settings: liveSettings,
          composer: { text: "" },
        },
      );
      expect(observerCreateCount).toBe(1);
      expect(observerDisconnectCount).toBe(0);

      // Enabled (true) -> works
      let bar = mountVoiceBar(
        `<button aria-label="Transcribing voice input" disabled></button>`,
      );
      await flushMutations();
      await slot.behavior.setComposerText("Включено");
      beginVoiceBarExit(bar);
      await flushMutations();
      bar.remove();
      await flushMutations();
      expect(slot.inspection.composer.text).toBe("Включено\n\n");
      expect(slot.inspection.composer.focusCount).toBe(1);

      // Toggle to false -> disconnects observer, ignores dictation
      liveSettings.autoParagraphAfterVoice = false;
      await slot.behavior.setComposerText("");
      expect(observerDisconnectCount).toBe(1);
      bar = mountVoiceBar(
        `<button aria-label="Transcribing voice input" disabled></button>`,
      );
      await flushMutations();
      await slot.behavior.setComposerText("Выключено");
      beginVoiceBarExit(bar);
      await flushMutations();
      bar.remove();
      await flushMutations();
      expect(slot.inspection.composer.text).toBe("Выключено");
      expect(slot.inspection.composer.focusCount).toBe(1);

      // Toggle back to true -> recreates observer and works again
      liveSettings.autoParagraphAfterVoice = true;
      await slot.behavior.setComposerText("");
      expect(observerCreateCount).toBe(2);
      bar = mountVoiceBar(
        `<button aria-label="Transcribing voice input" disabled></button>`,
      );
      await flushMutations();
      await slot.behavior.setComposerText("Снова включено");
      beginVoiceBarExit(bar);
      await flushMutations();
      bar.remove();
      await flushMutations();
      expect(slot.inspection.composer.text).toBe("Снова включено\n\n");
      expect(slot.inspection.composer.focusCount).toBe(2);

      slot.lifecycle.unmount();
      expect(observerDisconnectCount).toBe(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("9. does not insert or steal focus when a modal dialog is open", async () => {
    const app = await loadPluginApp(() => import("./app"));
    const slot = renderSlot(
      app.appOverlays[0]!,
      {},
      { composer: { text: "" } },
    );

    const bar = mountVoiceBar(
      `<button aria-label="Transcribing voice input" disabled></button>`,
    );
    await flushMutations();

    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.appendChild(dialog);

    beginVoiceBarExit(bar);
    await flushMutations();
    bar.remove();
    await flushMutations();
    await slot.behavior.setComposerText("Текст за модалкой");

    expect(slot.inspection.composer.text).toBe("Текст за модалкой");
    expect(slot.inspection.composer.focusCount).toBe(0);

    slot.lifecycle.unmount();
  });

  it("10. skips target.closest on document clicks while idle, but still cancels on Cancel click during active recording", async () => {
    const app = await loadPluginApp(() => import("./app"));
    const slot = renderSlot(
      app.appOverlays[0]!,
      {},
      { composer: { text: "" } },
    );

    const unrelatedBtn = document.createElement("button");
    unrelatedBtn.textContent = "Ordinary click";
    document.body.appendChild(unrelatedBtn);

    const idleClosestSpy = vi.spyOn(unrelatedBtn, "closest");
    fireEvent.click(unrelatedBtn);
    expect(idleClosestSpy).not.toHaveBeenCalled();

    // Start recording -> clicking Cancel recording still checks closest and cancels auto-paragraph
    const bar = mountVoiceBar(
      `<button aria-label="Cancel recording" id="cancel-active"></button>
       <button aria-label="Stop and add to draft"></button>`,
    );
    await flushMutations();

    const cancelBtn = document.getElementById("cancel-active")!;
    const activeClosestSpy = vi.spyOn(cancelBtn, "closest");
    fireEvent.click(cancelBtn);
    expect(activeClosestSpy).toHaveBeenCalledWith(
      expect.stringContaining('button[aria-label="Cancel recording"]'),
    );

    // While suppressed, further document clicks also skip closest
    fireEvent.click(unrelatedBtn);
    expect(idleClosestSpy).not.toHaveBeenCalled();

    beginVoiceBarExit(bar);
    await flushMutations();
    bar.remove();
    await flushMutations();
    await slot.behavior.setComposerText("После отмены");
    expect(slot.inspection.composer.text).toBe("После отмены");
    expect(slot.inspection.composer.focusCount).toBe(0);

    slot.lifecycle.unmount();
  });
});
