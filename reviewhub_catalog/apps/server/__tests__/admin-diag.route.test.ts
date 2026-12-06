// 관리자 화면 멈춤 기록 받기(2026-12-06 관리자 신고 "마스터로 로그인했다고 나온 뒤 1분쯤 아무 버튼도 안 눌린다 — 휴대폰 삼성 인터넷").
// POST /api/admin-diag/freeze: 관리자만 · 저장하지 않고 서버 기록 한 줄(`[admin-diag] freeze {...}`)만 · 모양이 틀리면 400 ·
// 공개 단가표 바뀜 표시(버전)를 올리지 않음 · 받은 칸만 적음(모르는 칸은 버림).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "admin-diag-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");

const REPORT = {
  v: 1,
  reason: "early",
  path: "/admin/home",
  pathNow: "/admin/home",
  nav: "navigate",
  fromLogin: true,
  watchedMs: 180000,
  startedAtMs: 2310,
  browser: "SamsungBrowser 26.0 · Chrome 122 · Android 14",
  mobile: true,
  viewport: "384x854",
  memoryGb: 8,
  cores: 8,
  heapMb: 142,
  hiddenCount: 0,
  maxGapMs: 41250,
  gaps: [{ at: 1200, ms: 41250 }],
  longTasks: { count: 3, totalMs: 41800, maxMs: 40100, top: [{ at: 2500, ms: 40100 }] },
  slowInputs: [{ name: "pointerdown", at: 3100, ms: 39000, delay: 38900, target: "button.is-active[tabbar]" }]
};

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  await resetDatabase();
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function userToken(role: "admin" | "user") {
  const user = await signUpAndGetToken(app);
  if (role === "admin") await executeSql("UPDATE user SET role = ?, emailVerified = 1 WHERE id = ?", ["admin", user.userId!]);
  return user.token;
}

function post(token: string | null, body: unknown) {
  const init = { method: "POST", headers: { "Content-Type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) };
  return token ? fetchWithAuth(app, token, "/api/admin-diag/freeze", init) : app.fetch(new Request("http://localhost/api/admin-diag/freeze", init));
}

describe("관리자 화면 멈춤 기록(/api/admin-diag/freeze)", () => {
  it("관리자가 보낸 기록은 서버 기록 한 줄로만 남기고(저장 없음) 공개 단가표 버전은 그대로", async () => {
    const admin = await userToken("admin");
    const before = await (await app.fetch(new Request("http://localhost/api/catalog/version"))).json() as { data?: { version?: unknown } };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const res = await post(admin, { ...REPORT, extra: "모르는 칸은 버림", browser: "x".repeat(300) });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { data: { logged: boolean } }).data.logged).toBe(true);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const lines = warn.mock.calls.map((call) => String(call[0])).filter((line) => line.startsWith("[admin-diag] freeze "));
    expect(lines).toHaveLength(1);
    const logged = JSON.parse(lines[0].slice("[admin-diag] freeze ".length)) as Record<string, unknown>;
    expect(logged.maxGapMs).toBe(41250);
    expect(logged.fromLogin).toBe(true);
    expect(logged.reason).toBe("early");
    expect(logged.extra).toBeUndefined();
    expect(String(logged.browser)).toHaveLength(120);
    const after = await (await app.fetch(new Request("http://localhost/api/catalog/version"))).json() as { data?: { version?: unknown } };
    expect(after.data?.version).toEqual(before.data?.version);
  });

  it("로그인 없음 401 · 관리자가 아님 403 · 모양이 틀리면 400(기록 안 남김)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect((await post(null, REPORT)).status).toBe(401);
    const user = await userToken("user");
    expect((await post(user, REPORT)).status).toBe(403);
    const admin = await userToken("admin");
    expect((await post(admin, { ...REPORT, v: 2 })).status).toBe(400);
    expect((await post(admin, { ...REPORT, reason: "later" })).status).toBe(400);
    expect((await post(admin, { ...REPORT, gaps: Array.from({ length: 11 }, () => ({ at: 0, ms: 1 })) })).status).toBe(400);
    expect((await post(admin, { ...REPORT, maxGapMs: -1 })).status).toBe(400);
    expect((await post(admin, "{oops")).status).toBe(400);
    expect(warn.mock.calls.some((call) => String(call[0]).startsWith("[admin-diag]"))).toBe(false);
  });
});
