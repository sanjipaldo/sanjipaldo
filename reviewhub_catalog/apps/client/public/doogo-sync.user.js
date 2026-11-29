// ==UserScript==
// @name         두고푸드 발주오라 자동 동기화
// @namespace    https://doogofood.site/
// @version      1.0.0
// @description  발주오라 관리자 창이 열리면 두고푸드 '동기화' 버튼을 저절로 켜고, DB센터가 보낸 작업을 바로 시작합니다(휴대폰 파이어폭스 + Violentmonkey).
// @author       두고푸드
// @homepageURL  https://doogofood.site/admin/sync
// @icon         https://doogofood.site/icon-192.png
// @match        https://console.baljuora.com/*
// @match        https://doogofood.site/*
// @run-at       document-start
// @grant        none
// @inject-into  auto
// @noframes
// @downloadURL  https://doogofood.site/doogo-sync.user.js
// @updateURL    https://doogofood.site/doogo-sync.user.js
// ==/UserScript==
/*
 * 두고푸드 발주오라 자동 동기화(2026-11-29 관리자 신고 "삼성 인터넷에서는 책갈피를 넣어도 아무 반응이 없다 — 휴대폰으로 동기화를 아예 못 한다").
 * 삼성 인터넷은 북마크 목록에서 누른 책갈피(javascript: 북마크)를 실행하지 않아, 휴대폰에서 확실하게 쓰도록 만든 사용자 스크립트입니다.
 *
 * 하는 일
 *  - 발주오라 관리자 창(console.baljuora.com)이 열릴 때마다 두고푸드 동기화 스크립트(https://doogofood.site/baljuora-sync.js)를 불러옵니다.
 *    책갈피를 한 번 누른 것과 같아서 오른쪽 아래에 '동기화' 버튼이 생기고, 주소에 작업 코드(#doogo-sync= 또는 ?doogo-sync=)가 있으면
 *    그 작업을 바로 시작합니다(발주오라에 로그인되어 있지 않으면 기다렸다가 로그인하면 시작).
 *  - DB센터(doogofood.site)에서는 "이 브라우저에 자동 동기화가 켜져 있음"만 표시합니다(DB센터가 책갈피 안내를 건너뜀).
 *  - 발주오라 아이디·비밀번호·로그인 토큰은 읽거나 보내지 않습니다. 로그인과 사람 확인은 직접 합니다.
 */
(function () {
  "use strict";

  var VERSION = "1.0.0";
  var DOOGO = "https://doogofood.site";
  var host = String(location.hostname || "");

  function mark() {
    var root = document.documentElement;
    if (!root) return false;
    root.setAttribute("data-doogo-userscript", VERSION);
    return true;
  }

  // DB센터: 설치 표시만
  if (host === "doogofood.site") {
    if (!mark()) document.addEventListener("DOMContentLoaded", mark, { once: true });
    return;
  }
  if (host !== "console.baljuora.com" || window.top !== window.self) return;

  // 발주오라 화면이 주소를 바꾸기 전에(문서 시작) 작업 코드를 받아 둡니다(로그인 화면으로 넘어가도 코드가 남게).
  var match = /[#?&]doogo-sync=([0-9A-Za-z-]{10,16})/.exec(String(location.href || ""));
  var code = match ? match[1] : "";

  function inject() {
    if (document.querySelector("script[data-doogo-autoload]")) return;
    mark();
    var script = document.createElement("script");
    // 한 시간마다 새 주소로(서버는 늘 최신 파일을 주지만 휴대폰이 오래 들고 있지 않게)
    script.src = DOOGO + "/baljuora-sync.js?h=" + Math.floor(Date.now() / 3600000);
    script.setAttribute("data-doogo-autoload", "1");
    if (code) script.setAttribute("data-doogo-code", code);
    (document.head || document.documentElement).appendChild(script);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", inject, { once: true });
  else inject();
})();
