export interface ShortcutSpec {
  key: string;
  mod?: boolean;
  meta?: boolean;
  control?: boolean;
  alt?: boolean;
  shift?: boolean;
}

export interface KeybindingEntry {
  command: string;
  desktopOnly?: boolean;
  shortcut: ShortcutSpec;
}

export interface KeybindingOverride {
  command: string;
  shortcut: ShortcutSpec | "disabled" | null;
  platform?: string;
}

export interface CheatsheetItem {
  id: string;
  category: string;
  title: string;
  keys: string[];
  isCustom?: boolean;
  searchText: string;
}

export interface CheatsheetGroup {
  category: string;
  items: CheatsheetItem[];
}

const KEY_LABELS: Record<string, string> = {
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Enter: "↵",
  Escape: "Esc",
  Backspace: "⌫",
  Delete: "⌦",
  Tab: "Tab",
  " ": "Space",
  Space: "Space",
};

export function formatShortcut(
  shortcut: ShortcutSpec,
  isMac = true,
): string {
  const parts: string[] = [];
  if (shortcut.control) parts.push(isMac ? "⌃" : "Ctrl+");
  if (shortcut.alt) parts.push(isMac ? "⌥" : "Alt+");
  if (shortcut.shift) parts.push(isMac ? "⇧" : "Shift+");
  if (shortcut.mod || shortcut.meta) parts.push(isMac ? "⌘" : "Ctrl+");

  const rawKey = shortcut.key;
  const keyLabel =
    KEY_LABELS[rawKey] ?? (rawKey.length === 1 ? rawKey.toUpperCase() : rawKey);
  parts.push(keyLabel);
  return parts.join("");
}

interface CommandMeta {
  category: string;
  title: string;
  order: number;
}

