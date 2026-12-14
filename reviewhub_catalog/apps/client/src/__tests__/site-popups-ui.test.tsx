// 팝업(2026-12-14 관리자 요청 "두고클래스처럼 — 위탁셀러가 보는 공개 단가표 · 공급사가 들어왔을 때 팝업, 링크는 새 창"):
// 띄우기(순서대로 하나씩 · 꼬리표·제목·내용·새 창 버튼 · 닫기·오늘 하루 안 보기 기억 · 링크 누르면 새 창이 먼저 · 공급사 센터는 입력 팝업 뒤) ·
// 관리자 '팝업 관리'(목록·상태·거르기 · 만들기 미리보기·검사·저장 본문 · 켜기/끄기 · 순서 · 지우기 · 그림 파일 검사).
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { popupTodayKey, type SitePopupAdminView, type SitePopupView } from "@repo/shared/site-popups";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));

type Call = { path: string; method: string; body: unknown };
const api = vi.hoisted(() => ({
  calls: [] as Array<{ path: string; method: string; body: unknown }>,
  handler: null as null | ((path: string, method: string, body: unknown) => Response | undefined)
}));
function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(status < 400 ? { ok: true, data } : { ok: false, error: data }), { status, headers: { "Content-Type": "application/json" } });
}
vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(async (path: string, init?: RequestInit) => {
    const method = (init?.method ?? "GET").toUpperCase();
    const raw = init?.body;
    const body = typeof raw === "string" ? JSON.parse(raw) : raw ?? null;
    api.calls.push({ path, method, body });
    return api.handler?.(path, method, body) ?? json({ message: "없는 주소" }, 404);
  })
}));

import { SitePopupHost, resetSitePopupListCache } from "@/components/site-popup/SitePopupHost";
import { POPUP_CLOSED_KEY, POPUP_HIDE_TODAY_KEY, visiblePopups } from "@/components/site-popup/site-popup-store";
import { SitePopupsAdmin } from "@/pages/admin/SitePopupsAdmin";

const TODAY = popupTodayKey();

function popup(id: string, overrides: Partial<SitePopupView> = {}): SitePopupView {
  return {
    id,
    badge: "두고푸드 공지",
    title: `${id} 팝업`,
    body: "",
    imageUrl: null,
    imageLayout: "tile",
    buttonLabel: "",
    linkUrl: null,
    theme: "green",
    updatedAt: "2026-12-14T00:00:00.000Z",
    ...overrides
  };
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  resetSitePopupListCache();
  api.calls = [];
  api.handler = null;
  toastMock.mockClear();
  toastMock.success.mockClear();
  toastMock.error.mockClear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.style.overflow = "";
});

