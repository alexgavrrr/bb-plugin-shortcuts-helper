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
  experimental_useCommandShortcut,
  useBbNavigate,
  useSdk,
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
  type CheatsheetGroup,
  type ExtraShortcutItem,
  type KeybindingEntry,
  type KeybindingOverride,
} from "./shortcuts";
import { triggerVoiceInput } from "./voice";

const toggleListeners = new Set<() => void>();

export function requestToggleCheatsheet() {
  for (const listener of toggleListeners) {
    listener();
  }
}

function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return true;
  return /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent);
}

function ShortcutsCheatsheetOverlay() {
  const sdk = useSdk();
  const navigate = useBbNavigate();

  const cheatsheetShortcut = experimental_useCommandShortcut("cheatsheet");
  const voiceToggleShortcut = experimental_useCommandShortcut("voice-toggle");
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

  const extraItems = useMemo<ExtraShortcutItem[]>(() => {
    const items: ExtraShortcutItem[] = [];
    if (voiceToggleShortcut?.label) {
      items.push({
        id: "plugin:shortcuts-helper/voice-toggle",
        category: "Плагины и голос",
        title: "Запись голоса: старт / стоп (в черновик)",
        keys: voiceToggleShortcut.label,
      });
    }
    if (voiceSendShortcut?.label) {
      items.push({
        id: "plugin:shortcuts-helper/voice-send",
        category: "Плагины и голос",
        title: "Запись голоса: остановить и отправить",
        keys: voiceSendShortcut.label,
      });
    }
    if (cheatsheetShortcut?.label) {
      items.push({
        id: "plugin:shortcuts-helper/cheatsheet",
        category: "Плагины и голос",
        title: "Шпаргалка шорткатов BB",
        keys: cheatsheetShortcut.label,
      });
    }
    if (hasSmartSearch) {
      const smartOverride = overrides.find(
        (o) => o.command === "plugin:smart-thread-search/open",
      );
      if (smartOverride?.shortcut !== "disabled") {
        items.push({
          id: "plugin:smart-thread-search/open",
          category: "Плагины и голос",
          title: "Умный поиск тредов по смыслу",
          keys: isMacPlatform() ? "⇧⌘K" : "Ctrl+Shift+K",
        });
      }
    }
    return items;
  }, [
    voiceToggleShortcut?.label,
    voiceSendShortcut?.label,
    cheatsheetShortcut?.label,
    hasSmartSearch,
    overrides,
  ]);

  const groups = useMemo<CheatsheetGroup[]>(
    () =>
      buildCheatsheetGroups(bindings, overrides, extraItems, isMacPlatform()),
    [bindings, overrides, extraItems],
  );

  const visibleGroups = useMemo(
    () => filterCheatsheetGroups(groups, filter),
    [groups, filter],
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
        className="flex max-h-[75vh] w-[calc(100vw-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[700px]"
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
            placeholder="Фильтр по действию или клавише (например: голос, сплит, модель)…"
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
                        <kbd className="shrink-0 rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[11px] text-foreground">
                          {item.keys}
                        </kbd>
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
      const outcome = triggerVoiceInput("toggle", composer);
      if (outcome.action === "unavailable") {
        toast.info(
          "Кнопка записи голоса не найдена — откройте чат с полем ввода.",
        );
      }
    },
  });

  app.commands.register({
    id: "voice-send",
    title: "Запись голоса: остановить и отправить",
    run: ({ composer }) => {
      const outcome = triggerVoiceInput("send", composer);
      if (outcome.action === "unavailable") {
        toast.info(
          "Кнопка записи голоса не найдена — откройте чат с полем ввода.",
        );
      }
    },
  });

  app.slots.experimental_appOverlay({
    id: "shortcuts-cheatsheet-overlay",
    component: ShortcutsCheatsheetOverlay,
  });
});
