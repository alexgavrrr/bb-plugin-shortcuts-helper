// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import serverPlugin from "./server";
import {
  INITIAL_VOICE_SESSION_STATE,
  computeParagraphSuffix,
  detectVoiceDomPhase,
  isUserEditingKeyDown,
  isVoiceTextAppendedAtEnd,
  mutationMayAffectVoiceControls,
  onAwaitTimerExpired,
  onComposerChange,
  onVoiceDomPhaseChange,
  onVoiceSessionCancelled,
  type VoiceValidationContext,
} from "./voice-paragraph";

function makeCtx(
  overrides: Partial<VoiceValidationContext> = {},
): VoiceValidationContext {
  return {
    enabled: true,
    hasOpenDialog: false,
    composer: { key: "thread:t1", text: "" },
    ...overrides,
  };
}

describe("server plugin settings", () => {
  it("defines autoParagraphAfterVoice boolean setting with default true and touches no other server APIs", () => {
    const define = vi.fn();
    const bb = new Proxy(
      { settings: { define } },
      {
        get(target, prop) {
          if (prop === "settings") return target.settings;
          throw new Error(`Unexpected server API access: ${String(prop)}`);
        },
      },
    ) as unknown as BbPluginApi;

    serverPlugin(bb);

    expect(define).toHaveBeenCalledTimes(1);
    expect(define).toHaveBeenCalledWith({
      autoParagraphAfterVoice: {
        type: "boolean",
        label: "После диктовки начинать новый абзац",
        description:
          "Добавлять пустую строку (\\n\\n) и возвращать курсор в конец черновика после завершения голосовой диктовки.",
        default: true,
      },
    });
  });
});

