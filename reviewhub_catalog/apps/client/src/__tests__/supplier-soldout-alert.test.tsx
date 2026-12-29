// 공급사 품절 요청 알림(2026-12-29 관리자 요청 "공급사가 상품 품절을 올리면 마스터 쪽에 알림이 울리고 두고푸드 팀이 바로 품절 처리"):
// 관리자 화면 오른쪽 아래 빨간 창(supplier-soldout-alert.tsx) — 수·최근 요청·변경 요청 화면 링크 · 닫으면 새 요청이 올 때까지 숨김.
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { AdminFloatAlerts, SupplierSoldOutAlert, readSoldOutLatest, type SupplierSoldOutBrief } from "@/pages/admin/supplier-soldout-alert";

const root = path.resolve(__dirname, "..");
const hidden = String.fromCharCode(0xbc1c, 0xc8fc, 0xc624, 0xb77c);

const apple: SupplierSoldOutBrief = { id: "req-1", supplierName: "봄날농원", productName: "봄날 사과 5kg", requestedAt: "2026-12-29T05:02:00.000Z" };
const pear: SupplierSoldOutBrief = { id: "req-2", supplierName: "봄날농원", productName: "봄날 배 7.5kg", requestedAt: "2026-12-29T04:40:00.000Z", withOtherChanges: true };

function renderAlert(count: number, latest: SupplierSoldOutBrief[]) {
  return render(<MemoryRouter><SupplierSoldOutAlert count={count} latest={latest} /></MemoryRouter>);
}

afterEach(() => cleanup());

