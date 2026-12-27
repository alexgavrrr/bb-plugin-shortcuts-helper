export type VoiceDomPhase =
  | "idle"
  | "recording"
  | "transcribing_insert"
  | "transcribing_send";

export type VoiceSessionState =
  | { kind: "idle" }
  | {
      kind: "recording";
      composerKey: string;
      baselineText: string;
    }
  | {
      kind: "transcribing_insert";
      composerKey: string;
      baselineText: string;
    }
  | {
      kind: "awaiting_text";
      composerKey: string;
      baselineText: string;
    }
  | {
      kind: "suppressed";
      composerKey: string | null;
    };

export interface VoiceComposerSnapshot {
  key: string;
  text: string;
}

export interface VoiceValidationContext {
  enabled: boolean;
  hasOpenDialog: boolean;
  composer: VoiceComposerSnapshot | null;
}

export type VoiceTransitionAction =
  | { type: "none" }
  | { type: "start_await_timer" }
  | { type: "cancel_await_timer" }
  | {
      type: "append_and_focus";
      suffix: "" | "\n" | "\n\n";
      composerKey: string;
    };

export interface VoiceTransitionResult {
  state: VoiceSessionState;
  action: VoiceTransitionAction;
}

export const VOICE_TEXT_DELIVERY_TIMEOUT_MS = 1500;

export const VOICE_CONTROLS_ATTR = "data-promptbox-voice-controls";
export const VOICE_CONTROLS_SELECTOR = `[${VOICE_CONTROLS_ATTR}]`;
export const COMPOSER_CONTAINER_SELECTOR = "[data-app-composer]";

const HIDDEN_OR_EXITING_ANCESTOR_SELECTOR =
  '[aria-hidden="true"], [inert], [data-voice-transition="exiting"]';

export const VOICE_CANCEL_OR_SEND_SELECTOR = [
  `${VOICE_CONTROLS_SELECTOR} button[aria-label="Send voice input"]`,
  `${VOICE_CONTROLS_SELECTOR} button[aria-label="Cancel recording"]`,
  `${VOICE_CONTROLS_SELECTOR} button[aria-label="Cancel transcription"]`,
].join(", ");

const VOICE_RECORDING_LABELS = new Set([
  "Stop and add to draft",
  "Send voice input",
  "Cancel recording",
]);

const VOICE_ACTIVE_LABELS = new Set([
  "Stop and add to draft",
  "Send voice input",
  "Cancel recording",
  "Transcribing voice input",
  "Transcribing and sending",
]);

const EDITING_CONTROL_KEYS = new Set([
  "Backspace",
  "Delete",
  "Enter",
  "Tab",
  "Escape",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
]);

export const INITIAL_VOICE_SESSION_STATE: VoiceSessionState = { kind: "idle" };

function isActiveVoiceLabel(label: string | null | undefined): boolean {
  return typeof label === "string" && VOICE_ACTIVE_LABELS.has(label);
}

function isVisibleVoiceElement(el: Element): boolean {
  if (el.closest(HIDDEN_OR_EXITING_ANCESTOR_SELECTOR) !== null) {
    return false;
  }
  const style =
    typeof window !== "undefined" &&
    typeof window.getComputedStyle === "function"
      ? window.getComputedStyle(el)
      : null;
  if (style && (style.display === "none" || style.visibility === "hidden")) {
    return false;
  }
  return true;
}

function detectPhaseInControlsContainer(container: Element): VoiceDomPhase {
  if (!isVisibleVoiceElement(container)) return "idle";
  const buttons = container.getElementsByTagName("button");
  let hasInsert = false;
  let hasRecording = false;

  for (let i = 0; i < buttons.length; i += 1) {
    const btn = buttons.item(i);
    if (!btn || !isVisibleVoiceElement(btn)) continue;
    const label = btn.getAttribute("aria-label");
    if (label === "Transcribing and sending") {
      return "transcribing_send";
    }
    if (label === "Transcribing voice input") {
      hasInsert = true;
    } else if (label !== null && VOICE_RECORDING_LABELS.has(label)) {
      hasRecording = true;
    }
  }

  if (hasInsert) return "transcribing_insert";
  if (hasRecording) return "recording";
  return "idle";
}

