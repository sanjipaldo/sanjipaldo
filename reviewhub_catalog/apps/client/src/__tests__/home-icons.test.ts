// 운영 홈 칸 3D 아이콘(2026-12-02): 모든 칸에 아이콘이 정해져 있고 그림 파일·라이선스가 public/assets/icons3d에 있는지.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { HOME_WIDGETS, HOME_WIDGET_ICONS } from "@/pages/admin/AdminHomeBoard";

const iconDir = path.resolve(__dirname, "../../public/assets/icons3d");

describe("운영 홈 칸 3D 아이콘", () => {
  it("칸마다 아이콘이 있고 파일이 있어요(공유 칸 아이콘 + 매출처·공급사 카드 아이콘)", () => {
    for (const widget of HOME_WIDGETS) expect(HOME_WIDGET_ICONS[widget.id], widget.id).toBeTruthy();
    const names = new Set([...Object.values(HOME_WIDGET_ICONS), "shopping-bags", "farmer"]);
    for (const name of names) {
      const file = path.join(iconDir, `${name}.webp`);
      expect(existsSync(file), name).toBe(true);
      // WebP 머리(RIFF....WEBP)
      const head = readFileSync(file).subarray(0, 12).toString("latin1");
      expect(head.startsWith("RIFF") && head.endsWith("WEBP"), name).toBe(true);
    }
    expect(readFileSync(path.join(iconDir, "LICENSE.txt"), "utf8")).toContain("MIT License");
  });
});
