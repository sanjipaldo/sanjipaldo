// 발주오라 동기화 화면 '동기화' 칸 머리의 마지막 동기화(2026-12-02 관리자 요청 "최근에 몇월 몇일날 DB센터에서 > 발주오라에 넘겼는지 …
// 반대로도, 발주오라에서 > 이쪽으로 넘어가는 것 몇월 몇시에 동기화했는지"): 방향마다 날짜·시각·N시간 전, 지금 고른 방향 칸 강조,
// 발주오라 → DB센터 반영이 끝나면(바꿀 것이 없어도) 서버에 시각을 적음 · 고른 일이 모두 실패하면 적지 않음.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));
const apiFetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({ apiFetch: (...args: unknown[]) => apiFetch(...args) }));

import { BaljuoraSimpleSync, LastSyncList } from "@/pages/admin/BaljuoraSimpleSync";

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(status < 400 ? { ok: true, data } : { ok: false, error: { message: "실패" } }), { status, headers: { "Content-Type": "application/json" } });
}

const baseProps = () => ({
  items: [],
  baljuoraOnly: [],
  compared: true,
  treeOps: 0,
  disabled: false,
  onStartPush: vi.fn(async () => true),
  onStartCompare: vi.fn(async () => "job-read"),
  onPulled: vi.fn(async () => undefined)
});

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  apiFetch.mockReset();
  toastMock.success.mockReset();
  toastMock.error.mockReset();
});

describe("동기화 칸 머리: 마지막 동기화(2026-12-02)", () => {
  it("방향마다 한국 날짜·시각과 N시간 전 · 지금 고른 방향 칸을 강조하고 방향을 바꾸면 따라가요", () => {
    vi.useFakeTimers({ now: new Date("2026-12-02T02:41:00Z"), toFake: ["Date"] });
    render(<BaljuoraSimpleSync {...baseProps()} lastCompareAt="2026-12-01T00:00:00Z" finishedCompare={null} syncTimes={{ push: "2026-12-01T23:41:00Z", pull: "2026-11-30 09:05:00" }} />);
    const list = screen.getByRole("list", { name: "마지막 동기화" });
    const [push, pull] = within(list).getAllByRole("listitem");
    expect(push.textContent).toContain("DB센터 → 발주오라");
    expect(push.textContent).toContain("12월 2일 (수) 오전 8:41");
    expect(push.textContent).toContain("3시간 전");
    // SQLite 형식(UTC)도 한국 시각으로
    expect(pull.textContent).toContain("발주오라 → DB센터");
    expect(pull.textContent).toContain("11월 30일 (월) 오후 6:05");
    expect(pull.textContent).toContain("1일 전");
    expect(push.querySelector("time")?.getAttribute("dateTime")).toBe("2026-12-01T23:41:00Z");
    // 기본 방향(DB센터 → 발주오라) 칸이 강조
    expect(push.className).toContain("is-current");
    expect(push.getAttribute("aria-current")).toBe("true");
    expect(pull.className).not.toContain("is-current");
    fireEvent.click(screen.getByRole("button", { name: /방향 바꾸기/ }));
    expect(pull.className).toContain("is-current");
    expect(push.className).not.toContain("is-current");
  });

  it("기록이 없으면 '아직 기록이 없어요' · 예전 서버(시각 없음)도 화면은 그대로", () => {
    render(<LastSyncList times={null} direction="pull" />);
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items.every((item) => item.textContent?.includes("아직 기록이 없어요"))).toBe(true);
    expect(items[1]?.className).toContain("is-current");
  });

  it("발주오라 → DB센터: 바꿀 상품이 없어도 반영이 끝나면 마지막 동기화 시각을 적고 화면을 새로 불러와요", async () => {
    vi.stubGlobal("confirm", vi.fn(() => true));
    window.localStorage.setItem("doogo:baljuora-sync-direction", "pull");
    const paths: string[] = [];
    apiFetch.mockImplementation(async (path: string) => {
      paths.push(path);
      if (path === "/baljuora/admin/categories/align/run") return json({ done: true, busy: false, preview: { last: { totals: { createdCategories: 0, linksChanged: 0, failed: 0 } } } });
      return json({ push: null, pull: new Date().toISOString() });
    });
    const props = baseProps();
    const view = render(<BaljuoraSimpleSync {...props} lastCompareAt="2026-12-01T00:00:00Z" finishedCompare={null} />);
    fireEvent.click(screen.getByRole("button", { name: /동기화.*발주오라 → DB센터/ }));
    await waitFor(() => expect(props.onStartCompare).toHaveBeenCalled());
    view.rerender(<BaljuoraSimpleSync {...props} lastCompareAt={new Date(Date.now() + 1000).toISOString()} finishedCompare={{ id: "job-read", status: "done", summary: null }} />);
    await waitFor(() => expect(props.onPulled).toHaveBeenCalled());
    expect(paths).toEqual(["/baljuora/admin/categories/align/run", "/baljuora/admin/sync-times/pull"]);
  });

  it("발주오라 → DB센터: 고른 일(카테고리)이 실패하면 마지막 동기화 시각을 적지 않아요", async () => {
    vi.stubGlobal("confirm", vi.fn(() => true));
    window.localStorage.setItem("doogo:baljuora-sync-direction", "pull");
    const paths: string[] = [];
    apiFetch.mockImplementation(async (path: string) => {
      paths.push(path);
      return json(null, 500);
    });
    const props = baseProps();
    const view = render(<BaljuoraSimpleSync {...props} lastCompareAt="2026-12-01T00:00:00Z" finishedCompare={null} />);
    fireEvent.click(screen.getByRole("button", { name: /동기화.*발주오라 → DB센터/ }));
    await waitFor(() => expect(props.onStartCompare).toHaveBeenCalled());
    view.rerender(<BaljuoraSimpleSync {...props} lastCompareAt={new Date(Date.now() + 1000).toISOString()} finishedCompare={{ id: "job-read", status: "done", summary: null }} />);
    await waitFor(() => expect(props.onPulled).toHaveBeenCalled());
    expect(paths).toEqual(["/baljuora/admin/categories/align/run"]);
    expect(await screen.findByText(/카테고리는 맞추지 못했어요/)).toBeTruthy();
  });
});
