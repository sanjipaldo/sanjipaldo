// 위탁셀러 키워드 분석 API(/api/keyword, 2026-12-19) — 공개 상단 메뉴 '키워드 분석'(/keyword)이 씁니다.
//   GET /analyze?q=고구마[&fresh=1(관리자만)]  검색어 분석(로그인한 회원·관리자·공급사 계정 — 잠금을 끄면 누구나, 하루 한도 있음)
//   GET /popular                               최근 7일 많이 분석한 검색어(분석을 쓸 수 있을 때만)
// 응답은 사람마다 다르므로(가격·한도) 저장(캐시)하지 않습니다.
import { Hono } from "hono";
import { apiFailure, apiSuccess } from "@repo/shared/http";
import { cleanKeyword, keywordKeyOf, type KeywordAnalysisView, type KeywordPopularView } from "@repo/shared/keyword-analysis";
import { KeywordLimitError, analyzeKeyword, keywordProducts } from "../services/keyword-analysis";
import { popularKeywords, sellerAccess } from "../services/seller-members";

export const keywordRouter = new Hono();

keywordRouter.get("/analyze", async (c) => {
  c.header("Cache-Control", "private, no-store");
  const access = await sellerAccess(c);
  if (!access.canUseKeyword) {
    return c.json(apiFailure("SELLER_LOGIN_REQUIRED", access.member && !access.loggedIn
      ? "가입 마무리(약관 동의)를 하면 바로 쓸 수 있어요."
      : "카카오로 1초 회원가입·로그인하면 키워드 분석을 쓸 수 있어요."), 401);
  }
  const keyword = cleanKeyword(c.req.query("q"));
  if (!keywordKeyOf(keyword)) return c.json(apiFailure("INVALID_INPUT", "분석할 검색어를 넣어 주세요."), 400);
  try {
    const result = await analyzeKeyword(keyword, {
      memberId: access.loggedIn && access.member ? access.member.id : null,
      staff: Boolean(access.staff),
      ip: c.req.header("x-forwarded-for")?.split(",")[0].trim() || c.req.header("x-real-ip") || null
    }, { fresh: access.staff === "admin" && c.req.query("fresh") === "1" });
    const products = await keywordProducts(result.data.key, access.canSeePrices).catch(() => []);
    const view: KeywordAnalysisView = { ...result.data, cached: result.cached, usage: result.usage, products, pricesLocked: !access.canSeePrices };
    return c.json(apiSuccess(view));
  } catch (error) {
    if (error instanceof KeywordLimitError) return c.json(apiFailure("DAILY_LIMIT", error.message), 429);
    throw error;
  }
});

keywordRouter.get("/popular", async (c) => {
  c.header("Cache-Control", "private, no-store");
  const access = await sellerAccess(c);
  const view: KeywordPopularView = { keywords: access.canUseKeyword ? await popularKeywords(7, 12).catch(() => []) : [], days: 7 };
  return c.json(apiSuccess(view));
});
