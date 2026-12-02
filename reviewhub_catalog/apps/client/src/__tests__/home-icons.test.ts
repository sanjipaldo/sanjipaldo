// 운영 홈 칸 3D 아이콘(2026-12-02): 모든 칸에 아이콘이 정해져 있고 그림 파일·라이선스가 public/assets/icons3d에 있는지.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { HOME_WIDGETS, HOME_WIDGET_ICONS } from "@/pages/admin/AdminHomeBoard";
import { CS_ICONS, FLOW_ICONS, KPI_ICONS, MEDAL_ICONS } from "@/pages/admin/BaljuoraOfficialPanel";
import { TAB_IMAGES } from "@/components/navigation/AppTabBar";

const iconDir = path.resolve(__dirname, "../../public/assets/icons3d");

describe("운영 홈 칸 3D 아이콘", () => {
  it("칸마다 아이콘이 있고 파일이 있어요(공유 칸 아이콘 + 매출처·공급사 카드 아이콘)", () => {
    for (const widget of HOME_WIDGETS) expect(HOME_WIDGET_ICONS[widget.id], widget.id).toBeTruthy();
    // + 발주오라 대시보드 상태 칸·취소/반품/교환 칩(2026-12-02 3D) + 위 줄 '발주오라' 버튼 장바구니
    // + 기간별 매출 큰 숫자 카드·매출처/상품 메달·휴대폰 아래 탭(2026-12-02 두 번째 요청)
    const names = new Set([...Object.values(HOME_WIDGET_ICONS), "shopping-bags", "farmer", ...Object.values(FLOW_ICONS), ...Object.values(CS_ICONS), "shopping-cart", ...Object.values(KPI_ICONS), ...MEDAL_ICONS, ...Object.values(TAB_IMAGES)]);
    expect(Object.keys(FLOW_ICONS)).toEqual(["total", "pending", "accepted", "purchased", "preparing", "shipping", "delivered"]);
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