function phasePriority(phase: VoiceDomPhase): number {
  switch (phase) {
    case "transcribing_send":
      return 3;
    case "transcribing_insert":
      return 2;
    case "recording":
      return 1;
    case "idle":
      return 0;
  }
}

function detectPhaseWithin(scope: ParentNode): VoiceDomPhase {
  if (scope instanceof Element && scope.matches(VOICE_CONTROLS_SELECTOR)) {
    return detectPhaseInControlsContainer(scope);
  }
  const containers = scope.querySelectorAll(VOICE_CONTROLS_SELECTOR);
  let best: VoiceDomPhase = "idle";
  for (let i = 0; i < containers.length; i += 1) {
    const container = containers.item(i);
    if (!container) continue;
    const phase = detectPhaseInControlsContainer(container);
    if (phasePriority(phase) > phasePriority(best)) {
      best = phase;
      if (best === "transcribing_send") return best;
    }
  }
  return best;
}

/**
 * Detects the voice controls phase strictly inside `[data-promptbox-voice-controls]`,
 * scoped to the active `[data-app-composer]` around `document.activeElement` when
 * available, or falling back to a single unambiguous active controls container.
 */
export function detectVoiceDomPhase(
  root: Document | Element = document,
): VoiceDomPhase {
  if (root instanceof Element) {
    return detectPhaseWithin(root);
  }

  const focusedComposer =
    root.activeElement instanceof Element
      ? root.activeElement.closest(COMPOSER_CONTAINER_SELECTOR)
      : null;
  if (focusedComposer !== null) {
    return detectPhaseWithin(focusedComposer);
  }

  const containers = root.querySelectorAll(VOICE_CONTROLS_SELECTOR);
  let singleActivePhase: VoiceDomPhase | null = null;
  for (let i = 0; i < containers.length; i += 1) {
    const container = containers.item(i);
    if (!container) continue;
    const phase = detectPhaseInControlsContainer(container);
    if (phase === "idle") continue;
    if (singleActivePhase !== null) {
      // Multiple active voice controls across split panes with focus outside composers: ambiguous.
      return "idle";
    }
    singleActivePhase = phase;
  }
  return singleActivePhase ?? "idle";
}

export interface MutationFilterOptions {
  idle?: boolean;
}

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

const NON_VOICE_CONTAINER_TAGS = new Set([
  "P",
  "CODE",
  "PRE",
  "A",
  "STRONG",
  "EM",
  "B",
  "I",
  "U",
  "S",
  "DEL",
  "INS",
  "MARK",
  "SMALL",
  "SUB",
  "SUP",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "UL",
  "OL",
  "LI",
  "DL",
  "DT",
  "DD",
  "TABLE",
  "THEAD",
  "TBODY",
  "TFOOT",
  "TR",
  "TD",
  "TH",
  "COLGROUP",
  "CAPTION",
  "BLOCKQUOTE",
  "SVG",
  "G",
  "LABEL",
  "KBD",
  "SAMP",
  "FIGURE",
  "FIGCAPTION",
  "TIME",
  "ABBR",
]);

function subtreeHasActiveVoiceButton(el: Element): boolean {
  const buttons = el.getElementsByTagName("button");
  for (let i = 0; i < buttons.length; i += 1) {
    const btn = buttons.item(i);
    if (btn && isActiveVoiceLabel(btn.getAttribute("aria-label"))) {
      return true;
    }
  }
  return false;
}