describe("공급사 품절 요청 알림 창", () => {
  it("품절 요청이 없으면 아무것도 그리지 않아요", () => {
    const view = renderAlert(0, []);
    expect(view.container.innerHTML).toBe("");
    view.rerender(<MemoryRouter><SupplierSoldOutAlert count={2} latest={[]} /></MemoryRouter>);
    expect(view.container.innerHTML).toBe("");
  });

  it("수 · 최근 요청(상품 · 공급사 · 요청한 때) · 남은 수 · 승인하면 바로 품절 안내 · '품절 처리하러 가기'는 변경 요청 화면", () => {
    renderAlert(4, [apple, pear]);
    const alert = screen.getByRole("status", { name: "공급사 품절 요청 알림" });
    expect(alert.textContent).toContain("공급사 품절 요청");
    expect(alert.textContent).toContain("공급사가 품절을 알렸어요 · 4건");
    const items = alert.querySelectorAll(".sso-alert-list li");
    expect(items).toHaveLength(2);
    expect(items[0].querySelector("b")?.textContent).toBe("봄날 사과 5kg");
    expect(items[0].querySelector("time")?.getAttribute("dateTime")).toBe(apple.requestedAt);
    expect(items[0].querySelector("time")?.textContent).toBe("12.29(화) 14:02");
    expect(items[0].querySelector(".sso-alert-who")?.textContent).toBe("봄날농원 · 품절 요청");
    expect(items[1].querySelector(".sso-alert-who")?.textContent).toBe("봄날농원 · 품절 요청 · 다른 변경도 함께");
    expect(alert.textContent).toContain("외 2건은 변경 요청에서 볼 수 있어요.");
    expect(alert.textContent).toContain("변경 요청에서 승인하면 바로 품절로 바뀌어요.");
    expect(screen.getByRole("link", { name: "품절 처리하러 가기" }).getAttribute("href")).toBe("/admin/supplierRequests");
    expect(alert.textContent).not.toContain(hidden);
  });

  it("닫으면 숨고, 같은 요청이면 계속 숨김 · 새 품절 요청이 오거나 같은 상품을 다시 요청하면 다시 보여요", () => {
    const view = renderAlert(1, [apple]);
    fireEvent.click(screen.getByRole("button", { name: "알림 창 닫기(새 품절 요청이 오면 다시 보여요)" }));
    expect(screen.queryByRole("status")).toBeNull();
    // 1분 뒤 같은 응답(새 배열)이 와도 그대로 숨김
    view.rerender(<MemoryRouter><SupplierSoldOutAlert count={1} latest={[{ ...apple }]} /></MemoryRouter>);
    expect(screen.queryByRole("status")).toBeNull();
    // 새 요청
    view.rerender(<MemoryRouter><SupplierSoldOutAlert count={2} latest={[pear, apple]} /></MemoryRouter>);
    expect(screen.getByRole("status", { name: "공급사 품절 요청 알림" }).textContent).toContain("2건");
    fireEvent.click(screen.getByRole("button", { name: "알림 창 닫기(새 품절 요청이 오면 다시 보여요)" }));
    expect(screen.queryByRole("status")).toBeNull();
    // 같은 상품을 다시 요청(같은 요청이 고쳐져 요청한 때가 바뀜)
    view.rerender(<MemoryRouter><SupplierSoldOutAlert count={2} latest={[{ ...apple, requestedAt: "2026-12-29T06:00:00.000Z" }, pear]} /></MemoryRouter>);
    expect(screen.getByRole("status", { name: "공급사 품절 요청 알림" })).toBeTruthy();
  });

  it("요약 응답 읽기: 모르는 모양은 버리고 빈 이름·때는 비워 둬요", () => {
    expect(readSoldOutLatest(undefined)).toEqual([]);
    expect(readSoldOutLatest({ id: "x" })).toEqual([]);
    expect(readSoldOutLatest([null, 3, { id: 5, productName: "숫자 번호" }, { id: "r", productName: "봄날 사과 5kg" }, { id: "s", supplierName: "봄날농원", productName: "봄날 배 7.5kg", requestedAt: "2026-12-29T04:40:00.000Z", withOtherChanges: true }])).toEqual([
      { id: "r", supplierName: "", productName: "봄날 사과 5kg", requestedAt: "", withOtherChanges: false },
      { id: "s", supplierName: "봄날농원", productName: "봄날 배 7.5kg", requestedAt: "2026-12-29T04:40:00.000Z", withOtherChanges: true }
    ]);
    // 공급사 이름이 비어 있으면 '공급사', 요청한 때를 모르면 시각 없이
    renderAlert(1, readSoldOutLatest([{ id: "r", productName: "봄날 사과 5kg" }]));
    expect(document.querySelector(".sso-alert-who")?.textContent).toBe("공급사 · 품절 요청");
    expect(document.querySelector(".sso-alert-row time")).toBeNull();
  });

  it("알림 창 모음: 오른쪽 아래 한 자리에 위아래로 쌓고, 빈 모음은 숨겨요(CSS) · 휴대폰은 아래 탭 위", () => {
    const view = render(<MemoryRouter><AdminFloatAlerts>{null}</AdminFloatAlerts></MemoryRouter>);
    expect(view.container.querySelector(".admin-float-alerts")?.childElementCount).toBe(0);
    const css = readFileSync(path.resolve(root, "pages/admin/supplier-soldout-alert.css"), "utf8");
    expect(css).toMatch(/\.admin-float-alerts \{ position: fixed; z-index: 70; right: 24px; bottom: 24px; display: flex; flex-direction: column;/);
    expect(css).toContain(".admin-float-alerts:empty { display: none; }");
    expect(css).toContain(".admin-float-alerts > .spc-alert { position: static; width: auto; }");
    expect(css).toContain("@media (prefers-reduced-motion: reduce) { .sso-alert { animation: none; } }");
    const tabbar = readFileSync(path.resolve(root, "components/navigation/app-tabbar.css"), "utf8");
    expect(tabbar).toContain(".admin-shell .admin-float-alerts { bottom: calc(var(--app-tabbar-space) + 10px); }");
    expect(tabbar).not.toContain(".admin-shell .spc-alert {");
  });
});
