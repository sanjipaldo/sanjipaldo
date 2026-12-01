// 상품 정보 칸 화면(2026-11-26 관리자 요청 "발주오라 상품관리자 페이지와 빠지는 거 없이 양방향으로"):
// 관리자 상품 창의 '발주오라 상품 정보' 묶음과, 동기화 화면 맨 위 '동기화' 칸의 방향(DB센터 → 발주오라 ⇄ 발주오라 → DB센터)·옮길 것 고르기.
import React, { useState } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyProductExtras, type ProductExtras } from "@repo/shared/product-extras";
import type { BaljuoraFieldDiff } from "@repo/shared/baljuora-sync";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));

import { ProductExtrasSection, type BaljuoraExtraHint, type ProductExtrasStatus } from "@/pages/admin/ProductExtrasSection";
import { BaljuoraSimpleSync } from "@/pages/admin/BaljuoraSimpleSync";

afterEach(() => {
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

function Harness({ initial, status = "ready", baljuora = null, onChange }: { initial: ProductExtras; status?: ProductExtrasStatus; baljuora?: BaljuoraExtraHint; onChange?: (value: ProductExtras) => void }) {
  const [value, setValue] = useState(initial);
  return <ProductExtrasSection value={value} status={status} taxableDefault={false} baljuora={baljuora} onChange={(next) => { setValue(next); onChange?.(next); }} />;
}

describe("관리자 상품 창 > 발주오라 상품 정보", () => {
  it("과세 여부(자동·과세·비과세)·내용량·발주마감을 고치고, 발주오라 값이 다르면 칸 아래에 보여 줍니다", () => {
    const changes: ProductExtras[] = [];
    render(<Harness initial={{ ...emptyProductExtras(), barcode: "8801", certificationKinds: ["haccp"], taxonomyName: "농산물 > 과일" }} baljuora={{ extra: { barcode: "8802", description: "아삭한 부사" }, isTaxable: true }} onChange={(value) => changes.push(value)} />);
    const section = screen.getByRole("region", { name: "발주오라 상품 정보" });
    expect(within(section).getByText("발주오라: 8802")).toBeTruthy();
    expect(within(section).getByText("발주오라: 아삭한 부사")).toBeTruthy();
    expect(within(section).getByText("발주오라: 과세")).toBeTruthy(); // 자동(비과세)과 발주오라 과세가 다름
    fireEvent.click(within(section).getByRole("radio", { name: "과세" }));
    expect(changes.at(-1)?.isTaxable).toBe(true);
    expect(within(section).queryByText("발주오라: 과세")).toBeNull();
    fireEvent.change(within(section).getByLabelText("내용량 양"), { target: { value: "5" } });
    fireEvent.change(within(section).getByLabelText("내용량 단위"), { target: { value: "kg" } });
    fireEvent.change(within(section).getByLabelText("내용량 개수"), { target: { value: "10" } });
    fireEvent.change(within(section).getByLabelText("내용량 기준"), { target: { value: "each" } });
    expect(within(section).getByText("보이는 모양: 개당 0.5kg × 10개")).toBeTruthy();
    expect(changes.at(-1)).toMatchObject({ contentAmount: 5, contentUnit: "kg", contentCount: 10, contentBasis: "each" });
    // 인증·상품 분류는 발주오라에서 가져온 값을 보여 주기만
    expect(within(section).getByText("HACCP")).toBeTruthy();
    expect(within(section).getByText("농산물 > 과일")).toBeTruthy();
  });

  it("DB 업데이트 전(표 없음)이면 칸을 막고 안내합니다", () => {
    render(<Harness initial={emptyProductExtras()} status="missing" />);
    expect(screen.getByText(/운영 배포 후/)).toBeTruthy();
    // 칸 묶음(fieldset)을 막으면 브라우저가 안쪽 칸을 모두 막습니다.
    expect((screen.getByRole("radio", { name: "과세" }).closest("fieldset") as HTMLFieldSetElement).disabled).toBe(true);
  });
});

function diff(field: BaljuoraFieldDiff["field"], direction: BaljuoraFieldDiff["direction"], extra: Partial<BaljuoraFieldDiff> = {}): BaljuoraFieldDiff {
  return { field, doogo: "d", baljuora: "b", direction, ...extra };
}

describe("동기화 칸(양방향, 2026-12-02 맨 위 '동기화' 칸)", () => {
  const items = [
    { productId: "p-1", kind: "update" as const, diffs: [diff("supplyPrice", "pull"), diff("origin", "initial", { doogoEmpty: false, baljuoraEmpty: false }), diff("barcode", "pull", { doogo: null, doogoEmpty: true, baljuoraEmpty: false }), diff("certification", "pull", { doogo: null, doogoEmpty: true, baljuoraEmpty: false }), diff("visible", "initial", { doogo: 0, baljuora: 1, doogoEmpty: false, baljuoraEmpty: false })] },
    { productId: "p-2", kind: "update" as const, diffs: [diff("soldOut", "push", { doogo: 1, baljuora: 0, doogoEmpty: false, baljuoraEmpty: false }), diff("tradeType", "initial", { doogo: "overseas", baljuora: null, doogoEmpty: false, baljuoraEmpty: false })] }
  ];

  function show(onStartPush = vi.fn(async () => true)) {
    window.localStorage.clear();
    render(<BaljuoraSimpleSync items={items} baljuoraOnly={[]} compared lastCompareAt={new Date().toISOString()} treeOps={0} disabled={false} finishedCompare={null} onStartPush={onStartPush} onStartCompare={vi.fn(async () => null)} onPulled={vi.fn(async () => undefined)} />);
    return onStartPush;
  }

  const option = (label: string) => {
    const field = screen.getByText(label, { selector: ".bjs-field b" }).closest("label") as HTMLElement;
    return { text: field.querySelector("em")?.textContent, checked: (field.querySelector("input") as HTMLInputElement).checked };
  };

  it("DB센터 → 발주오라(기본): 보낼 수 있는 칸만 세요 — DB센터가 비어 있는 바코드·인증은 빼고 해외배송은 셈, 도매몰 노출은 처음에 고르지 않음", () => {
    show();
    expect(option("가격")).toEqual({ text: "1개 다름", checked: true });
    expect(option("품절")).toEqual({ text: "1개 다름", checked: true });
    // 상품 정보: p-1 원산지(DB센터 값 있음) · p-2 해외배송(보내기만)
    expect(option("상품 정보")).toEqual({ text: "2개 다름", checked: true });
    expect(option("도매몰 노출")).toEqual({ text: "1개 다름", checked: false });
    expect(option("상품명").text).toBe("0개 다름");
  });

  it("발주오라 → DB센터: 가져올 수 있는 칸만 세요 — 해외배송(보내기만)은 빼고 바코드·인증은 셈", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: /방향 바꾸기/ }));
    expect(option("가격").text).toBe("1개 다름");
    // 상품 정보: p-1(원산지·바코드·인증)만 · p-2 해외배송은 가져오지 않음
    expect(option("상품 정보").text).toBe("1개 다름");
    expect(option("품절").text).toBe("1개 다름");
    // 목록 일도 방향에 맞게
    expect(screen.queryByText("신규 상품 등록", { selector: ".bjs-field b" })).toBeNull();
    expect(screen.getByText("발주오라에만 있는 상품", { selector: ".bjs-field b" })).toBeTruthy();
    expect(screen.getByText("매입처", { selector: ".bjs-field b" })).toBeTruthy();
  });
});
