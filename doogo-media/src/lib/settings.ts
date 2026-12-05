import "server-only";
import { all, run } from "./db";
import { DEFAULT_SETTINGS, type SiteSettings } from "./settings-shared";

export { DEFAULT_SETTINGS, SETTING_FIELDS, type SiteSettings } from "./settings-shared";

export async function getSettings(): Promise<SiteSettings> {
  const rows = await all<{ key: string; value: string | null }>("SELECT key, value FROM settings");
  const s: SiteSettings = { ...DEFAULT_SETTINGS };
  for (const r of rows) {
    if (r.key in s && r.value !== null) (s as Record<string, string>)[r.key] = r.value;
  }
  return s;
}

export async function saveSettings(values: Partial<SiteSettings>) {
  for (const [k, v] of Object.entries(values)) {
    if (!(k in DEFAULT_SETTINGS)) continue;
    await run(
      "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      [k, String(v ?? "")],
    );
  }
}
