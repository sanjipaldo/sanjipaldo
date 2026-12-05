import "server-only";
import { all, runBatch } from "./db";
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
  // 한 번에 저장 (항목마다 따로 저장하면 Blob 방식에서 매우 느려져요)
  await runBatch(
    Object.entries(values)
      .filter(([k]) => k in DEFAULT_SETTINGS)
      .map(([k, v]) => ({
        sql: "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        args: [k, String(v ?? "")],
      })),
  );
}
