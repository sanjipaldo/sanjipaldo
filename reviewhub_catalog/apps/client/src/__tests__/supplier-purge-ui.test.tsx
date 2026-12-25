// 공급사 영구 삭제 창(2026-12-08 관리자 요청 "브로식당 공급사 전체 다 영구 삭제 + 정산서 부분도 브로식당 꺼는 전체 삭제")
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SupplierPurgeModal, samePurgeName } from "@/pages/admin/supplier-purge-modal";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(status < 400 ? { ok: true, data } : { ok: false, error: { message: String(data) } }), { status, headers: { "Content-Type": "application/json" } });
}

const VIEW = {
  name: "브로식당",
  supplierId: "sup-bro",
  items: [
    { key: "supplier", label: "공급사 정보(공급사 관리)", count: 1 },
    { key: "account", label: "공급사 센터 로그인 계정", count: 0 },
    { key: "settlementRecords", label: "정산 기록(지급·수수료 상태·메모)", count: 3 },
    { key: "statements", label: "발급한 정산서", count: 2 }
  ],
  keepItems: [
    { key: "salesLines", label: "발주오라 주문 줄(판매 현황·발주오라 숫자에 그대로 · 정산에는 안 나옴)", count: 14 },
    { key: "products", label: "상품(매입처 이름 그대로 · 상품은 상품 리스트에서)", count: 2 }
  ],
  total: 6,
  alreadyDeleted: false
};

afterEach(() => {
  vi.unstubAllGlobals();
  toastMock.success.mockClear();
  toastMock.error.mockClear();
  document.body.innerHTML = "";
});

describe("공급사 영구 삭제 창", () => {
  it("이름 비교는 띄어쓰기·(주)를 무시합니다", () => {
    expect(samePurgeName(" 브로 식당 ", "브로식당")).toBe(true);
    expect(samePurgeName("(주)브로식당", "브로식당")).toBe(true);
    expect(samePurgeName("브로", "브로식당")).toBe(false);
    expect(samePurgeName("", "브로식당")).toBe(false);
  });

  it("지우는 것·남기는 것을 보여 주고, 이름을 그대로 입력해야 '영구 삭제'가 눌립니다", async () => {
    const posts: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/catalog/admin/suppliers/sup-bro/purge") && (init?.method ?? "GET") === "POST") {
        posts.push(JSON.parse(String(init?.body)));
        return json({ purge: { ...VIEW, deletedAt: "2026-12-08T05:00:00.000Z" } });
      }
      if (url.includes("/catalog/admin/suppliers/sup-bro/purge")) return json({ purge: VIEW });
      return json("없는 주소", 404);
    }));
    const onDone = vi.fn();
    const onClose = vi.fn();
    render(<SupplierPurgeModal supplier={{ id: "sup-bro", name: "브로식당" }} onClose={onClose} onDone={onDone} />);
    expect(screen.getByRole("dialog", { name: "브로식당 영구 삭제" })).toBeTruthy();
    await screen.findByText("되돌릴 수 없어요.");
    // 지우는 것: 0건인 칸은 숨기고 수만
    expect(screen.getByText("지우는 것").textContent).toContain("6건");
    expect(screen.getByText("정산 기록(지급·수수료 상태·메모)")).toBeTruthy();
    expect(screen.getByText("발급한 정산서")).toBeTruthy();
    expect(screen.queryByText("공급사 센터 로그인 계정")).toBeNull();
    expect(screen.getByText("그 밖 1가지는 기록이 없어요.")).toBeTruthy();
    // 남기는 것
    expect(screen.getByText(/발주오라 주문 줄/)).toBeTruthy();
    expect(screen.getByText("14")).toBeTruthy();
    const button = screen.getByRole("button", { name: /영구 삭제/ }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    const input = screen.getByLabelText("지울 공급사 이름");
    fireEvent.change(input, { target: { value: "브로" } });
    expect(button.disabled).toBe(true);
    fireEvent.change(input, { target: { value: "브로 식당" } });
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("브로식당"));
    expect(posts).toEqual([{ confirmName: "브로 식당" }]);
    expect(toastMock.success).toHaveBeenCalledWith("브로식당을(를) 영구 삭제했어요. 기록 6건을 지웠어요.", { description: "공급사 관리 › '삭제된 공급사' 탭에서 볼 수 있어요." });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("서버가 거절하면 알리고 창은 그대로입니다 · 미리 보기를 못 받으면 이유를 보여 줍니다", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => ((init?.method ?? "GET") === "POST"
      ? json("공급사 이름이 달라요. '브로식당'을(를) 그대로 입력해 주세요.", 400)
      : json({ purge: VIEW }))));
    const onDone = vi.fn();
    render(<SupplierPurgeModal supplier={{ id: "sup-bro", name: "브로식당" }} onClose={() => undefined} onDone={onDone} />);
    fireEvent.change(await screen.findByLabelText("지울 공급사 이름"), { target: { value: "브로식당" } });
    fireEvent.click(screen.getByRole("button", { name: /영구 삭제/ }));
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith("공급사 이름이 달라요. '브로식당'을(를) 그대로 입력해 주세요."));
    expect(onDone).not.toHaveBeenCalled();
    expect((screen.getByRole("button", { name: /영구 삭제/ }) as HTMLButtonElement).disabled).toBe(false);
    document.body.innerHTML = "";
    vi.stubGlobal("fetch", vi.fn(async () => json("공급사를 찾을 수 없어요. 공급사 관리를 새로 열어 주세요.", 404)));
    render(<SupplierPurgeModal supplier={{ id: "sup-x", name: "없는곳" }} onClose={() => undefined} onDone={onDone} />);
    expect((await screen.findByRole("alert")).textContent).toContain("공급사를 찾을 수 없어요");
  });
});
