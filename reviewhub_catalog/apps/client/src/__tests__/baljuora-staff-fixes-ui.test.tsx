// 2026-11-27 직원(MD) 신고 화면: 신규 등록의 '같은 상품으로 연결' · 발주오라에만 있음의 'DB센터에서 지운 상품' 표시 ·
// 도매몰 노출 두 묶음(발주오라 노출·DB센터 숨김 / 발주오라 미노출·DB센터 공개)과 상품별 고르기 — 2026-12-02부터 맨 위 '동기화' 칸(방향 화살표·전체 선택).
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BaljuoraFieldDiff } from "@repo/shared/baljuora-sync";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));
const apiFetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({ apiFetch: (...args: unknown[]) => apiFetch(...args) }));

import { BaljuoraSimpleSync } from "@/pages/admin/BaljuoraSimpleSync";
import { BaljuoraSyncAdmin } from "@/pages/admin/BaljuoraSyncAdmin";

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(status < 400 ? { ok: true, data } : { ok: false, error: { message: "실패" } }), { status, headers: { "Content-Type": "application/json" } });
}

function diff(field: BaljuoraFieldDiff["field"], direction: BaljuoraFieldDiff["direction"], extra: Partial<BaljuoraFieldDiff> = {}): BaljuoraFieldDiff {
  return { field, doogo: 1000, baljuora: 2000, direction, ...extra };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  apiFetch.mockReset();
  toastMock.success.mockReset();
  toastMock.info.mockReset();
  toastMock.error.mockReset();
});

