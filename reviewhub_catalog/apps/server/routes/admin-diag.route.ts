import { Hono } from "hono";
import { z } from "zod";
import { apiFailure, apiSuccess } from "@repo/shared/http";
import { adminRoute } from "../_core/route-helpers";

// 관리자 화면 멈춤 기록 받기(/api/admin-diag) — apps/client/src/lib/freeze-watch.ts
// 2026-12-06 관리자 신고 "마스터로 로그인했다고 나온 뒤 1분쯤 아무 버튼도 안 눌린다(휴대폰 삼성 인터넷)": 개발 환경에서는 재현되지 않아,
// 관리자 화면이 휴대폰에서 실제로 멈췄을 때 그 시간 숫자만 서버 기록(Vercel 함수 기록 `[admin-diag] freeze {...}`)에 남깁니다.
// - POST /freeze : 관리자만 · 저장하지 않음(기록만) · 아이디·이름·이메일·자료는 받지 않음(받은 칸만 길이를 잘라 적음)
// 공개 단가표 바뀜 표시(catalogRevisionMiddleware)를 쓰는 /api/catalog/admin·/api/baljuora/admin 밖에 둬서 표시를 올리지 않습니다.
export const adminDiagRouter = new Hono();

const ms = z.number().finite().min(0).max(24 * 60 * 60 * 1000).transform(Math.round);
const short = (max: number) => z.string().max(400).transform((value) => value.slice(0, max));

const FreezeSchema = z.object({
  v: z.literal(1),
  // early = 멈춤을 알아챈 2초 뒤(화면이 살아 있음) · end = 3분이 끝나거나 화면을 떠날 때
  reason: z.enum(["early", "end"]),
  path: short(80),
  pathNow: short(80),
  nav: short(16),
  fromLogin: z.boolean(),
  watchedMs: ms,
  startedAtMs: ms,
  browser: short(120),
  mobile: z.boolean(),
  viewport: short(20),
  memoryGb: z.number().finite().min(0).max(1024).nullable(),
  cores: z.number().int().min(0).max(1024).nullable(),
  heapMb: z.number().finite().min(0).max(1_000_000).nullable(),
  hiddenCount: z.number().int().min(0).max(100_000),
  maxGapMs: ms,
  gaps: z.array(z.object({ at: ms, ms })).max(10),
  longTasks: z.object({ count: z.number().int().min(0).max(1_000_000), totalMs: ms, maxMs: ms, top: z.array(z.object({ at: ms, ms })).max(5) }),
  slowInputs: z.array(z.object({ name: short(24), at: ms, ms, delay: ms, target: short(80) })).max(10)
});

adminDiagRouter.post("/freeze", adminRoute, async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = FreezeSchema.safeParse(body);
  if (!parsed.success) return c.json(apiFailure("BAD_REQUEST", "기록 모양이 맞지 않아요."), 400);
  console.warn(`[admin-diag] freeze ${JSON.stringify(parsed.data)}`);
  return c.json(apiSuccess({ logged: true }), 200, { "Cache-Control": "no-store" });
});
