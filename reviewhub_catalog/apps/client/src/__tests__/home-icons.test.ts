// 운영 홈 아이콘: 2026-12-02 칸마다 3D 그림이었다가, 2026-12-06 관리자 요청("3D로 바꾸고 나서 버벅거린다 — 메뉴만 3D, 나머지는 예전 2D로")으로
// 운영 홈·발주오라 대시보드 칸은 2D 선 아이콘(Icon3D.tsx ICON_2D). 같은 날 두 번째 요청("메뉴 아이콘도 그냥 2D로")으로 아래 탭(메뉴)도 2D라
// 3D 그림(public/assets/icons3d — 파일만 남음)은 화면 어디에서도 받지 않습니다.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { HOME_WIDGETS, HOME_WIDGET_ICONS } from "@/pages/admin/AdminHomeBoard";
import { CS_ICONS, FLOW_ICONS, KPI_ICONS } from "@/pages/admin/BaljuoraOfficialPanel";
import { ICON_2D, type Icon3DName } from "@/components/icon3d/Icon3D";

const iconDir = path.resolve(__dirname, "../../public/assets/icons3d");
const src = path.resolve(__dirname, "..");

describe("운영 홈 아이콘", () => {
  it("칸마다 아이콘이 있고, 운영 홈·발주오라 대시보드 아이콘은 모두 같은 뜻의 2D 선 아이콘이 있어요", () => {
    for (const widget of HOME_WIDGETS) expect(HOME_WIDGET_ICONS[widget.id], widget.id).toBeTruthy();
    expect(Object.keys(FLOW_ICONS)).toEqual(["total", "pending", "accepted", "purchased", "preparing", "shipping", "delivered"]);
    const names = new Set<Icon3DName>([...Object.values(HOME_WIDGET_ICONS), "shopping-bags", "farmer", ...Object.values(FLOW_ICONS), ...Object.values(CS_ICONS), ...Object.values(KPI_ICONS)]);
    for (const name of names) expect(ICON_2D[name], name).toBeTruthy();
  });

  it("휴대폰 아래 탭(메뉴)도 2D 선 아이콘 — 3D 그림 주소를 쓰지 않음(남은 그림 파일은 라이선스와 함께)", () => {
    const tabBar = readFileSync(path.join(src, "components/navigation/AppTabBar.tsx"), "utf8");
    expect(tabBar).not.toMatch(/\/assets\/icons3d\/|TAB_IMAGES|<img className="app-tabbar-3d"/);
    expect(readFileSync(path.join(iconDir, "LICENSE.txt"), "utf8")).toContain("MIT License");
  });
});