const COMMAND_META: Record<string, CommandMeta> = {
  // Поиск и навигация
  "thread.search": { category: "Поиск и навигация", title: "Поиск тредов по подстроке", order: 10 },
  "palette.open": { category: "Поиск и навигация", title: "Палитра команд", order: 20 },
  "file.quickOpen": { category: "Поиск и навигация", title: "Быстро открыть файл проекта", order: 30 },
  "sidebar.toggle": { category: "Поиск и навигация", title: "Показать / скрыть сайдбар", order: 40 },
  "history.back": { category: "Поиск и навигация", title: "Назад по истории", order: 50 },
  "history.forward": { category: "Поиск и навигация", title: "Вперёд по истории", order: 60 },
  "settings.open": { category: "Поиск и навигация", title: "Открыть настройки BB", order: 70 },
  "settings.search": { category: "Поиск и навигация", title: "Поиск внутри настроек", order: 80 },
  "workspace.openPreferred": { category: "Поиск и навигация", title: "Открыть папку в редакторе", order: 90 },
  "app.back": { category: "Поиск и навигация", title: "Назад / закрыть", order: 100 },

  // Треды
  "thread.new": { category: "Треды", title: "Новый тред", order: 10 },
  "thread.previous": { category: "Треды", title: "Предыдущий тред", order: 20 },
  "thread.next": { category: "Треды", title: "Следующий тред", order: 30 },
  "thread.jump.1..9": { category: "Треды", title: "Перейти к треду 1–9", order: 40 },

  // Поле ввода, голос и модели
  "composer.focus": { category: "Поле ввода и модели", title: "Фокус в поле ввода", order: 10 },
  "modelPicker.toggle": { category: "Поле ввода и модели", title: "Открыть выбор модели", order: 20 },
  "modelPicker.cycleModel": { category: "Поле ввода и модели", title: "Следующая модель", order: 30 },
  "modelPicker.cycleModelBackward": { category: "Поле ввода и модели", title: "Предыдущая модель", order: 40 },
  "modelPicker.cycleProvider": { category: "Поле ввода и модели", title: "Следующий провайдер", order: 50 },
  "modelPicker.cycleProviderBackward": { category: "Поле ввода и модели", title: "Предыдущий провайдер", order: 60 },
  "modelPicker.cycleReasoning": { category: "Поле ввода и модели", title: "Следующий уровень reasoning", order: 70 },
  "modelPicker.cycleReasoningBackward": { category: "Поле ввода и модели", title: "Предыдущий уровень reasoning", order: 80 },
  "question.submit": { category: "Поле ввода и модели", title: "Отправить ответ на вопрос агента", order: 90 },
  "question.cancel": { category: "Поле ввода и модели", title: "Отменить форму вопроса", order: 100 },

  // Панели, сплиты и терминал
  "panel.toggle": { category: "Панели, сплиты и терминал", title: "Открыть / скрыть правую панель", order: 10 },
  "panel.newTab": { category: "Панели, сплиты и терминал", title: "Новая вкладка панели", order: 20 },
  "panel.close": { category: "Панели, сплиты и терминал", title: "Закрыть вкладку панели", order: 30 },
  "panel.reopenClosedTab": { category: "Панели, сплиты и терминал", title: "Вернуть закрытую вкладку", order: 40 },
  "panel.previousTab": { category: "Панели, сплиты и терминал", title: "Предыдущая вкладка панели", order: 50 },
  "panel.nextTab": { category: "Панели, сплиты и терминал", title: "Следующая вкладка панели", order: 60 },
  "terminal.open": { category: "Панели, сплиты и терминал", title: "Открыть терминал", order: 70 },
  "terminal.find": { category: "Панели, сплиты и терминал", title: "Поиск в терминале", order: 80 },
  "pane.maximize.toggle": { category: "Панели, сплиты и терминал", title: "Развернуть / вернуть панель", order: 90 },
  "pane.close": { category: "Панели, сплиты и терминал", title: "Закрыть сплит-панель", order: 100 },
  "pane.focus.left": { category: "Панели, сплиты и терминал", title: "Фокус на левую панель", order: 110 },
  "pane.focus.right": { category: "Панели, сплиты и терминал", title: "Фокус на правую панель", order: 120 },
  "pane.focus.up": { category: "Панели, сплиты и терминал", title: "Фокус на верхнюю панель", order: 130 },
  "pane.focus.down": { category: "Панели, сплиты и терминал", title: "Фокус на нижнюю панель", order: 140 },
  "pane.focus.1..8": { category: "Панели, сплиты и терминал", title: "Фокус на панель 1–8", order: 150 },

  // Окно и браузер
  "window.find": { category: "Окно и браузер", title: "Поиск на странице", order: 10 },
  "window.new": { category: "Окно и браузер", title: "Новое окно BB", order: 20 },
  "window.reload": { category: "Окно и браузер", title: "Перезагрузить окно", order: 30 },
  "browser.focusLocation": { category: "Окно и браузер", title: "Адресная строка браузера", order: 40 },
  "browser.find": { category: "Окно и браузер", title: "Поиск в браузере", order: 50 },
};

const CATEGORY_ORDER = [
  "Плагины и голос",
  "Поиск и навигация",
  "Треды",
  "Поле ввода и модели",
  "Панели, сплиты и терминал",
  "Окно и браузер",
  "Прочее",
];

function collapseRangeCommand(command: string): {
  key: string;
  rangeSuffix: string | null;
} {
  if (/^pane\.focus\.[1-8]$/.test(command)) {
    return { key: "pane.focus.1..8", rangeSuffix: "1–8" };
  }
  if (/^thread\.jump\.[1-9]$/.test(command)) {
    return { key: "thread.jump.1..9", rangeSuffix: "1–9" };
  }
  if (/^question\.select\.[1-9]$/.test(command)) {
    return { key: "question.select.1..9", rangeSuffix: "1–9" };
  }
  return { key: command, rangeSuffix: null };
}

