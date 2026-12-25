// 공급사 관리 > '삭제된 공급사' 탭(2026-12-25 관리자 요청 "공급사 목록에 영구 삭제한 것들이 나오는데 굳이 이렇게 표현하지 말고
// 탭으로 '삭제된 공급사' 하나 더 만들면 더 깔끔할 것 같다"). 화면은 읽기만 하고, 서버 GET /api/catalog/admin/suppliers/deleted를 씁니다.
import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DeletedSuppliersAdmin, deletedAtParts, type DeletedSupplierRow } from "@/pages/admin/DeletedSuppliersAdmin";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));

const root = path.resolve(__dirname, "..");
const read = (file: string) => readFileSync(path.resolve(root, file), "utf8");

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(status < 400 ? { ok: true, data } : { ok: false, error: { message: String(data) } }), { status, headers: { "Content-Type": "application/json" } });
}

const ROWS: DeletedSupplierRow[] = [
  {
    name: "이웃농장",
    deletedAt: "2026-12-20T06:05:00.000Z",
    by: "관리자",
    total: 0,
    items: []
  },
  {
    name: "브로식당",
    deletedAt: "2026-12-08T03:12:00.000Z",
    by: "운영 배포(관리자 요청)",
    total: 1234,
    items: [
      { key: "supplier", label: "공급사 정보(공급사 관리)", count: 1 },
      { key: "settlementRecords", label: "정산 기록(지급·수수료 상태·메모)", count: 1200 },
      { key: "feeInvoices", label: "판매 수수료 세금계산서 발행 기록", count: 33 }
    ]
  }
];

function stubApi(handler: (url: string) => Response | Promise<Response>) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    return handler(url);
  }));
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  toastMock.success.mockClear();
  toastMock.error.mockClear();
  document.body.innerHTML = "";
});

