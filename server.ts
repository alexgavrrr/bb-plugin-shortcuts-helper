import type { BbPluginApi } from "@get-bb/plugin-sdk";

// Minimal server entry: only defines plugin settings so the frontend can read
// them via useSettings(), with zero background services, timers, or event hooks.
export default function plugin(bb: BbPluginApi) {
  bb.settings.define({
    autoParagraphAfterVoice: {
      type: "boolean",
      label: "После диктовки начинать новый абзац",
      description:
        "Добавлять пустую строку (\\n\\n) и возвращать курсор в конец черновика после завершения голосовой диктовки.",
      default: true,
    },
  });
}
