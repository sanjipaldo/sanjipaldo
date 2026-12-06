// 운영 홈 아이콘: 2026-12-02 칸마다 3D 그림이었다가, 2026-12-06 관리자 요청("3D로 바꾸고 나서 버벅거린다 — 메뉴만 3D, 나머지는 예전 2D로")으로
// 운영 홈·발주오라 대시보드 칸은 2D 선 아이콘(Icon3D.tsx ICON_2D). 같은 날 두 번째 요청("메뉴 아이콘도 그냥 2D로")으로 아래 탭(메뉴)도 2D였다가,
// 다섯 번째 요청("속도 괜찮아졌으니 왼쪽 메뉴·하단 메뉴 아이콘만 3D로")으로 아래 탭은 다시 3D 그림(TAB_IMAGES) — 운영 홈 칸은 그대로 2D.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { HOME_WIDGETS, HOME_WIDGET_ICONS } from "@/pages/admin/AdminHomeBoard";
import { CS_ICONS, FLOW_ICONS, KPI_ICONS } from "@/pages/admin/BaljuoraOfficialPanel";
import { ICON_2D, type Icon3DName } from "@/components/icon3d/Icon3D";
import { TAB_IMAGES } from "@/components/navigation/AppTabBar";

const iconDir = path.resolve(__dirname, "../../public/assets/icons3d");
const src = path.resolve(__dirname, "..");

describe("운영 홈 아이콘", () => {
  it("칸마다 아이콘이 있고, 운영 홈·발주오라 대시보드 아이콘은 모두 같은 뜻의 2D 선 아이콘이 있어요", () => {
    for (const widget of HOME_WIDGETS) expect(HOME_WIDGET_ICONS[widget.id], widget.id).toBeTruthy();
    expect(Object.keys(FLOW_ICONS)).toEqual(["total", "pending", "accepted", "purchased", "preparing", "shipping", "delivered"]);
    const names = new Set<Icon3DName>([...Object.values(HOME_WIDGET_ICONS), "shopping-bags", "farmer", ...Object.values(FLOW_ICONS), ...Object.values(CS_ICONS), ...Object.values(KPI_ICONS)]);
    for (const name of names) expect(ICON_2D[name], name).toBeTruthy();
  });

  it("휴대폰 아래 탭(메뉴)은 3D 그림(그림 파일·라이선스 있음), 운영 홈·발주오라 대시보드 칸은 3D 그림 주소를 쓰지 않음", () => {
    const tabBar = readFileSync(path.join(src, "components/navigation/AppTabBar.tsx"), "utf8");
    expect(tabBar).toContain('<MenuIcon3D name={image} size={26} className="app-tabbar-3d" />');
    for (const name of Object.values(TAB_IMAGES)) expect(existsSync(path.join(iconDir, `${name}.webp`)), name).toBe(true);
    expect(readFileSync(path.join(iconDir, "LICENSE.txt"), "utf8")).toContain("MIT License");
    for (const file of ["pages/admin/AdminHomeBoard.tsx", "pages/admin/BaljuoraOfficialPanel.tsx"]) {
      expect(readFileSync(path.join(src, file), "utf8"), file).not.toMatch(/MenuIcon3D|\/assets\/icons3d\/|TAB_IMAGES/);
    }
  });
});
