// 두고푸드 관리자·공급사 앱(홈 화면에 추가) 서비스 워커 — 2026-11-26.
// 화면·자료를 저장(캐시)하지 않습니다. 하는 일은 하나: 인터넷이 끊겨 화면을 열 수 없을 때 "인터넷 연결을 확인해 주세요" 안내를 보여 줍니다.
// 그래서 배포하면 다음 화면부터 바로 새 버전이 열리고, 예전 화면이 남지 않습니다. (등록: src/lib/app-install.ts, 범위 /admin · /supplier)
// 인터넷이 끊기면 그림 파일도 받을 수 없어, 안내 화면의 앱 아이콘은 글자로 넣어 둡니다(app-icon-512.png를 152px WebP로 줄인 것, 약 2KB —
// 아이콘을 바꾸면 같이 바꿉니다. 2026-12-26 흰 배경 아이콘).
const OFFLINE_ICON = "data:image/webp;base64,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";
const OFFLINE_PAGE = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="theme-color" content="#159565" />
<title>인터넷 연결을 확인해 주세요 · 두고푸드</title>
<style>
  html, body { height: 100%; margin: 0; }
  body { display: grid; place-items: center; padding: 24px; box-sizing: border-box; background: #f6faf2; color: #1a1d17; font-family: -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif; text-align: center; }
  main { max-width: 320px; }
  img { width: 76px; height: 76px; filter: drop-shadow(0 8px 14px rgba(31, 107, 29, .25)); }
  h1 { margin: 20px 0 8px; font-size: 20px; }
  p { margin: 0 0 22px; color: #5a6155; font-size: 14px; line-height: 1.6; }
  button { min-height: 48px; padding: 0 26px; border: 0; border-radius: 999px; background: #9fe870; color: #163300; font: inherit; font-size: 15px; font-weight: 700; }
</style>
</head>
<body>
<main>
  <img src="${OFFLINE_ICON}" alt="두고푸드" width="76" height="76" />
  <h1>인터넷 연결을 확인해 주세요</h1>
  <p>와이파이나 데이터가 연결되면<br />다시 시도를 눌러 주세요.</p>
  <button type="button" onclick="location.reload()">다시 시도</button>
</main>
</body>
</html>`;

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    // 화면 이동을 서비스 워커가 기다리지 않게(바로 네트워크로)
    if (self.registration.navigationPreload) await self.registration.navigationPreload.enable();
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  // 화면 이동(주소 열기)만 다룹니다. API·그림·파일은 그대로 네트워크로 갑니다.
  if (event.request.mode !== "navigate") return;
  event.respondWith((async () => {
    try {
      const preloaded = await event.preloadResponse;
      if (preloaded) return preloaded;
      return await fetch(event.request);
    } catch {
      // 상태 200: 브라우저가 "앱 시작 주소를 인터넷 없이 열 수 있는지" 확인할 때도 앱으로 인정되게(안내 화면이라 저장하지 않음)
      return new Response(OFFLINE_PAGE, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
    }
  })());
});