describe("voice-paragraph pure helpers", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("detects strict end-append and rejects insertion before trailing newlines", () => {
    expect(isVoiceTextAppendedAtEnd("", "Привет")).toBe(true);
    expect(isVoiceTextAppendedAtEnd("   \n", "Привет")).toBe(true);
    expect(isVoiceTextAppendedAtEnd("Привет", "Привет мир")).toBe(true);
    expect(isVoiceTextAppendedAtEnd("Привет ", "Привет мир")).toBe(true);
    expect(isVoiceTextAppendedAtEnd("Привет\n\n", "Привет\n\nВторой абзац")).toBe(
      true,
    );

    // Must reject insertion BEFORE trailing newlines (e.g. caret at "Привет|\n\n")
    expect(isVoiceTextAppendedAtEnd("Привет\n\n", "Привет мир\n\n")).toBe(false);
    expect(isVoiceTextAppendedAtEnd("Привет\n", "Привет мир\n")).toBe(false);

    // Must reject unchanged, whitespace-only, mid-text insertion, replacement, shrink
    expect(isVoiceTextAppendedAtEnd("", "")).toBe(false);
    expect(isVoiceTextAppendedAtEnd("", "   \n")).toBe(false);
    expect(isVoiceTextAppendedAtEnd("Привет", "Привет")).toBe(false);
    expect(isVoiceTextAppendedAtEnd("Привет", "Привет   ")).toBe(false);
    expect(isVoiceTextAppendedAtEnd("Привет\n", "Привет\n\n")).toBe(false);
    expect(isVoiceTextAppendedAtEnd("Привет мир", "Привет добрый мир")).toBe(
      false,
    );
    expect(isVoiceTextAppendedAtEnd("Привет мир", "Привет всем")).toBe(false);
    expect(isVoiceTextAppendedAtEnd("Привет мир", "Привет")).toBe(false);
    expect(
      isVoiceTextAppendedAtEnd("Первый\n\nВторой", "Первый раз\n\nВторой"),
    ).toBe(false);
  });

  it("computes the minimal paragraph suffix without duplicating newlines", () => {
    expect(computeParagraphSuffix("Привет")).toBe("\n\n");
    expect(computeParagraphSuffix("Привет ")).toBe("\n\n");
    expect(computeParagraphSuffix("Привет\n")).toBe("\n");
    expect(computeParagraphSuffix("Привет\r\n")).toBe("\n");
    expect(computeParagraphSuffix("Привет\n\n")).toBe("");
    expect(computeParagraphSuffix("Привет\n\n\n")).toBe("");
    expect(computeParagraphSuffix("Привет\r\n\r\n")).toBe("");
  });

  it("uses an explicit whitelist for user editing keys, ignoring F-keys, media keys, modifiers, and hotkeys", () => {
    for (const key of [
      "a",
      " ",
      "Backspace",
      "Delete",
      "Enter",
      "Tab",
      "Escape",
      "ArrowLeft",
      "ArrowRight",
      "ArrowUp",
      "ArrowDown",
      "Home",
      "End",
      "PageUp",
      "PageDown",
    ]) {
      expect(
        isUserEditingKeyDown({
          key,
          defaultPrevented: false,
          altKey: false,
          ctrlKey: false,
          metaKey: false,
        }),
      ).toBe(true);
    }

    for (const key of [
      "F1",
      "F5",
      "F12",
      "AudioVolumeUp",
      "AudioVolumeDown",
      "AudioVolumeMute",
      "MediaPlayPause",
      "Shift",
      "Control",
      "Alt",
      "Meta",
      "CapsLock",
      "Unidentified",
    ]) {
      expect(
        isUserEditingKeyDown({
          key,
          defaultPrevented: false,
          altKey: false,
          ctrlKey: false,
          metaKey: false,
        }),
      ).toBe(false);
    }

    // Hotkeys like Opt+V, Opt+Space, or handled shortcuts must not cancel recording
    expect(
      isUserEditingKeyDown({
        key: "v",
        defaultPrevented: false,
        altKey: true,
        ctrlKey: false,
        metaKey: false,
      }),
    ).toBe(false);
    expect(
      isUserEditingKeyDown({
        key: "\u00a0",
        defaultPrevented: true,
        altKey: true,
        ctrlKey: false,
        metaKey: false,
      }),
    ).toBe(false);
    expect(
      isUserEditingKeyDown({
        key: "a",
        defaultPrevented: true,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
      }),
    ).toBe(false);
  });

  it("detects voice DOM phases strictly inside [data-promptbox-voice-controls] and respects exiting/inert/aria-hidden", () => {
    expect(detectVoiceDomPhase(document)).toBe("idle");

    // Non-composer VoiceInputTextarea ("Stop and add text") outside [data-promptbox-voice-controls] is ignored
    document.body.innerHTML = `<button aria-label="Stop and add text"></button>`;
    expect(detectVoiceDomPhase(document)).toBe("idle");

    // Bare button outside [data-promptbox-voice-controls] is ignored
    document.body.innerHTML = `<button aria-label="Stop and add to draft"></button>`;
    expect(detectVoiceDomPhase(document)).toBe("idle");

    // Inside [data-promptbox-voice-controls]
    document.body.innerHTML = `
      <div data-promptbox-voice-controls>
        <button aria-label="Stop and add to draft"></button>
      </div>
    `;
    expect(detectVoiceDomPhase(document)).toBe("recording");

    document.body.innerHTML = `
      <div data-promptbox-voice-controls>
        <button aria-label="Transcribing voice input" disabled></button>
      </div>
    `;
    expect(detectVoiceDomPhase(document)).toBe("transcribing_insert");

    document.body.innerHTML = `
      <div data-promptbox-voice-controls>
        <button aria-label="Transcribing and sending" disabled></button>
      </div>
    `;
    expect(detectVoiceDomPhase(document)).toBe("transcribing_send");

    // Exiting 180ms animation wrapper with data-voice-transition="exiting" / aria-hidden / inert -> idle
    document.body.innerHTML = `
      <div data-promptbox-voice-controls data-voice-transition="exiting" aria-hidden="true" inert>
        <button aria-label="Transcribing voice input" disabled></button>
      </div>
    `;
    expect(detectVoiceDomPhase(document)).toBe("idle");

    // Only data-voice-transition="exiting" without aria-hidden -> still idle
    document.body.innerHTML = `
      <div data-promptbox-voice-controls data-voice-transition="exiting">
        <button aria-label="Transcribing voice input" disabled></button>
      </div>
    `;
    expect(detectVoiceDomPhase(document)).toBe("idle");
  });

  it("scopes DOM phase detection to focused [data-app-composer] in split panes", () => {
    document.body.innerHTML = `
      <div data-app-composer id="pane-1">
        <textarea id="input-1"></textarea>
        <div data-promptbox-voice-controls>
          <button aria-label="Transcribing voice input" disabled></button>
        </div>
      </div>
      <div data-app-composer id="pane-2">
        <textarea id="input-2"></textarea>
      </div>
    `;

    // Focus in pane-1 -> sees pane-1 transcribing
    (document.getElementById("input-1") as HTMLTextAreaElement).focus();
    expect(detectVoiceDomPhase(document)).toBe("transcribing_insert");

    // Focus in pane-2 -> sees pane-2 idle even while pane-1 is transcribing
    (document.getElementById("input-2") as HTMLTextAreaElement).focus();
    expect(detectVoiceDomPhase(document)).toBe("idle");

    // Focus outside composers -> falls back to the single active voice controls bar (pane-1)
    (document.getElementById("input-2") as HTMLTextAreaElement).blur();
    expect(detectVoiceDomPhase(document)).toBe("transcribing_insert");
  });

  it("filters unrelated DOM mutations in O(1) while catching voice wrapper, buttons, and data-voice-transition", () => {
    const p = document.createElement("p");
    p.textContent = "Streaming assistant text";
    const unrelatedRecord = {
      type: "childList",
      target: document.body,
      addedNodes: [p] as unknown as NodeList,
      removedNodes: [] as unknown as NodeList,
      oldValue: null,
      attributeName: null,
    } as unknown as MutationRecord;
    expect(mutationMayAffectVoiceControls([unrelatedRecord])).toBe(false);

    const wrapper = document.createElement("div");
    wrapper.setAttribute("data-promptbox-voice-controls", "");
    const wrapperRecord = {
      type: "childList",
      target: document.body,
      addedNodes: [wrapper] as unknown as NodeList,
      removedNodes: [] as unknown as NodeList,
      oldValue: null,
      attributeName: null,
    } as unknown as MutationRecord;
    expect(mutationMayAffectVoiceControls([wrapperRecord])).toBe(true);

    const transitionRecord = {
      type: "attributes",
      attributeName: "data-voice-transition",
      target: wrapper,
      addedNodes: [] as unknown as NodeList,
      removedNodes: [] as unknown as NodeList,
      oldValue: null,
    } as unknown as MutationRecord;
    expect(mutationMayAffectVoiceControls([transitionRecord])).toBe(true);

    const btn = document.createElement("button");
    btn.setAttribute("aria-label", "Start voice input");
    const attrSwapRecord = {
      type: "attributes",
      attributeName: "aria-label",
      target: btn,
      addedNodes: [] as unknown as NodeList,
      removedNodes: [] as unknown as NodeList,
      oldValue: "Transcribing voice input",
    } as unknown as MutationRecord;
    expect(mutationMayAffectVoiceControls([attrSwapRecord])).toBe(true);
    expect(
      mutationMayAffectVoiceControls([attrSwapRecord], { idle: true }),
    ).toBe(false);
  });

  it("avoids getElementsByTagName('button') on streaming/table/chat DOM mutations and skips idle removals", () => {
    const p = document.createElement("p");
    p.innerHTML = "Streaming <strong>assistant</strong> token";
    const pGetByTag = vi.spyOn(p, "getElementsByTagName");
    const pQuery = vi.spyOn(p, "querySelector");

    const table = document.createElement("table");
    table.innerHTML = "<tbody><tr><td>123</td></tr></tbody>";
    const tableGetByTag = vi.spyOn(table, "getElementsByTagName");
    const tableQuery = vi.spyOn(table, "querySelector");

    const leafDiv = document.createElement("div");
    leafDiv.textContent = "Streaming text chunk";
    const leafDivQuery = vi.spyOn(leafDiv, "querySelector");
    const leafDivGetByTag = vi.spyOn(leafDiv, "getElementsByTagName");

    const chatDiv = document.createElement("div");
    chatDiv.innerHTML = '<p>Reply</p><button aria-label="Copy">Copy</button>';
    const chatGetByTag = vi.spyOn(chatDiv, "getElementsByTagName");

    const removedThread = document.createElement("div");
    removedThread.innerHTML =
      '<div data-promptbox-voice-controls><button aria-label="Stop and add to draft"></button></div>';
    const removedQuery = vi.spyOn(removedThread, "querySelector");

    const streamingRecords = [
      {
        type: "childList",
        target: document.body,
        addedNodes: [p, table, leafDiv, chatDiv] as unknown as NodeList,
        removedNodes: [removedThread] as unknown as NodeList,
        oldValue: null,
        attributeName: null,
      } as unknown as MutationRecord,
    ];

    expect(
      mutationMayAffectVoiceControls(streamingRecords, { idle: true }),
    ).toBe(false);
    expect(pGetByTag).not.toHaveBeenCalled();
    expect(pQuery).not.toHaveBeenCalled();
    expect(tableGetByTag).not.toHaveBeenCalled();
    expect(tableQuery).not.toHaveBeenCalled();
    expect(leafDivGetByTag).not.toHaveBeenCalled();
    expect(leafDivQuery).not.toHaveBeenCalled();
    expect(chatGetByTag).not.toHaveBeenCalledWith("button");
    expect(removedQuery).not.toHaveBeenCalled();

    // Active session still detects removed voice controls
    expect(
      mutationMayAffectVoiceControls(streamingRecords, { idle: false }),
    ).toBe(true);

    // Still detects nested voice controls added inside a composer wrapper while idle
    const composer = document.createElement("div");
    composer.innerHTML =
      '<div data-promptbox-voice-controls><button aria-label="Stop and add to draft"></button></div>';
    expect(
      mutationMayAffectVoiceControls(
        [
          {
            type: "childList",
            target: document.body,
            addedNodes: [composer] as unknown as NodeList,
            removedNodes: [] as unknown as NodeList,
            oldValue: null,
            attributeName: null,
          } as unknown as MutationRecord,
        ],
        { idle: true },
      ),
    ).toBe(true);

    // Still detects active voice button added inside an existing voice controls bar
    const controls = document.createElement("div");
    controls.setAttribute("data-promptbox-voice-controls", "");
    const wrappedBtn = document.createElement("span");
    wrappedBtn.innerHTML =
      '<button aria-label="Stop and add to draft"></button>';
    expect(
      mutationMayAffectVoiceControls(
        [
          {
            type: "childList",
            target: controls,
            addedNodes: [wrappedBtn] as unknown as NodeList,
            removedNodes: [] as unknown as NodeList,
            oldValue: null,
            attributeName: null,
          } as unknown as MutationRecord,
        ],
        { idle: true },
      ),
    ).toBe(true);
  });
});

