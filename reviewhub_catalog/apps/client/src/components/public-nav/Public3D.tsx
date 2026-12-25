// 공개 화면 3D 그림(2026-12-19 관리자 요청 "아이콘을 대시보드에서 만든 3D 아이콘으로 — 더보기·펼친 메뉴도 잘 어울리는 3D로 고퀄리티 있게").
// 관리자 메뉴와 같은 Fluent Emoji 3D(MIT)이고, 그림은 public/assets/icons3d-public(LICENSE.txt):
//   메뉴 그림 128px(화면 22~34px) · 메인 홈 날씨·오늘 운영 그림 192px(화면 56~84px) · 백과사전 잠금 화면 품목 그림 128px.
// 관리자·공급사 센터 3D 그림(public/assets/icons3d, 96px)과는 따로 둡니다(공개 화면은 더 크게 보여서).
// 그림 효과(그림자·필터)는 넣지 않습니다(휴대폰 그리기 속도 — 관리자 메뉴와 같은 규칙).

export const PUBLIC_3D_NAMES = [
  "clipboard",
  "sparkles",
  "chart-increasing",
  "magnifying-glass",
  "card-index-dividers",
  "toolbox",
  "megaphone",
  "books",
  "abacus",
  "package",
  "light-bulb",
  "speech-balloon",
  "globe",
  "key",
  "handshake",
  "compass",
  "convenience-store",
  "locked",
  "telephone",
  "calendar",
  "weather-sun",
  "weather-moon",
  "weather-sun-cloud",
  "weather-cloud",
  "weather-fog",
  "weather-rain",
  "weather-sun-rain",
  "weather-snow",
  "weather-thunder",
  "sleeping-face",
  "delivery-truck",
  "hourglass",
  // 백과사전 회원 잠금 화면(seller-lock.tsx) — 2026-12-19 네 번째 요청
  "seedling",
  "red-apple",
  "leafy-green",
  "fish",
  "cut-of-meat",
  "pill",
  "herb",
  "honey-pot",
  "blueberries",
  // 판매 도구 ▾ '이번 달 추천 상품'(2026-12-25)
  "trophy"
] as const;

export type Public3DName = (typeof PUBLIC_3D_NAMES)[number];

export function public3dSrc(name: Public3DName) {
  return `/assets/icons3d-public/${name}.webp`;
}

/** 3D 그림 하나 — 옆 글자가 이름이라 화면 읽기에서는 숨깁니다.
 *  접힌 칸(펼친 메뉴·더보기) 안 그림은 low: 화면을 그리는 데 필요한 것(상품 사진 등) 다음에 받아 두어, 펼칠 때 늦게 뜨지 않게 합니다. */
export function Public3D({ name, size, className, low = false }: { name: Public3DName; size: number; className?: string; low?: boolean }) {
  return (
    <img
      className={`p3d${className ? ` ${className}` : ""}`}
      src={public3dSrc(name)}
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      decoding="async"
      fetchPriority={low ? "low" : undefined}
      draggable={false}
    />
  );
}
