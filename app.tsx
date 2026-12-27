import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import {
  definePluginApp,
  experimental_matchesShortcutKey,
  experimental_useActiveComposer,
  experimental_useCommandShortcut,
  useBbNavigate,
  useSdk,
  useSettings,
} from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import {
  buildCheatsheetGroups,
  filterCheatsheetGroups,
  formatShortcut,
  type CheatsheetGroup,
  type ExtraShortcutItem,
  type KeybindingEntry,
  type KeybindingOverride,
} from "./shortcuts";
import { triggerVoiceInput, type VoiceActionComposer } from "./voice";
import {
  INITIAL_VOICE_SESSION_STATE,
  VOICE_CANCEL_OR_SEND_SELECTOR,
  VOICE_TEXT_DELIVERY_TIMEOUT_MS,
  detectVoiceDomPhase,
  hasOpenModalDialog,
  isUserEditingKeyDown,
  mutationMayAffectVoiceControls,
  onAwaitTimerExpired,
  onComposerChange,
  onVoiceDomPhaseChange,
  onVoiceSessionCancelled,
  type VoiceSessionState,
  type VoiceTransitionResult,
  type VoiceValidationContext,
} from "./voice-paragraph";

const toggleListeners = new Set<() => void>();
const voiceSendListeners = new Set<() => void>();

export function requestToggleCheatsheet() {
  for (const listener of toggleListeners) {
    listener();
  }
}

function notifyVoiceSendRequested() {
  for (const listener of voiceSendListeners) {
    listener();
  }
}

function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return true;
  return /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent);
}

function runVoiceCommand(
  mode: "toggle" | "send",
  composer?: VoiceActionComposer | null,
) {
  if (mode === "send") {
    notifyVoiceSendRequested();
  }
  const outcome = triggerVoiceInput(mode, composer);
  if (outcome.action === "unavailable") {
    toast.info(
      "Кнопка записи голоса не найдена — откройте чат с полем ввода.",
    );
  }
}

type ActiveComposer = ReturnType<typeof experimental_useActiveComposer>;