function nodeListMayAffectVoiceControls(
  nodes: NodeList,
  getTargetInVoiceControls: () => boolean,
): boolean {
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i]!;
    if (!(node instanceof Element)) continue;

    if (node.hasAttribute(VOICE_CONTROLS_ATTR)) return true;

    if (node instanceof HTMLButtonElement) {
      if (
        isActiveVoiceLabel(node.getAttribute("aria-label")) &&
        getTargetInVoiceControls()
      ) {
        return true;
      }
      continue;
    }

    // Leaf non-button elements (e.g. <p>text</p>, <span>token</span>, <td>1</td>)
    // cannot contain voice controls or buttons.
    if (node.firstElementChild === null) continue;
    if (node.namespaceURI === SVG_NAMESPACE) continue;

    const tag = node.tagName;
    if (tag === "SPAN") {
      if (getTargetInVoiceControls() && subtreeHasActiveVoiceButton(node)) {
        return true;
      }
      continue;
    }
    if (NON_VOICE_CONTAINER_TAGS.has(tag)) continue;

    if (getTargetInVoiceControls()) {
      if (subtreeHasActiveVoiceButton(node)) return true;
    } else if (node.querySelector(VOICE_CONTROLS_SELECTOR) !== null) {
      return true;
    }
  }
  return false;
}

/**
 * Fast O(1)-common-case filter for MutationObserver records so chat streaming
 * and unrelated UI updates do not scan buttons or the whole document.
 */
export function mutationMayAffectVoiceControls(
  records: readonly MutationRecord[],
  options: MutationFilterOptions = {},
): boolean {
  const isIdle = options.idle === true;

  for (let i = 0; i < records.length; i += 1) {
    const record = records[i]!;
    if (record.type === "attributes") {
      if (record.attributeName === "data-voice-transition") {
        if (
          isIdle &&
          record.target instanceof Element &&
          record.target.getAttribute("data-voice-transition") === "exiting"
        ) {
          continue;
        }
        return true;
      }
      if (record.target instanceof HTMLButtonElement) {
        if (
          isActiveVoiceLabel(record.target.getAttribute("aria-label")) ||
          (!isIdle && isActiveVoiceLabel(record.oldValue))
        ) {
          return true;
        }
      }
      continue;
    }
    if (record.type === "childList") {
      if (
        record.addedNodes.length === 0 &&
        (isIdle || record.removedNodes.length === 0)
      ) {
        continue;
      }

      let targetInVoiceControls: boolean | null = null;
      const getTargetInVoiceControls = (): boolean => {
        if (targetInVoiceControls === null) {
          targetInVoiceControls =
            record.target instanceof Element &&
            record.target.closest(VOICE_CONTROLS_SELECTOR) !== null;
        }
        return targetInVoiceControls;
      };

      if (
        nodeListMayAffectVoiceControls(
          record.addedNodes,
          getTargetInVoiceControls,
        )
      ) {
        return true;
      }
      if (
        !isIdle &&
        nodeListMayAffectVoiceControls(
          record.removedNodes,
          getTargetInVoiceControls,
        )
      ) {
        return true;
      }
    }
  }
  return false;
}

export function hasOpenModalDialog(root: ParentNode = document): boolean {
  return root.querySelector('[role="dialog"], [role="alertdialog"]') !== null;
}

/**
 * Returns true only for keydown events that represent actual editing or caret
 * navigation keys, ignoring modifier/lock/function/media keys and handled hotkeys.
 */
export function isUserEditingKeyDown(event: {
  key: string;
  defaultPrevented: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
}): boolean {
  if (event.defaultPrevented) return false;
  if (event.altKey || event.ctrlKey || event.metaKey) return false;
  return event.key.length === 1 || EDITING_CONTROL_KEYS.has(event.key);
}

/**
 * Conservative check: returns true only when `newText` strictly appends a
 * non-empty dictated tail after the exact `baselineText` (preserving trailing
 * newlines so dictation before existing `\n\n` is not treated as an end-append).
 */
