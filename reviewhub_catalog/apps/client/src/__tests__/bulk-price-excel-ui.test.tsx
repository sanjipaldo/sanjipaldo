// 2026-12-03 관리자 요청 "엑셀로 가격 일괄 변경할 때 원가·수강생 단가·기본가를 한 번에" —
// 상품 리스트 선택 막대 '엑셀로 가격 바꾸기' 창: ① 체크한 상품 양식 받기 ② E·F·G 칸 고치기 ③ 고친 파일 올리기
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BulkPriceExcelModal, PRICE_EXCEL_COLUMNS } from "@/pages/admin/bulk-price-excel";

afterEach(() => cleanup());

describe("엑셀로 가격 바꾸기 창", () => {
  it("세 단계와 고칠 칸(E 원가 · F 수강생 단가 · G 기본가)을 보여 주고, 받기에 성공하면 '받았어요'로 바뀌어요", async () => {
    const onDownload = vi.fn(async () => true);
    const onUpload = vi.fn();
    const onClose = vi.fn();
    render(<BulkPriceExcelModal productCount={3} rowCount={5} busy={false} onDownload={onDownload} onUpload={onUpload} onClose={onClose} />);

    const dialog = screen.getByRole("dialog", { name: "엑셀로 가격 한 번에 바꾸기" });
    expect(dialog.textContent).toContain("체크한 상품 3개의 원가·수강생 단가·기본가");
    expect(within(dialog).getByText("양식 받기")).toBeTruthy();
    expect(within(dialog).getByText("엑셀에서 가격 고치기")).toBeTruthy();
    expect(within(dialog).getByText("고친 파일 올리기", { selector: "strong" })).toBeTruthy();
    // 옵션이 있으면 줄 수 안내
    expect(dialog.textContent).toContain("모두 5줄");
    const columns = within(dialog).getByRole("list", { name: "고칠 칸" });
    expect(within(columns).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["E원가(매입원가)", "F수강생 단가", "G기본가(일반공급가)"]);
    expect(PRICE_EXCEL_COLUMNS.map((column) => column.letter)).toEqual(["E", "F", "G"]);

    fireEvent.click(within(dialog).getByRole("button", { name: /체크한 상품 3개 받기/ }));
    await waitFor(() => expect(within(dialog).getByRole("status").textContent).toContain("받았어요"));
    expect(onDownload).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole("button", { name: /다시 받기/ })).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: /고친 파일 올리기/ }));
    expect(onUpload).toHaveBeenCalledTimes(1);

    // 위 X와 아래 '닫기' 둘 다 닫기
    const closeButtons = within(dialog).getAllByRole("button", { name: "닫기" });
    expect(closeButtons).toHaveLength(2);
    closeButtons.forEach((button) => fireEvent.click(button));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("받기에 실패하면 '받았어요'를 보이지 않고, 옵션이 없으면 줄 수 안내도 없어요 · 받는 중에는 버튼을 막아요", async () => {
    const onDownload = vi.fn(async () => false);
    const { rerender } = render(<BulkPriceExcelModal productCount={2} rowCount={2} busy={false} onDownload={onDownload} onUpload={vi.fn()} onClose={vi.fn()} />);
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).not.toContain("줄)");
    fireEvent.click(within(dialog).getByRole("button", { name: /체크한 상품 2개 받기/ }));
    await waitFor(() => expect(onDownload).toHaveBeenCalledTimes(1));
    expect(within(dialog).queryByRole("status")).toBeNull();

    rerender(<BulkPriceExcelModal productCount={2} rowCount={2} busy onDownload={onDownload} onUpload={vi.fn()} onClose={vi.fn()} />);
    expect((within(screen.getByRole("dialog")).getByRole("button", { name: /받는 중/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(screen.getByRole("dialog")).getByRole("button", { name: /고친 파일 올리기/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});