function fallbackTitle(command: string): string {
  if (command.startsWith("plugin:")) {
    return command.slice("plugin:".length);
  }
  return command;
}

export interface ExtraShortcutItem {
  id: string;
  category: string;
  title: string;
  keys: string[];
}

export function buildCheatsheetGroups(
  bindings: readonly KeybindingEntry[],
  overrides: readonly KeybindingOverride[],
  extraItems: readonly ExtraShortcutItem[],
  isMac = true,
): CheatsheetGroup[] {
  const overriddenCommands = new Set(overrides.map((o) => o.command));

  // Collect all distinct shortcuts per command (e.g. thread.new has ⌘N and ⇧⌘O)
  const byCommand = new Map<
    string,
    { keys: string[]; isCustom: boolean }
  >();
  for (const entry of bindings) {
    if (!entry.shortcut?.key) continue;
    const { key, rangeSuffix } = collapseRangeCommand(entry.command);
    if (key === "question.select.1..9") continue;

    const formatted = rangeSuffix
      ? formatShortcut({ ...entry.shortcut, key: rangeSuffix }, isMac)
      : formatShortcut(entry.shortcut, isMac);

    const existing = byCommand.get(key);
    if (!existing) {
      byCommand.set(key, {
        keys: [formatted],
        isCustom: overriddenCommands.has(entry.command),
      });
    } else {
      if (!existing.keys.includes(formatted)) {
        // Prefer desktop-only shortcut first when present
        if (entry.desktopOnly) existing.keys.unshift(formatted);
        else existing.keys.push(formatted);
      }
      if (overriddenCommands.has(entry.command)) {
        existing.isCustom = true;
      }
    }
  }

  const bucket = new Map<string, Array<CheatsheetItem & { order: number }>>();
  const push = (item: CheatsheetItem & { order: number }) => {
    const list = bucket.get(item.category) ?? [];
    list.push(item);
    bucket.set(item.category, list);
  };

  extraItems.forEach((extra, idx) => {
    const uniqueKeys = [...new Set(extra.keys.filter(Boolean))];
    if (uniqueKeys.length === 0) return;
    push({
      id: extra.id,
      category: extra.category,
      title: extra.title,
      keys: uniqueKeys,
      isCustom: false,
      order: idx,
      searchText: `${extra.title} ${uniqueKeys.join(" ")} ${extra.id} ${extra.category}`.toLowerCase(),
    });
  });

  for (const [cmdKey, { keys, isCustom }] of byCommand.entries()) {
    const meta = COMMAND_META[cmdKey];
    const category =
      meta?.category ?? (cmdKey.startsWith("plugin:") ? "Плагины и голос" : "Прочее");
    const title = meta?.title ?? fallbackTitle(cmdKey);

    push({
      id: cmdKey,
      category,
      title,
      keys,
      isCustom,
      order: meta?.order ?? 500,
      searchText: `${title} ${keys.join(" ")} ${cmdKey} ${category}`.toLowerCase(),
    });
  }

  const groups: CheatsheetGroup[] = [];
  for (const category of CATEGORY_ORDER) {
    const items = bucket.get(category);
    if (!items || items.length === 0) continue;
    items.sort((a, b) => a.order - b.order || a.title.localeCompare(b.title, "ru"));
    groups.push({
      category,
      items: items.map(({ order: _order, ...rest }) => rest),
    });
  }
  return groups;
}

export function filterCheatsheetGroups(
  groups: readonly CheatsheetGroup[],
  query: string,
): CheatsheetGroup[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...groups];
  const tokens = q.split(/\s+/).filter(Boolean);
  const out: CheatsheetGroup[] = [];
  for (const group of groups) {
    const matched = group.items.filter((item) =>
      tokens.every((tok) => item.searchText.includes(tok)),
    );
    if (matched.length > 0) {
      out.push({ category: group.category, items: matched });
    }
  }
  return out;
}