function useVoiceAutoParagraph(
  enabled: boolean,
  activeComposer: ActiveComposer,
) {
  const activeComposerRef = useRef(activeComposer);
  activeComposerRef.current = activeComposer;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const stateRef = useRef<VoiceSessionState>(INITIAL_VOICE_SESSION_STATE);
  const awaitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearAwaitTimer = useCallback(() => {
    if (awaitTimerRef.current !== null) {
      clearTimeout(awaitTimerRef.current);
      awaitTimerRef.current = null;
    }
  }, []);

  const buildContext = useCallback((): VoiceValidationContext => {
    const composer = activeComposerRef.current;
    return {
      enabled: enabledRef.current,
      hasOpenDialog: hasOpenModalDialog(document),
      composer: composer ? { key: composer.key, text: composer.text } : null,
    };
  }, []);

  const applyTransition = useCallback(
    (result: VoiceTransitionResult) => {
      stateRef.current = result.state;
      if (result.state.kind !== "awaiting_text") {
        clearAwaitTimer();
      }
      if (result.action.type === "start_await_timer") {
        clearAwaitTimer();
        awaitTimerRef.current = setTimeout(() => {
          awaitTimerRef.current = null;
          stateRef.current = onAwaitTimerExpired(stateRef.current).state;
        }, VOICE_TEXT_DELIVERY_TIMEOUT_MS);
        return;
      }
      if (result.action.type === "append_and_focus") {
        const composer = activeComposerRef.current;
        if (!composer || composer.key !== result.action.composerKey) return;
        try {
          if (result.action.suffix.length > 0) {
            composer.insert(result.action.suffix, { at: "end" });
          }
          composer.focus();
        } catch {
          // Ignore if composer became unavailable between render and effect
        }
      }
    },
    [clearAwaitTimer],
  );

  const cancelSession = useCallback(() => {
    applyTransition(
      onVoiceSessionCancelled(
        stateRef.current,
        detectVoiceDomPhase(document),
        activeComposerRef.current?.key ?? null,
      ),
    );
  }, [applyTransition]);

  useEffect(() => {
    if (!enabled || typeof document === "undefined" || !document.body) {
      clearAwaitTimer();
      stateRef.current = INITIAL_VOICE_SESSION_STATE;
      return;
    }

    const initialPhase = detectVoiceDomPhase(document);
    if (initialPhase !== "idle") {
      applyTransition(
        onVoiceDomPhaseChange(stateRef.current, initialPhase, buildContext()),
      );
    }

    const observer = new MutationObserver((records) => {
      if (
        !mutationMayAffectVoiceControls(records, {
          idle: stateRef.current.kind === "idle",
        })
      ) {
        return;
      }
      const phase = detectVoiceDomPhase(document);
      applyTransition(
        onVoiceDomPhaseChange(stateRef.current, phase, buildContext()),
      );
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-label", "data-voice-transition"],
      attributeOldValue: true,
    });

    const onClickCapture = (event: MouseEvent) => {
      if (
        stateRef.current.kind === "idle" ||
        stateRef.current.kind === "suppressed"
      ) {
        return;
      }
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(VOICE_CANCEL_OR_SEND_SELECTOR)) {
        cancelSession();
      }
    };

    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (
        stateRef.current.kind === "idle" ||
        stateRef.current.kind === "suppressed"
      ) {
        return;
      }
      if (isUserEditingKeyDown(event)) {
        cancelSession();
      }
    };

    const onUserEdit = () => {
      if (
        stateRef.current.kind === "idle" ||
        stateRef.current.kind === "suppressed"
      ) {
        return;
      }
      cancelSession();
    };

    document.addEventListener("click", onClickCapture, { capture: true });
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("input", onUserEdit);
    document.addEventListener("paste", onUserEdit);
    voiceSendListeners.add(cancelSession);

    return () => {
      observer.disconnect();
      document.removeEventListener("click", onClickCapture, { capture: true });
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("input", onUserEdit);
      document.removeEventListener("paste", onUserEdit);
      voiceSendListeners.delete(cancelSession);
      clearAwaitTimer();
      stateRef.current = INITIAL_VOICE_SESSION_STATE;
    };
  }, [enabled, applyTransition, buildContext, cancelSession, clearAwaitTimer]);

  useEffect(() => {
    if (!enabled) return;
    const composer = activeComposerRef.current;
    if (!composer) return;
    return composer.onSubmitted(() => {
      cancelSession();
    });
  }, [enabled, activeComposer?.key, cancelSession]);

  useEffect(() => {
    if (!enabled) return;
    const state = stateRef.current;
    if (state.kind === "idle") return;
    if (
      state.kind === "suppressed" &&
      activeComposerRef.current?.key === state.composerKey
    ) {
      return;
    }
    applyTransition(
      onComposerChange(state, buildContext(), detectVoiceDomPhase(document)),
    );
  }, [
    enabled,
    activeComposer?.key,
    activeComposer?.text,
    applyTransition,
    buildContext,
  ]);
}

