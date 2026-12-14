// 팝업(2026-12-14 관리자 요청 "두고클래스처럼 두고푸드도 — 위탁셀러가 보는 공개 단가표 · 공급사가 들어왔을 때 팝업, 링크는 새 창으로"):
// 공용 규칙(입력 검사·링크 주소·상태·게시 중인 것만) · 관리자 API(만들기·고치기·켜기/끄기·순서·지우기, 관리자만) ·
// 공개 단가표/공급사 센터가 받는 팝업(그곳·기간·켜짐만, 관리 정보 없음) · 동시에 고쳐도 둘 다 남음 · 공개 단가표 바뀜 표시를 올리지 않음.
// 로컬 테스트 DB에서만 돌립니다(운영 DB를 건드리지 않음).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  cleanPopupUrl,
  livePopupsFor,
  normalizeSitePopupInput,
  popupTodayKey,
  sitePopupPeriodText,
  sitePopupStatus,
  type SitePopup,
  type SitePopupAdminView,
  type SitePopupView
} from "@repo/shared/site-popups";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "site-popups-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");
const popups = await import("../services/site-popups");

function shiftDay(key: string, days: number) {
  const date = new Date(`${key}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
const TODAY = popupTodayKey();
const YESTERDAY = shiftDay(TODAY, -1);
const TOMORROW = shiftDay(TODAY, 1);

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  await resetDatabase();
  await executeSql("DELETE FROM baljuora_sync_store WHERE key = ?", [popups.SITE_POPUPS_KEY]);
  await executeSql("DELETE FROM supplier_accounts");
  await executeSql("DELETE FROM suppliers WHERE id = 'sup-pop'");
  popups.resetSitePopupCacheForTest();
});

async function adminToken() {
  const user = await signUpAndGetToken(app);
  await executeSql("UPDATE user SET role = ?, emailVerified = 1 WHERE id = ?", ["admin", user.userId!]);
  return user.token;
}

async function json<T>(res: Response) {
  return (await res.json()) as { ok: boolean; data: T; error?: { message?: string } };
}

const call = (token: string, path: string, method = "GET", body?: unknown) =>
  fetchWithAuth(app, token, path, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

async function supplierToken(admin: string) {
  await executeSql("INSERT INTO suppliers (id, name, isActive) VALUES ('sup-pop', '다미농장(팝업 테스트)', 1)");
  const account = await call(admin, "/api/catalog/admin/suppliers/sup-pop/account", "POST", { username: "popsup", password: "popsup-pass-1" });
  expect(account.status).toBe(201);
  const res = await app.fetch(new Request("http://localhost/api/auth/sign-in/username", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost:3000" },
    body: JSON.stringify({ username: "popsup", password: "popsup-pass-1" })
  }));
  const token = res.headers.get("set-auth-token");
  expect(token).toBeTruthy();
  return token!;
}

const launch = {
  audiences: ["public"],
  badge: "두고푸드 공지",
  title: "두고푸드 백과사전\n새로 열었어요!",
  body: "제철 상품 정보를 한 곳에서 보세요.",
  buttonLabel: "백과사전 보기",
  linkUrl: "https://doogofood.site/encyclopedia",
  theme: "green"
};

describe("팝업 공용 규칙", () => {
  it("입력 검사: 보여 줄 곳·제목은 꼭 · 링크는 https 또는 사이트 안 주소만 · 끝나는 날이 시작일보다 앞이면 안 됨", () => {
    expect(normalizeSitePopupInput({ ...launch, audiences: [] })).toEqual({ error: expect.stringContaining("보여 줄 곳") });
    expect(normalizeSitePopupInput({ ...launch, audiences: ["admin"] })).toEqual({ error: expect.stringContaining("보여 줄 곳") });
    expect(normalizeSitePopupInput({ ...launch, title: "  " })).toEqual({ error: "팝업 제목을 입력해 주세요." });
    expect(normalizeSitePopupInput({ ...launch, linkUrl: "javascript:alert(1)" })).toEqual({ error: expect.stringContaining("링크 주소") });
    expect(normalizeSitePopupInput({ ...launch, linkUrl: "//evil.example/path" })).toEqual({ error: expect.stringContaining("링크 주소") });
    expect(normalizeSitePopupInput({ ...launch, imageUrl: "data:image/png;base64,AAAA" })).toEqual({ error: expect.stringContaining("이미지 주소") });
    expect(normalizeSitePopupInput({ ...launch, startDate: TOMORROW, endDate: YESTERDAY })).toEqual({ error: "끝나는 날이 시작일보다 앞이에요." });
    expect(normalizeSitePopupInput({ ...launch, startDate: "2026-02-30" })).toEqual({ error: "게시 시작일을 확인해 주세요." });
    expect(normalizeSitePopupInput({ ...launch, title: "가".repeat(81) })).toEqual({ error: "제목은 80자까지 쓸 수 있어요." });

    const ok = normalizeSitePopupInput({ ...launch, audiences: ["supplier", "public", "public"], buttonLabel: "", body: "첫 줄  \r\n\r\n\r\n\r\n둘째 줄" });
    expect("value" in ok && ok.value).toMatchObject({
      audiences: ["public", "supplier"],
      buttonLabel: "자세히 보기",
      body: "첫 줄\n\n둘째 줄",
      linkUrl: "https://doogofood.site/encyclopedia",
      imageLayout: "tile",
      isActive: true
    });
    // 링크가 없으면 버튼 글자도 비워 둠(버튼 없이 닫기만)
    const noLink = normalizeSitePopupInput({ ...launch, linkUrl: "", buttonLabel: "" });
    expect("value" in noLink && noLink.value).toMatchObject({ linkUrl: null, buttonLabel: "" });
  });

  it("링크 주소 정리: https·http·사이트 안 주소(/…)만, 공백·javascript·//·/\\는 안 됨", () => {
    expect(cleanPopupUrl(" https://doingo.kr/launch?utm=pop ")).toBe("https://doingo.kr/launch?utm=pop");
    expect(cleanPopupUrl("http://example.com")).toBe("http://example.com/");
    expect(cleanPopupUrl("/how-to/supplier")).toBe("/how-to/supplier");
    expect(cleanPopupUrl("")).toBeNull();
    expect(cleanPopupUrl(null)).toBeNull();
    for (const bad of ["javascript:alert(1)", "JAVASCRIPT:alert(1)", "data:text/html,hi", "//evil.example", "/\\evil.example", "https://exa mple.com", "ftp://files.example", "mailto:a@b.c"]) {
      expect(cleanPopupUrl(bad)).toBeUndefined();
    }
  });

  it("상태: 꺼짐 · 예약(시작 전) · 게시 중 · 끝남 — 게시 중이고 그곳을 고른 팝업만 순서대로", () => {
    const base = { isActive: true, startDate: null, endDate: null };
    expect(sitePopupStatus({ ...base, isActive: false }, TODAY)).toBe("off");
    expect(sitePopupStatus({ ...base, startDate: TOMORROW }, TODAY)).toBe("scheduled");
    expect(sitePopupStatus({ ...base, endDate: YESTERDAY }, TODAY)).toBe("ended");
    expect(sitePopupStatus({ ...base, startDate: TODAY, endDate: TODAY }, TODAY)).toBe("live");

    const item = (id: string, overrides: Partial<SitePopup>): SitePopup => ({
      id, audiences: ["public"], badge: "", title: id, body: "", imageUrl: null, imageLayout: "tile", buttonLabel: "", linkUrl: null, theme: "green",
      startDate: null, endDate: null, isActive: true, sortOrder: 0, createdAt: "", updatedAt: "2026-12-14T00:00:00.000Z", updatedBy: "관리자", ...overrides
    });
    const list = [
      item("b", { sortOrder: 20 }),
      item("a", { sortOrder: 10 }),
      item("supplier-only", { audiences: ["supplier"] }),
      item("both", { audiences: ["public", "supplier"], sortOrder: 30 }),
      item("off", { isActive: false }),
      item("later", { startDate: TOMORROW }),
      item("past", { endDate: YESTERDAY })
    ];
    expect(livePopupsFor(list, "public", TODAY).map((popup) => popup.id)).toEqual(["a", "b", "both"]);
    expect(livePopupsFor(list, "supplier", TODAY).map((popup) => popup.id)).toEqual(["supplier-only", "both"]);
    // 공개 응답에는 관리 정보(보여 줄 곳·순서·만든 사람·만든 때)가 없음
    expect(Object.keys(livePopupsFor(list, "public", TODAY)[0]).sort()).toEqual(["badge", "body", "buttonLabel", "id", "imageLayout", "imageUrl", "linkUrl", "theme", "title", "updatedAt"]);
    expect(sitePopupPeriodText({ startDate: "2026-12-14", endDate: "2026-12-31" })).toBe("12.14 ~ 12.31");
    expect(sitePopupPeriodText({ startDate: null, endDate: null })).toBe("기간 없음");
  });
});

describe("팝업 관리 API(관리자) · 공개 단가표 · 공급사 센터", () => {
  it("만들기 → 목록 → 공개 단가표에 게시 중인 것만 · 공급사 센터는 공급사 로그인 뒤 그 팝업만 · 고치기·끄기·순서·지우기", async () => {
    const admin = await adminToken();
    const versionBefore = await json<{ version: string | null }>(await app.fetch(new Request("http://localhost/api/catalog/version")));

    const created = await call(admin, "/api/catalog/admin/popups", "POST", launch);
    expect(created.status).toBe(201);
    const first = (await json<{ popup: SitePopupAdminView }>(created)).data.popup;
    expect(first).toMatchObject({ title: "두고푸드 백과사전\n새로 열었어요!", status: "live", audiences: ["public"], linkUrl: "https://doogofood.site/encyclopedia" });
    expect(first.updatedBy).toBeTruthy();

    const supplierPopup = await json<{ popup: SitePopupAdminView }>(await call(admin, "/api/catalog/admin/popups", "POST", {
      audiences: ["supplier"], badge: "정산 안내", title: "12월 정산일 안내", body: "12월 25일은 휴무라 26일에 입금돼요.", linkUrl: "/how-to/supplier", buttonLabel: "사용방법 보기", theme: "light"
    }));
    const later = await json<{ popup: SitePopupAdminView }>(await call(admin, "/api/catalog/admin/popups", "POST", { ...launch, title: "내일부터", startDate: TOMORROW }));
    expect(later.data.popup.status).toBe("scheduled");
    // 잘못된 입력은 한국어 안내 400
    const bad = await call(admin, "/api/catalog/admin/popups", "POST", { ...launch, linkUrl: "javascript:alert(1)" });
    expect(bad.status).toBe(400);
    expect((await json(bad)).error?.message).toContain("링크 주소");

    // 목록: 새로 만든 것이 앞(먼저 보임)
    const list = await json<{ today: string; popups: SitePopupAdminView[] }>(await call(admin, "/api/catalog/admin/popups"));
    expect(list.data.today).toBe(TODAY);
    expect(list.data.popups.map((popup) => popup.title)).toEqual(["내일부터", "12월 정산일 안내", "두고푸드 백과사전\n새로 열었어요!"]);

    // 공개 단가표: 로그인 없이, 공개 단가표를 고른 게시 중인 팝업만(예약·공급사용 없음), 관리 정보 없음, 앞단 재사용 머리글
    const publicRes = await app.fetch(new Request("http://localhost/api/catalog/popups"));
    expect(publicRes.status).toBe(200);
    expect(publicRes.headers.get("cache-control")).toContain("s-maxage=30");
    const publicList = (await json<{ popups: SitePopupView[] }>(publicRes)).data.popups;
    expect(publicList.map((popup) => popup.id)).toEqual([first.id]);
    expect(publicList[0]).not.toHaveProperty("audiences");
    expect(publicList[0]).not.toHaveProperty("updatedBy");

    // 공급사 센터: 로그인 없으면 401, 관리자 계정은 공급사가 아니라 403, 공급사는 공급사용 팝업만
    expect((await app.fetch(new Request("http://localhost/api/supplier/popups"))).status).toBe(401);
    expect((await call(admin, "/api/supplier/popups")).status).toBe(403);
    const supplier = await supplierToken(admin);
    const supplierList = (await json<{ popups: SitePopupView[] }>(await call(supplier, "/api/supplier/popups"))).data.popups;
    expect(supplierList.map((popup) => popup.title)).toEqual(["12월 정산일 안내"]);
    expect(supplierList[0]).toMatchObject({ linkUrl: "/how-to/supplier", buttonLabel: "사용방법 보기", theme: "light" });
    // 공급사는 관리자 API를 못 씀
    expect((await call(supplier, "/api/catalog/admin/popups")).status).toBe(403);

    // 고치기: 공급사 센터에도 보이게 → 공급사도 받음
    const updated = await call(admin, `/api/catalog/admin/popups/${first.id}`, "PUT", { ...launch, audiences: ["public", "supplier"], title: "백과사전 오픈" });
    expect(updated.status).toBe(200);
    expect((await json<{ popups: SitePopupView[] }>(await call(supplier, "/api/supplier/popups"))).data.popups.map((popup) => popup.title).sort()).toEqual(["12월 정산일 안내", "백과사전 오픈"].sort());

    // 끄기 → 공개 단가표에서 사라짐, 다시 켜기
    const off = await call(admin, `/api/catalog/admin/popups/${first.id}/active`, "PUT", { isActive: false });
    expect((await json<{ popup: SitePopupAdminView }>(off)).data.popup.status).toBe("off");
    expect((await json<{ popups: SitePopupView[] }>(await app.fetch(new Request("http://localhost/api/catalog/popups")))).data.popups).toEqual([]);
    await call(admin, `/api/catalog/admin/popups/${first.id}/active`, "PUT", { isActive: true });
    expect((await call(admin, `/api/catalog/admin/popups/${first.id}/active`, "PUT", { isActive: "yes" })).status).toBe(400);

    // 순서: 받은 순서대로(빠진 것은 뒤에)
    await call(admin, "/api/catalog/admin/popups/order", "PUT", { ids: [first.id, supplierPopup.data.popup.id] });
    const reordered = await json<{ popups: SitePopupAdminView[] }>(await call(admin, "/api/catalog/admin/popups"));
    expect(reordered.data.popups.map((popup) => popup.title)).toEqual(["백과사전 오픈", "12월 정산일 안내", "내일부터"]);
    expect((await json<{ popups: SitePopupView[] }>(await call(supplier, "/api/supplier/popups"))).data.popups.map((popup) => popup.title)).toEqual(["백과사전 오픈", "12월 정산일 안내"]);

    // 지우기 → 없는 팝업은 404
    expect((await call(admin, `/api/catalog/admin/popups/${later.data.popup.id}`, "DELETE")).status).toBe(200);
    expect((await call(admin, `/api/catalog/admin/popups/${later.data.popup.id}`, "DELETE")).status).toBe(404);
    expect((await call(admin, "/api/catalog/admin/popups/no-such-id", "PUT", launch)).status).toBe(404);
    expect((await json<{ popups: SitePopupAdminView[] }>(await call(admin, "/api/catalog/admin/popups"))).data.popups).toHaveLength(2);

    // 팝업은 공개 단가표 상품 자료가 아니라 바뀜 표시를 올리지 않음(공개 화면이 전체 목록을 다시 받지 않게)
    const versionAfter = await json<{ version: string | null }>(await app.fetch(new Request("http://localhost/api/catalog/version")));
    expect(versionAfter.data.version).toBe(versionBefore.data.version);
  });

  it("관리자 API는 관리자만(로그인 없음 401 · 일반 계정 403) · 이미지 올리기는 그림 파일만", async () => {
    expect((await app.fetch(new Request("http://localhost/api/catalog/admin/popups"))).status).toBe(401);
    const user = await signUpAndGetToken(app);
    expect((await call(user.token, "/api/catalog/admin/popups")).status).toBe(403);
    expect((await call(user.token, "/api/catalog/admin/popups", "POST", launch)).status).toBe(403);

    const admin = await adminToken();
    const form = new FormData();
    form.set("file", new File([new Uint8Array([1, 2, 3])], "note.txt", { type: "text/plain" }));
    // 여러 부분 양식은 머리글(content-type)을 브라우저처럼 비워 둠(테스트 도우미는 본문이 있으면 JSON으로 적음)
    const upload = await app.fetch(new Request("http://localhost/api/catalog/admin/popups/image-upload", { method: "POST", headers: { Authorization: `Bearer ${admin}` }, body: form }));
    expect(upload.status).toBe(400);
    expect((await json(upload)).error?.message).toContain("JPG·PNG·WEBP·GIF");
    const empty = await app.fetch(new Request("http://localhost/api/catalog/admin/popups/image-upload", { method: "POST", headers: { Authorization: `Bearer ${admin}` }, body: new FormData() }));
    expect(empty.status).toBe(400);
  });

  it("두 관리자가 동시에 만들어도 둘 다 남음(읽은 뒤 바뀌었으면 다시 읽어 적용) · 30개까지", async () => {
    const admin = await adminToken();
    const results = await Promise.all(["첫 번째", "두 번째", "세 번째"].map((title) => call(admin, "/api/catalog/admin/popups", "POST", { ...launch, title })));
    expect(results.map((res) => res.status)).toEqual([201, 201, 201]);
    const list = await json<{ popups: SitePopupAdminView[] }>(await call(admin, "/api/catalog/admin/popups"));
    expect(list.data.popups.map((popup) => popup.title).sort()).toEqual(["두 번째", "세 번째", "첫 번째"]);

    for (let index = 3; index < 30; index += 1) {
      expect((await call(admin, "/api/catalog/admin/popups", "POST", { ...launch, title: `팝업 ${index}` })).status).toBe(201);
    }
    const over = await call(admin, "/api/catalog/admin/popups", "POST", { ...launch, title: "31번째" });
    expect(over.status).toBe(400);
    expect((await json(over)).error?.message).toContain("30개까지");
  });

  it("저장한 값이 깨졌거나 예전 모양이면 그 팝업만 빼고 읽음(공개 화면은 오류 없이)", async () => {
    await executeSql("INSERT INTO baljuora_sync_store (key, value, updatedAt) VALUES (?, ?, ?)", [popups.SITE_POPUPS_KEY, JSON.stringify({ items: [
      { id: "ok", audiences: ["public"], title: "괜찮은 팝업", isActive: true, sortOrder: 1, updatedAt: "2026-12-14T00:00:00.000Z" },
      { id: "no-audience", audiences: [], title: "보여 줄 곳 없음" },
      { title: "아이디 없음", audiences: ["public"] },
      "깨진 값"
    ] }), new Date().toISOString()]);
    const res = await app.fetch(new Request("http://localhost/api/catalog/popups"));
    expect(res.status).toBe(200);
    expect((await json<{ popups: SitePopupView[] }>(res)).data.popups.map((popup) => popup.title)).toEqual(["괜찮은 팝업"]);

    await executeSql("UPDATE baljuora_sync_store SET value = ? WHERE key = ?", ["{not json", popups.SITE_POPUPS_KEY]);
    popups.resetSitePopupCacheForTest();
    expect((await json<{ popups: SitePopupView[] }>(await app.fetch(new Request("http://localhost/api/catalog/popups")))).data.popups).toEqual([]);
  });
});
