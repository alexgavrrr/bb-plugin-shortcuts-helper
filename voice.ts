export interface VoiceActionComposer {
  focus?: () => void;
}

export type VoiceToggleResult =
  | { action: "started" }
  | { action: "stopped" }
  | { action: "sent" }
  | { action: "transcribing" }
  | { action: "unavailable" };

const START_SELECTOR = 'button[aria-label="Start voice input"]:not([disabled])';
const STOP_SELECTORS = [
  'button[aria-label="Stop and add to draft"]:not([disabled])',
  'button[aria-label="Stop and add text"]:not([disabled])',
] as const;
const SEND_SELECTOR = 'button[aria-label="Send voice input"]:not([disabled])';
const TRANSCRIBING_SELECTORS = [
  'button[aria-label="Transcribing voice input"]',
  'button[aria-label="Transcribing and sending"]',
] as const;

const ANY_VOICE_CONTROL = [
  START_SELECTOR,
  ...STOP_SELECTORS,
  SEND_SELECTOR,
  ...TRANSCRIBING_SELECTORS,
].join(", ");

function isVisibleButton(el: Element | null): el is HTMLButtonElement {
  if (!(el instanceof HTMLButtonElement)) return false;
  if (el.disabled) return false;
  if (el.getAttribute("aria-hidden") === "true") return false;
  const style =
    typeof window !== "undefined" && typeof window.getComputedStyle === "function"
      ? window.getComputedStyle(el)
      : null;
  if (style && (style.display === "none" || style.visibility === "hidden")) {
    return false;
  }
  return true;
}

function queryVisibleButton(
  root: ParentNode,
  selector: string,
): HTMLButtonElement | null {
  const nodes = root.querySelectorAll(selector);
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes.item(i);
    if (isVisibleButton(node)) return node;
  }
  return null;
}

function queryVisibleAny(
  root: ParentNode,
  selectors: readonly string[],
): HTMLButtonElement | null {
  for (const sel of selectors) {
    const found = queryVisibleButton(root, sel);
    if (found) return found;
  }
  return null;
}

function findEnclosingVoiceScope(start: Element | null): Element | null {
  let node: Element | null = start;
  for (let depth = 0; depth < 14 && node && node !== document.body; depth += 1) {
    if (node.querySelector(ANY_VOICE_CONTROL)) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

function isTranscribingIn(root: ParentNode): boolean {
  for (const sel of TRANSCRIBING_SELECTORS) {
    const el = root.querySelector(sel);
    if (el instanceof HTMLButtonElement) return true;
  }
  return false;
}

/**
 * Triggers BB's built-in voice input button in the active composer without
 * modifying BB's state or attaching any persistent DOM observers.
 */
export function triggerVoiceInput(
  mode: "toggle" | "send",
  composer?: VoiceActionComposer | null,
  doc: Document = document,
): VoiceToggleResult {
  const initialScope = findEnclosingVoiceScope(doc.activeElement);

  // 1. If recording is already active (in focused scope or anywhere in window), finish it cleanly.
  const activeStop =
    (initialScope &&
      (mode === "send"
        ? queryVisibleButton(initialScope, SEND_SELECTOR) ??
          queryVisibleAny(initialScope, STOP_SELECTORS)
        : queryVisibleAny(initialScope, STOP_SELECTORS))) ??
    (mode === "send"
      ? queryVisibleButton(doc, SEND_SELECTOR) ??
        queryVisibleAny(doc, STOP_SELECTORS)
      : queryVisibleAny(doc, STOP_SELECTORS));

  if (activeStop) {
    const isSend = activeStop.getAttribute("aria-label") === "Send voice input";
    activeStop.click();
    return { action: isSend ? "sent" : "stopped" };
  }

  // 2. If transcription is already in progress, never cancel/interrupt it.
  if (
    (initialScope && isTranscribingIn(initialScope)) ||
    isTranscribingIn(doc)
  ) {
    return { action: "transcribing" };
  }

  // 3. Locate the active composer's "Start voice input" button.
  let startBtn = initialScope
    ? queryVisibleButton(initialScope, START_SELECTOR)
    : null;

  if (!startBtn && composer?.focus) {
    try {
      composer.focus();
    } catch {
      // Ignore if composer cannot take focus on current surface
    }
    const focusedScope = findEnclosingVoiceScope(doc.activeElement);
    if (focusedScope) {
      startBtn = queryVisibleButton(focusedScope, START_SELECTOR);
    }
  }

  if (!startBtn) {
    // Safe fallback: if a visible start button exists in the active window, use it.
    startBtn = queryVisibleButton(doc, START_SELECTOR);
  }

  if (startBtn) {
    startBtn.click();
    return { action: "started" };
  }

  return { action: "unavailable" };
}
