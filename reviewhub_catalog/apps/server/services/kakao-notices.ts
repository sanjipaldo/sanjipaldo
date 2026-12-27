import { priceCountsOf, type KakaoNoticeDay, type KakaoNoticesAdminView } from "@repo/shared/kakao-notices";
import { getPublicPriceChangeNoticeData, publicPriceHistoryDayKeys, seoulDayKey } from "./catalog";
import { noticeRowsForDay, noticeSoldOutNamesForDay } from "./price-notice-excel";

// 품절·가격 변동 카톡 안내(2026-12-27, 관리자 > 공지·팝업 > '품절·가격 카톡'): 오늘부터 지난 3일(공개 가격변동 화면과 같은 4일)마다
// ① 그날 품절된 상품 이름 — 공개 품절이슈와 같은 규칙(아직 품절인 상품만 · 옵션 품절은 옵션 이름까지 · 지운 상품 빼고)
// ② 그날 가격이 바뀐 상품 수 — 가격변동 공지 엑셀(카톡 공지용)과 같은 기준(수강생 단가·일반공급가 · 하루 처음 → 마지막 · 제자리면 뺌)
// 읽기만 하고 아무것도 저장하지 않습니다(카톡 글은 화면이 공용 규칙 packages/shared/src/kakao-notices.ts로 만듦).
export async function getKakaoNoticesView(now = Date.now()): Promise<Omit<KakaoNoticesAdminView, "membersOnly">> {
  const dayKeys = publicPriceHistoryDayKeys(now);
  const data = await getPublicPriceChangeNoticeData(dayKeys, now);
  const days: KakaoNoticeDay[] = dayKeys.map((day) => ({
    day,
    soldOut: noticeSoldOutNamesForDay(data.soldOut, day),
    price: priceCountsOf(noticeRowsForDay(data, day).map((row) => row.direction))
  }));
  return { today: seoulDayKey(now), days };
}