describe("동기화 칸: 도매몰 노출 두 묶음(2026-12-02 맨 위 '동기화' 칸으로 옮김)", () => {
  const visible = (doogo: number, baljuora: number) => diff("visible", "initial", { doogo, baljuora, doogoEmpty: false, baljuoraEmpty: false });
  const items = [
    { productId: "p-on-1", kind: "update" as const, name: "청도 반시 5kg", code: "PD-1", diffs: [visible(0, 1)] },
    { productId: "p-on-2", kind: "update" as const, name: "레드키위 3kg", code: "PD-2", diffs: [visible(0, 1), diff("supplyPrice", "initial")] },
    { productId: "p-off-1", kind: "update" as const, name: "단감 10kg", code: "PD-3", diffs: [visible(1, 0), diff("supplyPrice", "initial")] }
  ];
  const only = [
    { id: "bj-a", isVisible: true, isSoldOut: false, deletedMatch: { id: "p-del", name: "지운 상품", code: "PD-D" } },
    { id: "bj-b", isVisible: true, isSoldOut: false },
    { id: "bj-c", isVisible: true, isSoldOut: false, sameNameProduct: { id: "p-same", name: "이름 같은 상품", code: null } }
  ];

  const chooseVisible = () => {
    const label = screen.getByText("도매몰 노출", { selector: ".bjs-field b" }).closest("label") as HTMLElement;
    fireEvent.click(label.querySelector("input") as HTMLInputElement);
  };

  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it("발주오라 → DB센터: 동기화를 누르면 먼저 읽고, 다 읽으면 저절로 반영 — 숨김 → 공개 2개 · 고르지 않은 상품은 도매몰 노출 없이 가져와요", async () => {
    vi.stubGlobal("confirm", vi.fn(() => true));
    const bodies: Array<{ path: string; body: unknown }> = [];
    apiFetch.mockImplementation(async (path: string, init?: RequestInit) => {
      bodies.push({ path, body: init?.body ? JSON.parse(String(init.body)) : null });
      if (path === "/baljuora/admin/categories/align/run") return json({ done: true, busy: false, preview: { last: { totals: { createdCategories: 2, linksChanged: 5, failed: 0 } } } });
      return json({ updated: 1, created: 1, restored: 1, unchanged: 0, failed: [], skipped: [] });
    });
    const onStartCompare = vi.fn(async () => "job-read");
    const onPulled = vi.fn(async () => undefined);
    const props = { items, baljuoraOnly: only, compared: true, treeOps: 0, disabled: false, onStartPush: vi.fn(async () => true), onStartCompare, onPulled };
    const view = render(<BaljuoraSimpleSync {...props} lastCompareAt="2026-12-01T00:00:00Z" finishedCompare={null} />);
    // 방향 바꾸기: DB센터 → 발주오라(기본) → 발주오라 → DB센터
    expect(screen.getByText(/DB센터 값으로/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /방향 바꾸기/ }));
    expect(screen.getByText(/발주오라 값으로/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /동기화.*발주오라 → DB센터/ })).toBeTruthy();
    // 도매몰 노출 고르기 → 두 묶음 · '단감 10kg'(공개 → 숨김)만 빼기
    chooseVisible();
    const split = screen.getByLabelText("도매몰 노출이 다른 상품");
    expect(within(split).getByText("DB센터 숨김 → 공개")).toBeTruthy();
    expect(within(split).getByText("DB센터 공개 → 숨김")).toBeTruthy();
    expect(within(split).getByText("2 / 2")).toBeTruthy();
    fireEvent.click(within(split).getByRole("checkbox", { name: /단감 10kg/ }));
    expect(within(split).getByText("0 / 1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /동기화.*발주오라 → DB센터/ }));
    const message = String((window.confirm as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]);
    expect(message).toContain("발주오라 → DB센터로 동기화할까요?");
    expect(message).toContain("도매몰 노출: DB센터 숨김 → 공개 2개 · 공개 → 숨김 0개");
    expect(message).toContain("발주오라에만 있는 상품 2개 — DB센터에 숨김으로 등록");
    await waitFor(() => expect(onStartCompare).toHaveBeenCalledWith({ type: "compare", sales: false, suppliers: false }));
    // 아직 읽는 중: 반영하지 않음
    expect(bodies).toHaveLength(0);
    expect(screen.getByText(/발주오라 값을 읽고 있어요/)).toBeTruthy();
    // 읽기가 끝나면(마지막으로 읽은 때가 누른 뒤) 저절로: 카테고리 맞추기 → 고른 칸 → 발주오라에만 있는 상품
    view.rerender(<BaljuoraSimpleSync {...props} lastCompareAt={new Date(Date.now() + 1000).toISOString()} finishedCompare={{ id: "job-read", status: "done", summary: null }} />);
    await waitFor(() => expect(onPulled).toHaveBeenCalled());
    // 끝나면 머리의 마지막 발주오라 → DB센터 시각을 적음(2026-12-02)
    expect(bodies.map((entry) => entry.path)).toEqual(["/baljuora/admin/categories/align/run", "/baljuora/admin/pull", "/baljuora/admin/pull", "/baljuora/admin/pull", "/baljuora/admin/sync-times/pull"]);
    const pulls = bodies.slice(1).map((entry) => entry.body) as Array<{ productIds?: string[]; fields?: string[]; baljuoraIds?: string[] }>;
    expect(pulls[0]).toMatchObject({ productIds: ["p-on-1", "p-on-2"] });
    expect(pulls[0]?.fields).toContain("visible");
    expect(pulls[0]?.fields).not.toContain("category");
    expect(pulls[0]?.fields).not.toContain("tradeType");
    // '단감 10kg'은 도매몰 노출만 빼고 공급가는 그대로 가져옴
    expect(pulls[1]).toMatchObject({ productIds: ["p-off-1"] });
    expect(pulls[1]?.fields).not.toContain("visible");
    expect(pulls[1]?.fields).toContain("supplyPrice");
    // 이름 같은 상품(bj-c)은 빼고 가져옴
    expect(pulls[2]).toEqual({ baljuoraIds: ["bj-a", "bj-b"] });
    expect(await screen.findByText(/카테고리: 새 카테고리 2개 · 상품 5개/)).toBeTruthy();
    expect(window.sessionStorage.getItem("doogo:baljuora-simple-pull")).toBeNull();
  });

  it("발주오라 → DB센터: 읽기가 실패하면 반영하지 않고 알려요", async () => {
    vi.stubGlobal("confirm", vi.fn(() => true));
    window.localStorage.setItem("doogo:baljuora-sync-direction", "pull");
    const props = { items, baljuoraOnly: only, compared: true, treeOps: 0, disabled: false, onStartPush: vi.fn(async () => true), onStartCompare: vi.fn(async () => "job-x"), onPulled: vi.fn(async () => undefined) };
    const view = render(<BaljuoraSimpleSync {...props} lastCompareAt="2026-12-01T00:00:00Z" finishedCompare={null} />);
    fireEvent.click(screen.getByRole("button", { name: /동기화.*발주오라 → DB센터/ }));
    await waitFor(() => expect(props.onStartCompare).toHaveBeenCalled());
    view.rerender(<BaljuoraSimpleSync {...props} lastCompareAt="2026-12-01T00:00:00Z" finishedCompare={{ id: "job-x", status: "expired", summary: null }} />);
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith(expect.stringContaining("책갈피를 누르지 않아")));
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("DB센터 → 발주오라: 고른 칸·목록 일과 도매몰 노출에서 뺀 상품으로 상품 동기화(읽고 → 이어서 보내기)를 시작해요 · 전체 선택", async () => {
    vi.stubGlobal("confirm", vi.fn(() => true));
    const onStartPush = vi.fn<(options: Record<string, unknown>) => Promise<boolean>>(async () => true);
    render(<BaljuoraSimpleSync items={items} baljuoraOnly={only} compared lastCompareAt="2026-12-01T00:00:00Z" treeOps={3} disabled={false} finishedCompare={null} onStartPush={onStartPush} onStartCompare={vi.fn(async () => null)} onPulled={vi.fn(async () => undefined)} />);
    expect(screen.getByRole("button", { name: /동기화.*DB센터 → 발주오라/ })).toBeTruthy();
    chooseVisible();
    const split = screen.getByLabelText("도매몰 노출이 다른 상품");
    expect(within(split).getByText("발주오라 노출 → 미노출")).toBeTruthy();
    expect(within(split).getByText("발주오라 미노출 → 노출")).toBeTruthy();
    // '발주오라 노출 → 미노출' 묶음 통째로 빼기
    fireEvent.click(within(split).getByRole("checkbox", { name: /발주오라 노출 → 미노출/ }));
    // 묶음상품은 빼고 보내기
    fireEvent.click(screen.getByText("묶음상품", { selector: ".bjs-field b" }).closest("label")!.querySelector("input")!);
    fireEvent.click(screen.getByRole("button", { name: /동기화.*DB센터 → 발주오라/ }));
    const message = String((window.confirm as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]);
    expect(message).toContain("DB센터 → 발주오라로 동기화할까요?");
    expect(message).toContain("카테고리 목록 3건(추가·이름 변경)도 먼저 보내요.");
    expect(message).toContain("도매몰 노출: 발주오라 노출 → 미노출 0개");
    await waitFor(() => expect(onStartPush).toHaveBeenCalledTimes(1));
    const options = onStartPush.mock.calls[0]![0] as unknown as { fields: string[]; visibleSkip: string[] } & Record<string, unknown>;
    expect(options).toMatchObject({ updates: true, creates: true, hides: true, categories: true, bundles: false, visibleSkip: ["p-on-1", "p-on-2"] });
    expect(options.fields).toEqual(expect.arrayContaining(["name", "supplyPrice", "groupPrice", "consumerPrice", "purchaseCost", "image", "category", "shippingPolicy", "soldOut", "visible", "origin", "tradeType"]));
    // 인증은 발주오라에서 가져오기만 해요
    expect(options.fields).not.toContain("certification");

    // 전체 선택: 모두 끄면 동기화 버튼이 막히고, 다시 누르면 모두 켜짐
    const all = screen.getByRole("checkbox", { name: "옮길 것 전체 선택" }) as HTMLInputElement;
    fireEvent.click(all);
    expect(all.checked).toBe(true);
    fireEvent.click(all);
    expect(all.checked).toBe(false);
    expect((screen.getByRole("button", { name: /동기화.*DB센터 → 발주오라/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("발주오라 동기화 화면: 같은 이름 상품 · 지운 상품", () => {
  const overview = { settings: { merchantSlug: "doogobiz24", groupKeyword: "황금농부", categoryMap: {}, baljuoraCategoryMap: {}, shippingPolicyMap: {}, templateCode: null }, doogoCategories: [{ id: "c-ovs", name: "✈️ 해외 건강식품", shippingType: "overseas" }], baljuoraCategories: [], group: null, linkedCount: 1, lastCompareAt: "2026-11-27T01:00:00Z", lastPushAt: null, activeJob: null, jobs: [] };
  const base = { categoryId: "c-ovs", isVisible: true, baljuoraId: null, supplierName: "비타숲", diffs: [], syncStatus: null, lastPushedAt: null, imageUrl: null };
  let changes: Record<string, unknown>;

  beforeEach(() => {
    changes = {
      compared: true,
      lastCompareAt: "2026-11-27T01:00:00Z",
      linkedCount: 1,
      productCount: 3,
      groupPriceReadable: true,
      extrasReady: true,
      unmappedCategories: [],
      items: [
        { ...base, productId: "p-copy", kind: "new", code: "PD1780667766602-1", name: "마우리엔젯 로얄제리 30캡슐", sameName: { baljuoraId: "bj-mau", code: "PD1793847942852", name: "마우리엔젯 로얄제리 30캡슐", holder: { id: "p-hidden", name: "마우리엔젯 로얄제리 30캡슐", code: "PD1793847942852", isVisible: false, deleted: false }, blocked: null } },
        { ...base, productId: "p-blocked", kind: "new", code: "PD-9-1", name: "봄날 사과 5kg", sameName: { baljuoraId: "bj-apple", code: "PD-9", name: "봄날 사과 5kg", holder: { id: "p-apple", name: "봄날 사과 5kg", code: "PD-9", isVisible: true, deleted: false }, blocked: "DB센터 공개 상품 '봄날 사과 5kg'(PD-9)이 이미 이 발주오라 상품과 연결돼 있어요." } },
        { ...base, productId: "p-plain", kind: "new", code: "PD-NEW", name: "새 상품" }
      ],
      baljuoraOnly: [
        { kind: "product", id: "bj-kiwi", code: "PD1791337169317", name: "[제] 레드키위 대과 / 5kg", supplyPrice: 45480, consumerPrice: null, purchaseCost: null, imageUrls: [], isVisible: true, isSoldOut: false, updatedAt: null, deletedMatch: { id: "p-kiwi", name: "[제] 레드키위 대과 / 5kg", code: "PD1791337169317" } }
      ]
    };
  });

  function mockApi(onLink?: (body: unknown) => void, onPull?: (body: unknown) => void) {
    apiFetch.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path.startsWith("/baljuora/admin/overview")) return json(overview);
      if (path.startsWith("/baljuora/admin/changes")) return json(changes);
      if (path === "/baljuora/admin/link-same-name") {
        onLink?.(JSON.parse(String(init?.body)));
        return json({ linked: 1, removed: 1, items: [], failed: [] });
      }
      if (path === "/baljuora/admin/pull") {
        onPull?.(JSON.parse(String(init?.body)));
        return json({ updated: 0, created: 1, restored: 1, unchanged: 0, failed: [], skipped: [] });
      }
      return json({});
    });
  }

  it("신규 등록 탭: 같은 이름 발주오라 상품을 보여 주고 '같은 상품으로 연결'로 잇고, 막힌 상품은 이유를 보여 주며 동기화에서 뺍니다", async () => {
    vi.stubGlobal("confirm", vi.fn(() => true));
    vi.stubGlobal("open", vi.fn());
    const links: unknown[] = [];
    mockApi((body) => links.push(body));
    render(<BaljuoraSyncAdmin />);
    fireEvent.click(await screen.findByRole("tab", { name: /신규 등록/ }));
    const row = screen.getByText("마우리엔젯 로얄제리 30캡슐", { selector: "strong" }).closest(".bj-row") as HTMLElement;
    expect(within(row).getByText("발주오라에 같은 이름 상품")).toBeTruthy();
    expect(within(row).getByText("PD1793847942852")).toBeTruthy();
    expect(within(row).getByText(/DB센터 숨김 상품\(PD1793847942852\)과 연결됨 · 연결하면 그 중복 상품은 삭제/)).toBeTruthy();
    const blocked = screen.getByText("봄날 사과 5kg", { selector: "strong" }).closest(".bj-row") as HTMLElement;
    expect(within(blocked).getByText(/이미 이 발주오라 상품과 연결돼 있어요/)).toBeTruthy();
    expect(within(blocked).queryByText("같은 상품으로 연결", { selector: "button" })).toBeNull();
    // 위 '이름 같은 상품 연결'은 바로 연결할 수 있는 1개만
    expect(screen.getByRole("button", { name: /이름 같은 상품 연결 1개/ })).toBeTruthy();

    // 줄 전체가 <label>이라 줄 안 버튼의 접근 이름은 줄 글자 전체가 됨 → 글자로 찾음
    fireEvent.click(within(row).getByText("같은 상품으로 연결", { selector: "button" }));
    const message = String((window.confirm as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]);
    expect(message).toContain("DB센터 상품코드 PD1780667766602-1 → PD1793847942852");
    expect(message).toContain("중복이라 삭제해요");
    await waitFor(() => expect(links).toEqual([{ productIds: ["p-copy"] }]));
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith(expect.stringContaining("1개를 발주오라 상품과 연결했습니다 · DB센터 숨김 중복 상품 1개 삭제")));

    // 전체 선택 후 동기화: 같은 이름 상품은 빼고 새 상품만 작업으로 만듦
    const jobs: unknown[] = [];
    apiFetch.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === "/baljuora/admin/jobs") {
        jobs.push(JSON.parse(String(init?.body)));
        return json({ job: { id: "job-1", type: "push", status: "waiting", createdAt: "2026-11-27T01:00:00Z", startedAt: null, finishedAt: null, expiresAt: "2026-11-27T02:00:00Z", total: 1, progress: null, summary: null }, code: "ABCDE-FGH23", consoleUrl: "https://console.baljuora.com/doogobiz24/dashboard#doogo-sync=ABCDEFGH23" });
      }
      if (path.startsWith("/baljuora/admin/overview")) return json(overview);
      if (path.startsWith("/baljuora/admin/changes")) return json(changes);
      return json({});
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "전체 선택" }));
    fireEvent.click(screen.getByRole("button", { name: /선택 3개 동기화/ }));
    await waitFor(() => expect(jobs).toEqual([{ type: "push", productIds: ["p-plain"] }]));
    expect(toastMock.info).toHaveBeenCalledWith(expect.stringContaining("이름이 같은 상품이 있는 2개는 보내지 않았어요"));
  });

  it("발주오라에만 있음 탭: DB센터에서 지운 상품은 표시하고, 가져오면 되살린다고 확인 창에 알립니다", async () => {
    vi.stubGlobal("confirm", vi.fn(() => true));
    const pulls: unknown[] = [];
    mockApi(undefined, (body) => pulls.push(body));
    render(<BaljuoraSyncAdmin />);
    fireEvent.click(await screen.findByRole("tab", { name: /발주오라에만 있음/ }));
    expect(screen.getByText("DB센터에서 지운 상품 · 가져오면 숨김으로 되살려요")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "전체 선택" }));
    fireEvent.click(screen.getByRole("button", { name: /DB센터로 가져오기/ }));
    expect(String((window.confirm as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0])).toContain("그중 1개는 DB센터에서 지운 상품과 상품코드가 같아 새로 만들지 않고 그 상품을 숨김으로 되살려");
    await waitFor(() => expect(pulls).toEqual([{ baljuoraIds: ["bj-kiwi"] }]));
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("1개를 DB센터에 등록했습니다(지운 상품 1개는 숨김으로 되살림)."));
  });
});