describe("삭제된 공급사 탭", () => {
  it("지운 때는 한국 시각으로 날짜 줄·시각 줄을 나눠 보여 줍니다(틀린 값은 그대로)", () => {
    expect(deletedAtParts("2026-12-08T03:12:00.000Z")).toEqual({ day: "2026년 12월 8일 (화)", time: "오후 12:12" });
    // 한국 시각으로 날짜가 넘어가는 때(UTC 12월 24일 밤 = 한국 25일 아침)
    expect(deletedAtParts("2026-12-24T22:30:00.000Z").day).toBe("2026년 12월 25일 (금)");
    expect(deletedAtParts("")).toEqual({ day: "-", time: "" });
    expect(deletedAtParts("어제")).toEqual({ day: "어제", time: "" });
  });

  it("최근에 지운 것부터 이름 · 지운 때 · 지운 사람 · 지운 기록을 보여 주고, '자세히'를 펼치면 지운 것마다 건수", async () => {
    const calls = stubApi((url) => url.includes("/api/catalog/admin/suppliers/deleted") ? json({ deletedSuppliers: ROWS }) : json("없는 주소", 404));
    render(<DeletedSuppliersAdmin />);
    expect(screen.getByRole("heading", { name: "삭제된 공급사" })).toBeTruthy();
    const table = await screen.findByRole("table");
    expect(calls.filter((url) => url.includes("/api/catalog/admin/suppliers/deleted"))).toHaveLength(1);
    expect(screen.getByText("영구 삭제한 공급사 2곳 · 최근에 지운 것부터")).toBeTruthy();

    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    // 번호는 아래에서부터(맨 위 = 가장 최근 = 가장 큰 번호), 이름 순서는 서버 순서 그대로
    expect(rows.map((row) => row.querySelector(".dsp-no")?.textContent)).toEqual(["2", "1"]);
    expect(rows.map((row) => row.querySelector(".dsp-name strong")?.textContent)).toEqual(["이웃농장", "브로식당"]);
    expect(rows[1].querySelector(".dsp-badge")?.textContent).toBe("영구 삭제");
    expect(rows[1].querySelector(".dsp-when strong")?.textContent).toBe("2026년 12월 8일 (화)");
    expect(rows[1].querySelector(".dsp-when small")?.textContent).toBe("오후 12:12");
    expect(rows[1].querySelector(".dsp-by")?.textContent).toBe("운영 배포(관리자 요청)");
    // 휴대폰 카드용 칸 이름
    expect([...rows[1].querySelectorAll("td")].map((cell) => cell.getAttribute("data-label"))).toEqual(["번호", "공급사명", "삭제한 때", "삭제한 사람", "지운 기록"]);

    // 기록이 없던 이름(지울 것이 없었음)
    expect(within(rows[0]).getByText("지운 기록 없음 · 이름만 목록에 남김")).toBeTruthy();
    // 지운 기록 합계 → 자세히
    const detail = rows[1].querySelector("details.dsp-detail") as HTMLDetailsElement;
    expect(detail.open).toBe(false);
    expect(detail.querySelector("summary")?.textContent).toBe("1,234건3가지 · 자세히");
    fireEvent.click(detail.querySelector("summary")!);
    const items = [...detail.querySelectorAll(".dsp-list li")].map((li) => [li.querySelector("span")?.textContent, li.querySelector("b")?.textContent]);
    expect(items).toEqual([["공급사 정보(공급사 관리)", "1"], ["정산 기록(지급·수수료 상태·메모)", "1,200"], ["판매 수수료 세금계산서 발행 기록", "33"]]);
    // 읽기만 하는 화면: 되돌리기·지우기 버튼 없음
    expect(document.querySelectorAll("button")).toHaveLength(0);
    expect(toastMock.error).not.toHaveBeenCalled();
  });

  it("지운 공급사가 없으면 빈 화면 안내", async () => {
    stubApi(() => json({ deletedSuppliers: [] }));
    render(<DeletedSuppliersAdmin />);
    expect(await screen.findByText("영구 삭제한 공급사가 없어요.")).toBeTruthy();
    expect(screen.getByText("영구 삭제한 공급사 0곳 · 최근에 지운 것부터")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("불러오지 못하면 알림 + '다시 불러오기'로 다시 읽어요", async () => {
    let fail = true;
    const calls = stubApi(() => fail ? json("서버가 잠시 쉬고 있어요.", 500) : json({ deletedSuppliers: ROWS.slice(1) }));
    render(<DeletedSuppliersAdmin />);
    expect(await screen.findByText("삭제된 공급사를 불러오지 못했어요.")).toBeTruthy();
    expect(screen.getByText("서버가 잠시 쉬고 있어요.")).toBeTruthy();
    expect(toastMock.error).toHaveBeenCalledWith("서버가 잠시 쉬고 있어요.");
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "다시 불러오기" }));
    expect(await screen.findByRole("table")).toBeTruthy();
    expect(screen.getByText("브로식당")).toBeTruthy();
    expect(screen.queryByText("삭제된 공급사를 불러오지 못했어요.")).toBeNull();
    expect(calls).toHaveLength(2);
  });

  it("공급사 목록 위 '영구 삭제한 공급사' 칸은 없앴어요(이 탭으로 옮김)", () => {
    const admin = read("pages/admin/CatalogAdmin.tsx");
    expect(admin).not.toMatch(/supplier-deleted-note|setDeletedSuppliers/);
    expect(read("catalog.css")).not.toContain("supplier-deleted-note");
    // 공급사 관리 네 번째 탭 · 처음 열 때 불러오는 화면 · 화면이 직접 자료를 읽음(CatalogAdmin이 /catalog/admin을 읽지 않음)
    expect(read("lib/admin-menu.ts")).toContain('{ section: "deletedSuppliers", label: "삭제된 공급사" }');
    expect(admin).toContain('import("./DeletedSuppliersAdmin")');
    expect(admin).toMatch(/childOwnsData = new Set<AdminSection>\(\[[^\]]*"deletedSuppliers"/);
  });
});
