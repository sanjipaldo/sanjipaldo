// 격주 추천 상품(/pick) 카카오톡 링크 미리보기 페이지(2026-12-25 관리자 요청 "오픈 채팅 단톡방에 카톡으로 보내는 추천", 같은 날 "2주마다 월요일에",
// 2026-12-26 묶음마다 TOP 10, 같은 날 세 번째 요청으로 묶음 셋 — 농·축·수산물 / 가공식품 / 건강식품).
// 카카오톡·검색 로봇은 자바스크립트를 실행하지 않고 첫 HTML의 머리글(제목·설명·og 그림)만 읽습니다.
// 그래서 빌드 때 index.html을 복사해 머리글만 추천 상품용으로 바꾼 pick.html을 만들고(vite.config.ts pickSharePagePlugin),
// vercel.json rewrites가 /pick → /pick.html로 보냅니다. 화면(앱)은 index.html과 똑같습니다.

export const PICK_SHARE = Object.freeze({
  path: "/pick",
  file: "pick.html",
  url: "https://doogofood.site/pick",
  title: "두고푸드 PICK · 격주 추천 상품",
  description: "2주마다 골라 드려요 — 농·축·수산물 · 가공식품 · 건강식품 TOP 10. 지금 두고푸드에서 가장 잘 나가는 상품이에요.",
  // ?v= — 그림을 바꾸면 숫자를 올립니다(카카오톡이 예전 그림을 기억해 두지 않게). 2: 격주 추천 상품(2026-12-25) · 3: 격주 추천 TOP 10(2026-12-26) · 4: 묶음 셋(같은 날)
  // 회원 전용 잠금은 관리자가 켜고 끌 수 있어 그림·설명(빌드 때 고정)에는 넣지 않습니다 — 카톡 글 끝 줄(pickShareText)이 그때그때 알려 줌.
  image: "https://doogofood.site/og-pick.jpg?v=4",
  imageWidth: 1200,
  imageHeight: 630,
  imageAlt: "두고푸드 PICK 격주 추천 TOP 10 — 농·축·수산물 · 가공식품 · 건강식품 TOP 10"
});

function escapeHtml(value) {
  return String(value).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** index.html → pick.html. 찾지 못한 머리글은 missing에 이름을 담습니다(빌드는 계속, 테스트가 막음). */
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
  // og:url은 뺍니다: 카카오톡 미리보기를 누르면 og:url로 가는데, 단톡방 링크의 회차(?set=20261225)를 그대로 열어야 해서요.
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
