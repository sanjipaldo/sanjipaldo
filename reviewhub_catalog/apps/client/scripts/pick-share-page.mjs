// 주간 추천 상품(/pick) 카카오톡 링크 미리보기 페이지(2026-12-25 관리자 요청 "오픈 채팅 단톡방에 카톡으로 보내는 추천", 같은 날 "2주마다 월요일에",
// 2026-12-26 묶음마다 TOP 10, 같은 날 세 번째 요청으로 묶음 셋 — 농·축·수산물 / 가공식품 / 건강식품, 2026-12-30 "매주 월요일 오전(점심 전)에
// 보내는 주 단위로" → 이름 '주간 추천 상품').
// 카카오톡·검색 로봇은 자바스크립트를 실행하지 않고 첫 HTML의 머리글(제목·설명·og 그림)만 읽습니다.
// 그래서 빌드 때 index.html을 복사해 머리글만 추천 상품용으로 바꾼 pick.html을 만들고(vite.config.ts pickSharePagePlugin),
// vercel.json rewrites가 /pick → /pick.html로 보냅니다. 화면(앱)은 index.html과 똑같습니다.
// 2026-12-27 품절·가격 변동 카톡 안내(관리자 > 공지·팝업 > 품절·가격 카톡): 같은 방법으로 /sold-out → sold-out.html(품절 안내 그림),
// /notices → notices.html(가격 변동 그림)도 만듭니다(SHARE_PAGES). 그림 주소·?v=는 packages/shared/src/kakao-notices.ts와 같아야 합니다(테스트가 확인).

export const PICK_SHARE = Object.freeze({
  path: "/pick",
  file: "pick.html",
  url: "https://doogofood.site/pick",
  title: "두고푸드 PICK · 주간 추천 상품",
  description: "매주 월요일 골라 드려요 — 농·축·수산물 · 가공식품 · 건강식품 TOP 10. 지금 두고푸드에서 가장 잘 나가는 상품이에요.",
  // ?v= — 그림을 바꾸면 숫자를 올립니다(카카오톡이 예전 그림을 기억해 두지 않게). 2: 격주 추천 상품(2026-12-25) · 3: 격주 추천 TOP 10(2026-12-26) · 4: 묶음 셋(같은 날)
  // · 5: 주간 추천 TOP 10(2026-12-30)
  // 회원 전용 잠금은 관리자가 켜고 끌 수 있어 그림·설명(빌드 때 고정)에는 넣지 않습니다 — 카톡 글 끝 줄(pickShareText)이 그때그때 알려 줌.
  image: "https://doogofood.site/og-pick.jpg?v=5",
  imageWidth: 1200,
  imageHeight: 630,
  imageAlt: "두고푸드 PICK 주간 추천 TOP 10 — 농·축·수산물 · 가공식품 · 건강식품 TOP 10"
});

// 품절 안내 카톡 링크(https://doogofood.site/sold-out?day=YYYY-MM-DD). 날짜는 주소(?day=)로만 — 그림·설명은 어느 날이든 같게.
// ?v= — 그림을 바꾸면 숫자를 올립니다. 1: 첫 그림(2026-12-27)
export const SOLD_OUT_SHARE = Object.freeze({
  path: "/sold-out",
  file: "sold-out.html",
  url: "https://doogofood.site/sold-out",
  title: "두고푸드 품절 안내 · 날짜별 품절 상품",
  description: "공급처 사정으로 품절된 상품을 날짜별로 알려 드려요. 주문 전에 꼭 확인해 주세요.",
  image: "https://doogofood.site/og-soldout.jpg?v=1",
  imageWidth: 1200,
  imageHeight: 630,
  imageAlt: "두고푸드 품절 안내 — 주문 전 품절 확인! 날짜별 품절 상품"
});

// 가격 변동 안내 카톡 링크(https://doogofood.site/notices?day=YYYY-MM-DD). 가격은 카톡 글·그림에 넣지 않고 링크에서 봅니다(회원 잠금도 그대로).
// ?v= — 그림을 바꾸면 숫자를 올립니다. 1: 첫 그림(2026-12-27)
export const PRICE_CHANGE_SHARE = Object.freeze({
  path: "/notices",
  file: "notices.html",
  url: "https://doogofood.site/notices",
  title: "두고푸드 가격 변동 안내 · 날짜별 바뀐 가격",
  description: "주문 전에 바뀐 가격을 꼭 확인해 주세요. 인상·인하된 상품을 날짜별로 정리해 드려요.",
  image: "https://doogofood.site/og-price.jpg?v=1",
  imageWidth: 1200,
  imageHeight: 630,
  imageAlt: "두고푸드 가격 변동 안내 — 가격이 바뀌었어요. 인상·인하 날짜별 정리"
});

// 빌드 때 만드는 카톡 링크 미리보기 페이지 모두(vite.config.ts pickSharePagePlugin이 차례로 만듦).
export const SHARE_PAGES = Object.freeze([PICK_SHARE, SOLD_OUT_SHARE, PRICE_CHANGE_SHARE]);

function escapeHtml(value) {
  return String(value).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** index.html → pick.html(share를 주면 그 페이지). 찾지 못한 머리글은 missing에 이름을 담습니다(빌드는 계속, 테스트가 막음). */
export function pickSharePage(html, share = PICK_SHARE) {
  const missing = [];
  let out = String(html);
  const swap = (name, pattern, next) => {
    if (!pattern.test(out)) {
      missing.push(name);
      return;
    }
    // 바꿀 값에 $가 있어도 그대로 들어가게 함수로 바꿉니다.
    out = out.replace(pattern, (_match, before, after) => `${before}${next}${after}`);
  };
  const meta = (attr, key, value) =>
    swap(`${attr}=${key}`, new RegExp(`(<meta\\s+${attr}="${escapeRegExp(key)}"\\s+content=")[^"]*(")`), escapeHtml(value));

  swap("title", /(<title>)[\s\S]*?(<\/title>)/, escapeHtml(share.title));
  meta("name", "description", share.description);
  swap("canonical", /(<link\s+rel="canonical"\s+href=")[^"]*(")/, escapeHtml(share.url));
  // og:url은 뺍니다: 카카오톡 미리보기를 누르면 og:url로 가는데, 단톡방 링크의 회차(?set=20261225)·날짜(?day=2026-12-27)를 그대로 열어야 해서요.
  const ogUrl = /\n?[ \t]*<meta\s+property="og:url"\s+content="[^"]*"\s*\/?>/;
  if (ogUrl.test(out)) out = out.replace(ogUrl, "");
  else missing.push("property=og:url");
  meta("property", "og:title", share.title);
  meta("property", "og:description", share.description);
  meta("property", "og:image", share.image);
  meta("property", "og:image:secure_url", share.image);
  meta("property", "og:image:width", String(share.imageWidth));
  meta("property", "og:image:height", String(share.imageHeight));
  meta("property", "og:image:alt", share.imageAlt);
  meta("name", "twitter:title", share.title);
  meta("name", "twitter:description", share.description);
  meta("name", "twitter:image", share.image);
  return { html: out, missing };
}
