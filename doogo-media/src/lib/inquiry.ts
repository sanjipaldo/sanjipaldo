/** 1:1 문의 유형 (화면과 서버가 같은 목록을 써요) */
export const CONTACT_CATEGORIES = [
  "촬영 견적",
  "온드미디어·콘텐츠 광고",
  "브랜딩·디자인·웹 구축",
  "스튜디오·라이브 송출",
  "통합 프로젝트",
  "촬영 일정",
  "제휴·협업",
  "기타 문의",
] as const;

/** 접수 화면 경로를 사람이 읽기 쉬운 이름으로 (관리자 화면·알림 메일) */
const PAGE_LABELS: Record<string, string> = {
  "/": "메인 화면",
  "/production": "PRODUCTION 랜딩",
  "/owned-media": "OWNED MEDIA 랜딩",
  "/brand-creative": "BRAND CREATIVE 랜딩",
  "/live-studio": "LIVE STUDIO 랜딩",
  "/da-hae-jwo": "다해줘! 자사몰! 랜딩",
  "/price": "견적표",
  "/schedule": "촬영 일정",
};
export function pageLabel(path: string | null | undefined): string {
  if (!path) return "";
  return PAGE_LABELS[path] || path;
}