describe("voice-paragraph state machine", () => {
  it("appends \\n\\n when text arrives before transcribing exits", () => {
    let res = onVoiceDomPhaseChange(
      INITIAL_VOICE_SESSION_STATE,
      "recording",
      makeCtx({ composer: { key: "thread:1", text: "" } }),
    );
    expect(res.state.kind).toBe("recording");

    res = onVoiceDomPhaseChange(
      res.state,
      "transcribing_insert",
      makeCtx({ composer: { key: "thread:1", text: "" } }),
    );
    expect(res.state.kind).toBe("transcribing_insert");

    res = onComposerChange(
      res.state,
      makeCtx({ composer: { key: "thread:1", text: "Привет мир" } }),
      "transcribing_insert",
    );
    expect(res.state.kind).toBe("transcribing_insert");
    expect(res.action).toEqual({ type: "none" });

    res = onVoiceDomPhaseChange(
      res.state,
      "idle",
      makeCtx({ composer: { key: "thread:1", text: "Привет мир" } }),
    );
    expect(res.state).toEqual({ kind: "idle" });
    expect(res.action).toEqual({
      type: "append_and_focus",
      suffix: "\n\n",
      composerKey: "thread:1",
    });

    res = onComposerChange(
      res.state,
      makeCtx({ composer: { key: "thread:1", text: "Привет мир\n\n" } }),
      "idle",
    );
    expect(res.action).toEqual({ type: "none" });
  });

  it("waits for delayed text delivery after transcribing exits and expires cleanly on error", () => {
    let res = onVoiceDomPhaseChange(
      INITIAL_VOICE_SESSION_STATE,
      "transcribing_insert",
      makeCtx({ composer: { key: "thread:1", text: "Начало" } }),
    );
    expect(res.state.kind).toBe("transcribing_insert");

    res = onVoiceDomPhaseChange(
      res.state,
      "idle",
      makeCtx({ composer: { key: "thread:1", text: "Начало" } }),
    );
    expect(res.state.kind).toBe("awaiting_text");
    expect(res.action).toEqual({ type: "start_await_timer" });

    const delivered = onComposerChange(
      res.state,
      makeCtx({ composer: { key: "thread:1", text: "Начало продолжение" } }),
      "idle",
    );
    expect(delivered.state).toEqual({ kind: "idle" });
    expect(delivered.action).toEqual({
      type: "append_and_focus",
      suffix: "\n\n",
      composerKey: "thread:1",
    });

    const expired = onAwaitTimerExpired(res.state);
    expect(expired.state).toEqual({ kind: "idle" });
    expect(expired.action).toEqual({ type: "none" });
  });

  it("handles fast transcription (recording -> idle without transcribing phase)", () => {
    let res = onVoiceDomPhaseChange(
      INITIAL_VOICE_SESSION_STATE,
      "recording",
      makeCtx({ composer: { key: "thread:1", text: "" } }),
    );
    res = onVoiceDomPhaseChange(
      res.state,
      "idle",
      makeCtx({ composer: { key: "thread:1", text: "Быстро" } }),
    );
    expect(res.state).toEqual({ kind: "idle" });
    expect(res.action).toEqual({
      type: "append_and_focus",
      suffix: "\n\n",
      composerKey: "thread:1",
    });
  });

  it("suppresses transcribing_send and stays suppressed for the same composer until idle", () => {
    let res = onVoiceDomPhaseChange(
      INITIAL_VOICE_SESSION_STATE,
      "recording",
      makeCtx({ composer: { key: "thread:1", text: "" } }),
    );
    res = onVoiceDomPhaseChange(
      res.state,
      "transcribing_send",
      makeCtx({ composer: { key: "thread:1", text: "" } }),
    );
    expect(res.state).toEqual({ kind: "suppressed", composerKey: "thread:1" });

    res = onVoiceDomPhaseChange(
      res.state,
      "idle",
      makeCtx({ composer: { key: "thread:1", text: "Неотправленный текст" } }),
    );
    expect(res.state).toEqual({ kind: "idle" });
    expect(res.action).toEqual({ type: "none" });
  });

  it("does not re-arm on same composer after cancel, but clears suppressed when switching to an idle split pane", () => {
    let res = onVoiceDomPhaseChange(
      INITIAL_VOICE_SESSION_STATE,
      "transcribing_insert",
      makeCtx({ composer: { key: "thread:1", text: "" } }),
    );
    res = onVoiceSessionCancelled(res.state, "transcribing_insert", "thread:1");
    expect(res.state).toEqual({ kind: "suppressed", composerKey: "thread:1" });

    // Same composer stays suppressed across DOM updates
    res = onVoiceDomPhaseChange(
      res.state,
      "transcribing_insert",
      makeCtx({ composer: { key: "thread:1", text: "" } }),
    );
    expect(res.state).toEqual({ kind: "suppressed", composerKey: "thread:1" });

    // Switching to another idle split pane clears suppressed so pane 2 can dictate immediately
    res = onComposerChange(
      res.state,
      makeCtx({ composer: { key: "thread:2", text: "" } }),
      "idle",
    );
    expect(res.state).toEqual({ kind: "idle" });
  });

  it("ignores thread switch, mid-text insert, open dialog, and disabled setting", () => {
    // Thread switch in single pane while transcribing bar is still visible -> stays suppressed
    let res = onVoiceDomPhaseChange(
      INITIAL_VOICE_SESSION_STATE,
      "transcribing_insert",
      makeCtx({ composer: { key: "thread:1", text: "A" } }),
    );
    res = onComposerChange(
      res.state,
      makeCtx({ composer: { key: "thread:2", text: "B" } }),
      "transcribing_insert",
    );
    expect(res.state).toEqual({ kind: "suppressed", composerKey: "thread:2" });

    // Open modal dialog
    res = onVoiceDomPhaseChange(
      INITIAL_VOICE_SESSION_STATE,
      "transcribing_insert",
      makeCtx({ composer: { key: "thread:1", text: "" } }),
    );
    res = onVoiceDomPhaseChange(
      res.state,
      "idle",
      makeCtx({
        hasOpenDialog: true,
        composer: { key: "thread:1", text: "Голос" },
      }),
    );
    expect(res.state).toEqual({ kind: "idle" });
    expect(res.action).toEqual({ type: "none" });

    // Mid-text insertion before trailing \n\n
    res = onVoiceDomPhaseChange(
      INITIAL_VOICE_SESSION_STATE,
      "transcribing_insert",
      makeCtx({ composer: { key: "thread:1", text: "Привет\n\n" } }),
    );
    res = onVoiceDomPhaseChange(
      res.state,
      "idle",
      makeCtx({ composer: { key: "thread:1", text: "Привет мир\n\n" } }),
    );
    expect(res.state).toEqual({ kind: "idle" });
    expect(res.action).toEqual({ type: "none" });

    // Disabled setting
    res = onVoiceDomPhaseChange(
      INITIAL_VOICE_SESSION_STATE,
      "recording",
      makeCtx({ enabled: false }),
    );
    expect(res.state).toEqual({ kind: "idle" });
  });
});