function ShortcutsCheatsheetOverlay() {
  const sdk = useSdk();
  const navigate = useBbNavigate();
  const { values: settings, isLoading: settingsLoading } = useSettings();
  const activeComposer = experimental_useActiveComposer();
  const activeComposerRef = useRef(activeComposer);
  activeComposerRef.current = activeComposer;

  const autoParagraphEnabled =
    !settingsLoading && settings?.autoParagraphAfterVoice !== false;

  const cheatsheetShortcut = experimental_useCommandShortcut("cheatsheet");
  const voiceToggleShortcut = experimental_useCommandShortcut("voice-toggle");
  const voiceToggleAltShortcut = experimental_useCommandShortcut("voice-toggle-alt");
  const voiceSendShortcut = experimental_useCommandShortcut("voice-send");

  const inputRef = useRef<HTMLInputElement | null>(null);
  const lastFocusRef = useRef<HTMLElement | null>(null);
  const navigatedRef = useRef(false);

  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [bindings, setBindings] = useState<KeybindingEntry[]>([]);
  const [overrides, setOverrides] = useState<KeybindingOverride[]>([]);
  const [hasSmartSearch, setHasSmartSearch] = useState(false);

  // macOS Option+Space produces "\u00a0" (NBSP), which BB's physical key map skips.
  // Attach a minimal capture-free fallback ONLY while voice-toggle-alt is bound to Alt+Space.
  const altSpaceBound =
    (voiceToggleAltShortcut?.ariaKeyshortcuts ?? "").toLowerCase() ===
      "alt+space" ||
    (voiceToggleAltShortcut?.label ?? "").toLowerCase().includes("space");

  useEffect(() => {
    if (!altSpaceBound || typeof window === "undefined") return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (!event.altKey || event.code !== "Space") return;
      if (event.metaKey || event.ctrlKey || event.shiftKey) return;
      if (event.defaultPrevented || event.isComposing) return;
      // Only handle the macOS NBSP case that BB's built-in shortcut matcher misses
      if (event.key !== "\u00a0") return;
      // Respect modals and focused terminals (same contract as BB commands)
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest?.(".xterm")) return;

      event.preventDefault();
      runVoiceCommand("toggle", activeComposerRef.current);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [altSpaceBound]);

  // Register after the Option+Space fallback so handled window hotkeys set
  // event.defaultPrevented before voice auto-paragraph checks keydown events.
  useVoiceAutoParagraph(autoParagraphEnabled, activeComposer);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [cfg, plugins] = await Promise.all([
        sdk.system.config(),
        sdk.plugins.list().catch(() => null),
      ]);
      const rawBindings =
        "keybindings" in cfg && Array.isArray(cfg.keybindings)
          ? (cfg.keybindings as KeybindingEntry[])
          : [];
      const rawOverrides =
        "keybindingOverrides" in cfg && Array.isArray(cfg.keybindingOverrides)
          ? (cfg.keybindingOverrides as KeybindingOverride[])
          : [];
      setBindings(rawBindings);
      setOverrides(rawOverrides);
      const pluginList =
        plugins && "plugins" in plugins && Array.isArray(plugins.plugins)
          ? plugins.plugins
          : [];
      setHasSmartSearch(
        pluginList.some(
          (p: { id?: string; enabled?: boolean }) =>
            p.id === "smart-thread-search" && p.enabled,
        ),
      );
    } catch (cause) {
      setLoadError(
        cause instanceof Error
          ? cause.message
          : "Не удалось загрузить список шорткатов.",
      );
    } finally {
      setLoading(false);
    }
  }, [sdk]);

  const handleToggle = useCallback(() => {
    setOpen((prev) => {
      if (prev) return false;
      navigatedRef.current = false;
      if (document.activeElement instanceof HTMLElement) {
        lastFocusRef.current = document.activeElement;
      }
      setFilter("");
      void loadConfig();
      return true;
    });
  }, [loadConfig]);

  useEffect(() => {
    toggleListeners.add(handleToggle);
    return () => {
      toggleListeners.delete(handleToggle);
    };
  }, [handleToggle]);

  // Skip all grouping/filtering work while the overlay is closed (zero idle CPU/allocs)
  const extraItems = useMemo<ExtraShortcutItem[]>(() => {
    if (!open) return [];
    const items: ExtraShortcutItem[] = [];

    const voiceToggleKeys = [
      voiceToggleShortcut?.label,
      voiceToggleAltShortcut?.label,
    ].filter((label): label is string => Boolean(label));
    if (voiceToggleKeys.length > 0) {
      items.push({
        id: "plugin:shortcuts-helper/voice-toggle",
        category: "Плагины и голос",
        title: "Запись голоса: старт / стоп (в черновик)",
        keys: voiceToggleKeys,
      });
    }

    if (voiceSendShortcut?.label) {
      items.push({
        id: "plugin:shortcuts-helper/voice-send",
        category: "Плагины и голос",
        title: "Запись голоса: остановить и отправить",
        keys: [voiceSendShortcut.label],
      });
    }

    if (cheatsheetShortcut?.label) {
      items.push({
        id: "plugin:shortcuts-helper/cheatsheet",
        category: "Плагины и голос",
        title: "Шпаргалка шорткатов BB",
        keys: [cheatsheetShortcut.label],
      });
    }

    if (hasSmartSearch) {
      const smartOverride = overrides.find(
        (o) => o.command === "plugin:smart-thread-search/open",
      );
      if (smartOverride?.shortcut !== "disabled") {
        const smartKey =
          smartOverride?.shortcut && typeof smartOverride.shortcut === "object"
            ? formatShortcut(smartOverride.shortcut, isMacPlatform())
            : isMacPlatform()
              ? "⇧⌘K"
              : "Ctrl+Shift+K";
        items.push({
          id: "plugin:smart-thread-search/open",
          category: "Плагины и голос",
          title: "Умный поиск тредов по смыслу",
          keys: [smartKey],
        });
      }
    }
    return items;
  }, [
    open,
    voiceToggleShortcut?.label,
    voiceToggleAltShortcut?.label,
    voiceSendShortcut?.label,
    cheatsheetShortcut?.label,
    hasSmartSearch,
    overrides,
  ]);

  const groups = useMemo<CheatsheetGroup[]>(
    () =>
      open
        ? buildCheatsheetGroups(bindings, overrides, extraItems, isMacPlatform())
        : [],
    [open, bindings, overrides, extraItems],
  );

  const visibleGroups = useMemo(
    () => (open ? filterCheatsheetGroups(groups, filter) : []),
    [open, groups, filter],
  );

  const openKeyboardSettings = useCallback(() => {
    navigatedRef.current = true;
    setOpen(false);
    navigate.experimental_toSettings({ section: "keyboard" });
  }, [navigate]);

  const handleDialogKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (
      (event.metaKey || event.ctrlKey) &&
      !event.altKey &&
      !event.shiftKey &&
      experimental_matchesShortcutKey(event.nativeEvent, "/")
    ) {
      event.preventDefault();
      setOpen(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        hideCloseButton
        onKeyDown={handleDialogKeyDown}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          inputRef.current?.focus();
        }}
        onAfterCloseAutoFocus={() => {
          const target = lastFocusRef.current;
          lastFocusRef.current = null;
          if (!navigatedRef.current && target?.isConnected) {
            target.focus();
          }
        }}
        className="flex max-h-[75vh] w-[calc(100vw-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[720px]"
      >
        <DialogTitle className="sr-only">Шпаргалка шорткатов BB</DialogTitle>
        <DialogDescription className="sr-only">
          Актуальные горячие клавиши BB и плагинов с быстрым фильтром.
        </DialogDescription>

        {/* Header + search */}
        <div className="flex items-center gap-2.5 border-b border-border px-3.5 py-3">
          <Icon
            name="Keyboard"
            className="size-4 shrink-0 text-muted-foreground"
          />
          <input
            ref={inputRef}
            type="text"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="Фильтр по действию или клавише (например: голос, space, сплит)…"
            aria-label="Фильтр шорткатов"
            className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
          />
          <button
            type="button"
            onClick={openKeyboardSettings}
            className="shrink-0 rounded-md border border-border px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            Настроить в Keyboard
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {loading && bindings.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">
              Загружаю шорткаты…
            </p>
          ) : loadError ? (
            <p role="alert" className="py-6 text-center text-xs text-destructive">
              {loadError}
            </p>
          ) : visibleGroups.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">
              Ничего не нашлось по «{filter}»
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {visibleGroups.map((group) => (
                <section key={group.category} className="space-y-1.5">
                  <h3 className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    {group.category}
                  </h3>
                  <ul className="divide-y divide-border/50 rounded-md border border-border/70 bg-muted/15">
                    {group.items.map((item) => (
                      <li
                        key={item.id}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs"
                      >
                        <span className="min-w-0 flex-1 truncate text-foreground">
                          {item.title}
                        </span>
                        <span className="flex shrink-0 items-center gap-1">
                          {item.keys.map((keyLabel) => (
                            <kbd
                              key={keyLabel}
                              className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[11px] text-foreground"
                            >
                              {keyLabel}
                            </kbd>
                          ))}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 border-t border-border bg-muted/20 px-3.5 py-2 text-[11px] text-muted-foreground">
          <span>Зажми ⌘ в любом месте для живых подсказок поверх кнопок</span>
          <span>Esc или ⌘/ закрыть</span>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default definePluginApp((app) => {
  app.commands.register({
    id: "cheatsheet",
    title: "Шпаргалка шорткатов BB",
    defaultShortcut: { key: "/", mod: true },
    run: () => {
      requestToggleCheatsheet();
    },
  });

  app.commands.register({
    id: "voice-toggle",
    title: "Запись голоса: старт / стоп (в черновик)",
    defaultShortcut: { key: "v", alt: true },
    run: ({ composer }) => {
      runVoiceCommand("toggle", composer);
    },
  });

  app.commands.register({
    id: "voice-toggle-alt",
    title: "Запись голоса: старт / стоп (доп. шорткат)",
    defaultShortcut: { key: "Space", alt: true },
    run: ({ composer }) => {
      runVoiceCommand("toggle", composer);
    },
  });

  app.commands.register({
    id: "voice-send",
    title: "Запись голоса: остановить и отправить",
    run: ({ composer }) => {
      runVoiceCommand("send", composer);
    },
  });

  app.slots.experimental_appOverlay({
    id: "shortcuts-cheatsheet-overlay",
    component: ShortcutsCheatsheetOverlay,
  });
});