export function isVoiceTextAppendedAtEnd(
  baselineText: string,
  newText: string,
): boolean {
  if (newText === baselineText) return false;
  if (baselineText.trim().length === 0) {
    return newText.trim().length > 0;
  }
  if (newText.length <= baselineText.length) return false;
  if (!newText.startsWith(baselineText)) return false;
  const addedTail = newText.slice(baselineText.length);
  return addedTail.trim().length > 0;
}

export function computeParagraphSuffix(text: string): "" | "\n" | "\n\n" {
  if (/(?:\r?\n){2,}$/.test(text)) return "";
  if (/\r?\n$/.test(text)) return "\n";
  return "\n\n";
}

function cancelActionIfAwaiting(state: VoiceSessionState): VoiceTransitionAction {
  return state.kind === "awaiting_text"
    ? { type: "cancel_await_timer" }
    : { type: "none" };
}

function finalizeIfAppended(
  composerKey: string,
  baselineText: string,
  ctx: VoiceValidationContext,
  fromAwaiting: boolean,
): VoiceTransitionResult {
  const cancelOrNone: VoiceTransitionAction = fromAwaiting
    ? { type: "cancel_await_timer" }
    : { type: "none" };

  if (!ctx.enabled || ctx.hasOpenDialog) {
    return { state: { kind: "idle" }, action: cancelOrNone };
  }
  if (!ctx.composer || ctx.composer.key !== composerKey) {
    return { state: { kind: "idle" }, action: cancelOrNone };
  }
  if (!isVoiceTextAppendedAtEnd(baselineText, ctx.composer.text)) {
    return { state: { kind: "idle" }, action: cancelOrNone };
  }
  return {
    state: { kind: "idle" },
    action: {
      type: "append_and_focus",
      suffix: computeParagraphSuffix(ctx.composer.text),
      composerKey,
    },
  };
}

export function onVoiceDomPhaseChange(
  state: VoiceSessionState,
  phase: VoiceDomPhase,
  ctx: VoiceValidationContext,
): VoiceTransitionResult {
  if (!ctx.enabled) {
    return { state: { kind: "idle" }, action: cancelActionIfAwaiting(state) };
  }

  if (phase === "transcribing_send") {
    return {
      state: { kind: "suppressed", composerKey: ctx.composer?.key ?? null },
      action: cancelActionIfAwaiting(state),
    };
  }

  if (phase === "recording") {
    if (state.kind === "suppressed") {
      const switchedComposer =
        ctx.composer !== null &&
        state.composerKey !== null &&
        ctx.composer.key !== state.composerKey;
      if (!switchedComposer) {
        return { state, action: { type: "none" } };
      }
    }
    if (state.kind === "recording") {
      if (!ctx.composer || ctx.composer.key !== state.composerKey) {
        return {
          state: { kind: "suppressed", composerKey: ctx.composer?.key ?? null },
          action: { type: "none" },
        };
      }
      return { state, action: { type: "none" } };
    }
    if (!ctx.composer) {
      return { state: { kind: "idle" }, action: cancelActionIfAwaiting(state) };
    }
    return {
      state: {
        kind: "recording",
        composerKey: ctx.composer.key,
        baselineText: ctx.composer.text,
      },
      action: cancelActionIfAwaiting(state),
    };
  }

  if (phase === "transcribing_insert") {
    if (state.kind === "suppressed") {
      const switchedComposer =
        ctx.composer !== null &&
        state.composerKey !== null &&
        ctx.composer.key !== state.composerKey;
      if (!switchedComposer) {
        return { state, action: { type: "none" } };
      }
    }
    if (state.kind === "recording" || state.kind === "transcribing_insert") {
      if (!ctx.composer || ctx.composer.key !== state.composerKey) {
        return {
          state: { kind: "suppressed", composerKey: ctx.composer?.key ?? null },
          action: { type: "none" },
        };
      }
      return {
        state: {
          kind: "transcribing_insert",
          composerKey: state.composerKey,
          baselineText: state.baselineText,
        },
        action: { type: "none" },
      };
    }
    if (!ctx.composer) {
      return { state: { kind: "idle" }, action: cancelActionIfAwaiting(state) };
    }
    return {
      state: {
        kind: "transcribing_insert",
        composerKey: ctx.composer.key,
        baselineText: ctx.composer.text,
      },
      action: cancelActionIfAwaiting(state),
    };
  }

  // phase === "idle"
  if (state.kind === "suppressed") {
    return { state: { kind: "idle" }, action: { type: "none" } };
  }
  if (state.kind === "idle" || state.kind === "awaiting_text") {
    return { state, action: { type: "none" } };
  }

  // Transitioned from recording or transcribing_insert -> idle
  if (!ctx.composer || ctx.composer.key !== state.composerKey) {
    return { state: { kind: "idle" }, action: { type: "none" } };
  }
  if (ctx.composer.text !== state.baselineText) {
    return finalizeIfAppended(
      state.composerKey,
      state.baselineText,
      ctx,
      false,
    );
  }
  return {
    state: {
      kind: "awaiting_text",
      composerKey: state.composerKey,
      baselineText: state.baselineText,
    },
    action: { type: "start_await_timer" },
  };
}