describe("팝업 띄우기", () => {
  it("공개 단가표: 게시 중인 팝업을 하나씩 — 꼬리표·제목(줄바꿈)·내용·버튼(새 창 링크) · 닫으면 다음 · 몇 번째", async () => {
    const launch = popup("launch", { badge: "두잉고 첫 런칭 안내", title: "두잉고가\n첫 런칭했습니다!", body: "강사님 이름으로 운영하는 강의 플랫폼, 지금 만나 보세요.", buttonLabel: "두잉고 둘러보기", linkUrl: "https://doingo.example/launch", imageUrl: "https://img.example/logo.png" });
    api.handler = (path) => (path === "/catalog/popups" ? json({ popups: [launch, popup("second", { theme: "light" })] }) : undefined);
    render(<SitePopupHost audience="public" delayMs={0} />);

    const dialog = await screen.findByRole("dialog");
    expect(api.calls.map((call) => call.path)).toEqual(["/catalog/popups"]);
    expect(within(dialog).getByText("두잉고 첫 런칭 안내")).toBeTruthy();
    expect(within(dialog).getByRole("heading", { name: "두잉고가\n첫 런칭했습니다!" })).toBeTruthy();
    expect(within(dialog).getByText("강사님 이름으로 운영하는 강의 플랫폼, 지금 만나 보세요.")).toBeTruthy();
    const link = within(dialog).getByRole("link", { name: "두잉고 둘러보기" });
    expect(link.getAttribute("href")).toBe("https://doingo.example/launch");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(dialog.querySelector(".sp-tile img")?.getAttribute("src")).toBe("https://img.example/logo.png");
    expect(screen.getByLabelText("팝업 2개 중 1번째").textContent).toBe("1 / 2");
    expect(document.body.style.overflow).toBe("hidden");

    fireEvent.click(within(dialog).getByRole("button", { name: "팝업 닫기" }));
    const next = await screen.findByRole("heading", { name: "second 팝업" });
    expect(next.closest(".sp-card")?.getAttribute("data-theme-popup")).toBe("light");
    expect(screen.getByLabelText("팝업 2개 중 2번째")).toBeTruthy();
    // 링크가 없으면 버튼 없이 닫기만
    expect(within(screen.getByRole("dialog")).queryByRole("link")).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(JSON.parse(window.sessionStorage.getItem(POPUP_CLOSED_KEY) ?? "{}")).toEqual({ launch: "1", second: "1" });
  });

  it("오늘 하루 안 보기 → 오늘 날짜를 기억해 다시 들어와도 안 뜸(다음 날은 다시) · 닫기(X)는 이 탭에서만", async () => {
    api.handler = (path) => (path === "/catalog/popups" ? json({ popups: [popup("today")] }) : undefined);
    const first = render(<SitePopupHost audience="public" delayMs={0} />);
    fireEvent.click(await screen.findByRole("button", { name: "오늘 하루 안 보기" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(JSON.parse(window.localStorage.getItem(POPUP_HIDE_TODAY_KEY) ?? "{}")).toEqual({ today: TODAY });
    first.unmount();

    // 새 탭(세션 기록 없음)으로 다시 들어와도 오늘은 안 뜸
    window.sessionStorage.clear();
    resetSitePopupListCache();
    render(<SitePopupHost audience="public" delayMs={0} />);
    await waitFor(() => expect(api.calls.filter((call) => call.path === "/catalog/popups")).toHaveLength(2));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
    expect(screen.queryByRole("dialog")).toBeNull();
    // 내일이 되면 다시 보임(기록은 날짜로만)
    expect(visiblePopups([popup("today")], "2999-01-01").map((item) => item.id)).toEqual(["today"]);
    // 닫기(X)만 한 팝업은 새 탭에서 다시 보임
    window.sessionStorage.setItem(POPUP_CLOSED_KEY, JSON.stringify({ other: "1" }));
    expect(visiblePopups([popup("other")]).map((item) => item.id)).toEqual([]);
    window.sessionStorage.clear();
    expect(visiblePopups([popup("other")]).map((item) => item.id)).toEqual(["other"]);
  });

  it("버튼(링크)을 누르면 새 창 링크는 그대로 열리고 이 탭의 팝업은 잠깐 뒤에 닫힘 · 바깥을 눌러도 닫힘", async () => {
    api.handler = (path) => (path === "/catalog/popups" ? json({ popups: [popup("go", { linkUrl: "/how-to/supplier", buttonLabel: "사용방법 보기" }), popup("outside")] }) : undefined);
    render(<SitePopupHost audience="public" delayMs={0} />);
    const link = await screen.findByRole("link", { name: "사용방법 보기" });
    expect(link.getAttribute("target")).toBe("_blank");
    // 시험 화면에서는 실제로 새 창을 열지 않게(팝업 코드는 기본 동작을 막지 않음 — 브라우저가 새 창으로 엶)
    document.addEventListener("click", (event) => event.preventDefault(), { once: true });
    fireEvent.click(link);
    // 누른 순간에는 아직 화면에 있음(브라우저가 링크를 새 창으로 연 뒤 닫힘)
    expect(screen.getByRole("link", { name: "사용방법 보기" })).toBeTruthy();
    expect(JSON.parse(window.sessionStorage.getItem(POPUP_CLOSED_KEY) ?? "{}")).toEqual({ go: "1" });
    expect(await screen.findByRole("heading", { name: "outside 팝업" })).toBeTruthy();

    fireEvent.click(document.querySelector(".sp-backdrop") as HTMLElement);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("공급사 센터: 공급사 API로 받고, 입력 팝업이 떠 있는 동안(paused)은 기다렸다가 띄움 · 받지 못하면 조용히 아무것도 안 뜸", async () => {
    api.handler = (path) => (path === "/supplier/popups" ? json({ popups: [popup("sup", { title: "12월 정산일 안내" })] }) : undefined);
    const view = render(<SitePopupHost audience="supplier" paused delayMs={0} />);
    await waitFor(() => expect(api.calls.map((call) => call.path)).toEqual(["/supplier/popups"]));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
    expect(screen.queryByRole("dialog")).toBeNull();
    view.rerender(<SitePopupHost audience="supplier" paused={false} delayMs={0} />);
    expect(await screen.findByRole("heading", { name: "12월 정산일 안내" })).toBeTruthy();
    cleanup();

    resetSitePopupListCache();
    api.handler = () => json({ message: "서버 오류" }, 500);
    render(<SitePopupHost audience="public" delayMs={0} />);
    await waitFor(() => expect(api.calls.filter((call) => call.path === "/catalog/popups")).toHaveLength(1));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

function adminPopup(id: string, overrides: Partial<SitePopupAdminView> = {}): SitePopupAdminView {
  return {
    ...popup(id),
    audiences: ["public"],
    startDate: null,
    endDate: null,
    isActive: true,
    sortOrder: 10,
    createdAt: "2026-12-14T00:00:00.000Z",
    updatedBy: "마스터 관리자",
    status: "live",
    ...overrides
  };
}

describe("관리자 > 팝업 관리", () => {
  function stubAdmin(list: SitePopupAdminView[]) {
    let items = [...list];
    api.handler = (path, method, body) => {
      if (path === "/catalog/admin/popups" && method === "GET") return json({ today: TODAY, popups: items });
      if (path === "/catalog/admin/popups" && method === "POST") {
        const created = adminPopup("new-1", { ...(body as Partial<SitePopupAdminView>), linkUrl: (body as { linkUrl?: string }).linkUrl || null, imageUrl: null, status: "live" });
        items = [created, ...items];
        return json({ popup: created }, 201);
      }
      if (path === "/catalog/admin/popups/order" && method === "PUT") return json({ ids: (body as { ids: string[] }).ids });
      const active = path.match(/^\/catalog\/admin\/popups\/([^/]+)\/active$/);
      if (active && method === "PUT") {
        const isActive = (body as { isActive: boolean }).isActive;
        const updated = { ...items.find((item) => item.id === active[1])!, isActive, status: isActive ? "live" as const : "off" as const };
        items = items.map((item) => (item.id === updated.id ? updated : item));
        return json({ popup: updated });
      }
      const one = path.match(/^\/catalog\/admin\/popups\/([^/]+)$/);
      if (one && method === "DELETE") {
        items = items.filter((item) => item.id !== one[1]);
        return json({ id: one[1] });
      }
      return undefined;
    };
  }

  it("목록: 상태·보여 줄 곳·기간·링크 · 거르기(공급사 센터)", async () => {
    stubAdmin([
      adminPopup("a", { title: "백과사전 오픈", linkUrl: "https://doogofood.site/encyclopedia", buttonLabel: "백과사전 보기", startDate: "2026-12-14", endDate: "2026-12-31" }),
      adminPopup("b", { title: "12월 정산일 안내", audiences: ["supplier"], status: "scheduled", startDate: "2026-12-20" }),
      adminPopup("c", { title: "지난 이벤트", audiences: ["public", "supplier"], isActive: false, status: "off" })
    ]);
    render(<SitePopupsAdmin />);
    expect(await screen.findByText("백과사전 오픈")).toBeTruthy();
    const rows = screen.getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(within(rows[0]!).getByText("게시 중")).toBeTruthy();
    expect(within(rows[0]!).getByText("12.14 ~ 12.31")).toBeTruthy();
    expect(within(rows[0]!).getByRole("link", { name: /백과사전 보기 → doogofood\.site/ }).getAttribute("target")).toBe("_blank");
    expect(within(rows[1]!).getByText("예약")).toBeTruthy();
    expect(within(rows[2]!).getByText("꺼짐", { selector: ".spa-status" })).toBeTruthy();
    expect(within(rows[2]!).getByText("버튼 없음(닫기만)")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /^공급사 센터 2$/ }));
    expect(screen.getAllByRole("listitem").map((row) => row.querySelector(".spa-title-text")?.textContent)).toEqual(["12월 정산일 안내", "지난 이벤트"]);
  });

  it("새 팝업: 미리보기가 바로 바뀜 · 보여 줄 곳을 모두 빼거나 틀린 링크면 저장 안 함 · 저장 본문", async () => {
    stubAdmin([]);
    render(<SitePopupsAdmin />);
    expect(await screen.findByText("아직 팝업이 없어요")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /새 팝업$/ }));
    const dialog = await screen.findByRole("dialog");
    const preview = within(dialog).getByLabelText("팝업 미리보기");
    expect(within(preview).getByText("제목을 입력해 주세요")).toBeTruthy();

    fireEvent.change(within(dialog).getByPlaceholderText("예: 두고푸드 첫 런칭 안내"), { target: { value: "새 서비스 안내" } });
    fireEvent.change(within(dialog).getByPlaceholderText(/예: 두고푸드 백과사전/), { target: { value: "두고푸드 백과사전\n새로 열었어요!" } });
    fireEvent.change(within(dialog).getByPlaceholderText("예: 둘러보기"), { target: { value: "백과사전 보기" } });
    fireEvent.change(within(dialog).getByPlaceholderText("https://…"), { target: { value: "javascript:alert(1)" } });
    expect(within(preview).getByText("새 서비스 안내")).toBeTruthy();
    expect(within(preview).getByRole("heading").textContent).toBe("두고푸드 백과사전\n새로 열었어요!");

    fireEvent.click(within(dialog).getByRole("button", { name: "팝업 만들기" }));
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith(expect.stringContaining("링크 주소")));
    fireEvent.change(within(dialog).getByPlaceholderText("https://…"), { target: { value: "https://doogofood.site/encyclopedia" } });

    fireEvent.click(within(dialog).getByRole("checkbox", { name: "공개 단가표(위탁셀러)" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "팝업 만들기" }));
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith(expect.stringContaining("보여 줄 곳")));
    expect(api.calls.filter((call) => call.method === "POST")).toHaveLength(0);

    fireEvent.click(within(dialog).getByRole("checkbox", { name: "공개 단가표(위탁셀러)" }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "공급사 센터" }));
    fireEvent.click(within(dialog).getByRole("radio", { name: "검정" }));
    expect(preview.querySelector(".sp-card")?.getAttribute("data-theme-popup")).toBe("dark");
    expect(within(preview).getByRole("link", { name: "백과사전 보기" }).getAttribute("href")).toBe("https://doogofood.site/encyclopedia");
    fireEvent.click(within(dialog).getByRole("button", { name: "팝업 만들기" }));
    await waitFor(() => expect(api.calls.some((call) => call.method === "POST")).toBe(true));
    const post = api.calls.find((call) => call.method === "POST") as Call;
    expect(post.path).toBe("/catalog/admin/popups");
    expect(post.body).toMatchObject({
      audiences: ["public", "supplier"],
      badge: "새 서비스 안내",
      title: "두고푸드 백과사전\n새로 열었어요!",
      buttonLabel: "백과사전 보기",
      linkUrl: "https://doogofood.site/encyclopedia",
      theme: "dark",
      imageLayout: "tile",
      startDate: null,
      endDate: null,
      isActive: true
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(toastMock.success).toHaveBeenCalledWith("팝업을 만들었어요. 지금부터 보여요.");
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });

  it("켜기/끄기 · 순서 ↑ · 지우기(확인) · 미리보기 창", async () => {
    stubAdmin([adminPopup("a", { title: "첫째" }), adminPopup("b", { title: "둘째", sortOrder: 20 })]);
    render(<SitePopupsAdmin />);
    expect(await screen.findAllByRole("listitem")).toHaveLength(2);

    fireEvent.click(screen.getByRole("switch", { name: "'첫째' 게시" }));
    await waitFor(() => expect(api.calls.some((call) => call.path === "/catalog/admin/popups/a/active" && (call.body as { isActive: boolean }).isActive === false)).toBe(true));
    expect(await screen.findByText("꺼짐", { selector: ".spa-status" })).toBeTruthy();

    const second = screen.getAllByRole("listitem")[1]!;
    fireEvent.click(within(second).getByRole("button", { name: "위로(먼저 보이게)" }));
    await waitFor(() => expect(api.calls.find((call) => call.path === "/catalog/admin/popups/order")?.body).toEqual({ ids: ["b", "a"] }));
    expect(screen.getAllByRole("listitem").map((row) => row.querySelector(".spa-title-text")?.textContent)).toEqual(["둘째", "첫째"]);

    fireEvent.click(within(screen.getAllByRole("listitem")[0]!).getByRole("button", { name: "미리보기" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "둘째" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "오늘 하루 안 보기" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // 미리보기는 기억하지 않음
    expect(window.localStorage.getItem(POPUP_HIDE_TODAY_KEY)).toBeNull();

    vi.stubGlobal("confirm", vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true));
    fireEvent.click(screen.getByRole("button", { name: "'둘째' 팝업 지우기" }));
    expect(api.calls.some((call) => call.method === "DELETE")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "'둘째' 팝업 지우기" }));
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(1));
    expect(api.calls.find((call) => call.method === "DELETE")?.path).toBe("/catalog/admin/popups/b");
  });

  it("이미지 올리기: 그림 파일(JPG·PNG·WEBP·GIF)이 아니면 보내지 않고 안내", async () => {
    stubAdmin([]);
    render(<SitePopupsAdmin />);
    fireEvent.click(await screen.findByRole("button", { name: /새 팝업$/ }));
    const dialog = await screen.findByRole("dialog");
    const input = dialog.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["x"], "note.txt", { type: "text/plain" })] } });
    expect(toastMock.error).toHaveBeenCalledWith("팝업 이미지는 JPG·PNG·WEBP·GIF만 올릴 수 있어요.");
    expect(api.calls.some((call) => call.path.endsWith("image-upload"))).toBe(false);
  });
});