export function onComposerChange(
  state: VoiceSessionState,
  ctx: VoiceValidationContext,
  currentDomPhase: VoiceDomPhase = "idle",
): VoiceTransitionResult {
  if (!ctx.enabled) {
    return { state: { kind: "idle" }, action: cancelActionIfAwaiting(state) };
  }
  if (state.kind === "idle") {
    return { state, action: { type: "none" } };
  }
  if (state.kind === "suppressed") {
    if (
      ctx.composer &&
      state.composerKey !== null &&
      ctx.composer.key !== state.composerKey
    ) {
      return {
        state:
          currentDomPhase === "idle"
            ? { kind: "idle" }
            : { kind: "suppressed", composerKey: ctx.composer.key },
        action: { type: "none" },
      };
    }
    return { state, action: { type: "none" } };
  }
  if (!ctx.composer || ctx.composer.key !== state.composerKey) {
    if (state.kind === "awaiting_text") {
      return { state: { kind: "idle" }, action: { type: "cancel_await_timer" } };
    }
    return {
      state:
        currentDomPhase === "idle"
          ? { kind: "idle" }
          : { kind: "suppressed", composerKey: ctx.composer?.key ?? null },
      action: { type: "none" },
    };
  }
  if (state.kind === "awaiting_text") {
    if (ctx.composer.text === state.baselineText) {
      return { state, action: { type: "none" } };
    }
    return finalizeIfAppended(
      state.composerKey,
      state.baselineText,
      ctx,
      true,
    );
  }
  return { state, action: { type: "none" } };
}

export function onVoiceSessionCancelled(
  state: VoiceSessionState,
  currentDomPhase: VoiceDomPhase,
  composerKey: string | null = null,
): VoiceTransitionResult {
  const effectiveKey =
    composerKey ?? ("composerKey" in state ? state.composerKey : null);
  if (state.kind === "awaiting_text") {
    return {
      state:
        currentDomPhase === "idle"
          ? { kind: "idle" }
          : { kind: "suppressed", composerKey: effectiveKey },
      action: { type: "cancel_await_timer" },
    };
  }
  if (state.kind === "suppressed") {
    return { state, action: { type: "none" } };
  }
  if (currentDomPhase !== "idle") {
    return {
      state: { kind: "suppressed", composerKey: effectiveKey },
      action: { type: "none" },
    };
  }
  return { state: { kind: "idle" }, action: { type: "none" } };
}

export function onAwaitTimerExpired(
  state: VoiceSessionState,
): VoiceTransitionResult {
  if (state.kind === "awaiting_text") {
    return { state: { kind: "idle" }, action: { type: "none" } };
  }
  return { state, action: { type: "none" } };
}
