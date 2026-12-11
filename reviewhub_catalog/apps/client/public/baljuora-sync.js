/*
 * 두고푸드 DB센터 → 발주오라 동기화 실행기 (2026-11-22)
 * 관리자 > 발주오라 동기화 화면의 책갈피 "두고푸드 동기화"가, 관리자가 로그인해 둔 발주오라 관리자 창(console.baljuora.com)에
 * 이 파일을 불러옵니다. 발주오라 로그인은 사람이 직접 합니다(이 파일은 로그인이나 사람 확인을 대신하지 않습니다).
 *
 * 하는 일
 *  1) DB센터 작업 코드로 작업 내용을 받습니다(GET {DB센터}/api/baljuora/runner/:code).
 *  2) 이 창의 로그인으로 발주오라 관리자 화면과 같은 방식(api.baljuora.com)으로 상품을 읽거나(비교) 고칩니다(보내기).
 *  3) 결과와 진단 정보(발주오라 응답의 칸 이름·형식, 오류 문구)를 DB센터로 돌려줍니다. 발주오라 로그인 토큰은 보내지 않습니다.
 *  4) (1.12.0) 한 번 누른 창에는 오른쪽 아래 '동기화' 버튼이 남고, DB센터가 같은 창으로 보낸 다음 작업(#doogo-sync=코드)을 바로 시작합니다.
 *  5) (1.12.1) DB센터 화면에서 누르면 책갈피가 잘 실행되는지 시험만 합니다(휴대폰 북마크 확인용).
 *  6) (1.12.2) 작업을 받기 전에 발주오라 로그인부터 확인합니다(로그인 전이면 작업을 쓰지 않고 기다렸다가 로그인하면 저절로 시작).
 *     자동 동기화 스크립트(doogo-sync.user.js — 휴대폰 파이어폭스 등에서 발주오라 창이 열릴 때마다 이 파일을 불러옴)가 넘긴 작업 코드도 받습니다.
 *  7) (1.13.0) 주문 동기화 때 주문 상품 줄의 취소·반품·교환 요청(금액·배송비 환불·회수비)과 주문 상태를 함께 보냅니다
 *     (DB센터 실매출·실매입·마진·최근 7일 주문 현황을 발주오라와 똑같이 맞추려고).
 *  8) (1.13.1) 취소·반품 요청의 처리 시각(confirmedAt)도 보내고, 주문 동기화 기간 앞 달 주문 중 취소·반품 요청이 있는 줄만 따로 읽어 보냅니다
 *     (발주오라가 취소·반품 금액을 처리한 달에 넣는지 DB센터가 맞춰 볼 수 있게).
 *  9) (1.15.0) 운영 홈 '전체 동기화': 발주오라 상품·카테고리·배송 정책과 주문·매출처·매입처를 한 번에 읽은 뒤, DB센터가 발주오라 변경을
 *     반영하는 동안(/next가 wait를 주는 동안) 기다렸다가 같은 창에서 이어서 DB센터 변경을 발주오라로 보냅니다(책갈피는 한 번만).
 * 10) (1.16.0) 발주오라 묶음상품: 비교 때 묶음 목록·묶음마다 든 상품을 읽어 보내고, 보내기 때 DB센터 저장한 옵션 묶음을 묶음상품으로
 *     새로 등록·고칩니다(카테고리·상품명·상품 선택·이미지까지 — 상세페이지·간략설명은 건드리지 않음). 같은 작업에서 새로 등록한 상품도 묶습니다.
 * 11) (1.17.0) 발주 시각: 주문 상품 줄의 발주 시각(발주오라 칸 purhcasedAt)도 보내고, 발주일 기준으로도 한 번 더 읽어
 *     기간 앞에 주문했지만 기간 안에 발주한 줄까지 보냅니다(공급사 정산 = 발주오라 매입처관리대장 '발주일' 기준).
 * 12) (1.17.1) 묶음상품 저장 칸 고침: 발주오라 묶음상품은 상품을 productIds(발주오라 상품 id 목록)로만 받고 모르는 칸은 오류 없이
 *     버립니다(2026-12-01 운영 '전체 동기화' 400 "productIds must contain at least 1 elements" — 1.16.0은 products 칸으로 보냄).
 * 13) (1.18.0) 입금·정산 반영 도우미(입/출금 계좌 조회 화면 버튼 대신 누르기, 1.3.0~1.17.1)를 없앴습니다(2026-12-02 관리자 요청).
 *     #doogo-settle 주소·입/출금 계좌 조회 화면에서도 이제 작업 코드 동기화만 합니다.
 * 14) (1.19.0) 주문 동기화·전체 동기화 때 발주오라 정산 > 매입처관리대장(GET merchant/settlements/ledger/supplier/:id)을 매입처마다 읽어
 *     DB센터로 보냅니다(2026-12-04 관리자 요청 "공급사 정산서를 발주오라 매입 정산 데이터와 똑같이"). 날짜·구분·매입·지급·잔액·회계 코드만 —
 *     매입처 연락처·주소·사업자번호·메모는 보내지 않고, 못 읽어도 주문 동기화는 그대로 끝납니다.
 * 15) (1.20.0) 동기화가 끝없이 '기다리는 중'·'진행 중'으로 남지 않게(2026-12-05 관리자 신고 "동기화가 계속 돌아가는데 완료가 안 된다"):
 *     ① 작업을 받으면(로그인 확인 전) DB센터에 '받았어요'를, 로그인 전이면 '로그인 필요'를, 앞 작업 중이면 '앞 작업 중'을 알립니다
 *        (POST /runner/:code/hello — 작업을 차지하지 않음, DB센터가 더는 그 작업을 기다리지 않으면 로그인 기다리기를 그만둠)
 *     ② 모든 요청(발주오라·DB센터·이미지)에 시간 제한(본문까지) · 읽기(GET)는 연결이 끊기면 두 번 다시 · 발주오라 로그인 잠금은 20초까지만 기다림
 *     ③ 앞 작업이 3분 넘게 아무 요청도 하지 않으면 멈춘 것으로 보고 기다리는 새 작업을 시작(책갈피를 다시 눌러도 새로 시작)
 *     ④ 휴대폰에서 이 창(탭)으로 돌아오면 새 작업·멈춘 작업·로그인 기다리던 작업을 바로 확인 · 작업을 받을 때 버전(?v=)을 보냄
 * 16) (1.21.0) 동기화 취소(2026-12-05 관리자 요청 "발주오라에서 책갈피가 돌면 오른쪽 아래에 뜨는 데서도 쉽게 동기화 취소"):
 *     오른쪽 아래 동기화 버튼 위 '동기화 취소'(작업 중·로그인 기다리는 중) · 진행 패널 '동기화 취소' → 확인 → 이 창의 요청을 바로 끊고
 *     DB센터에 POST /runner/:code/cancel(지금 작업·이어 가는 작업·로그인 기다리던 작업·앞 작업 뒤에 기다리던 작업) → 버튼 '동기화 취소됨'.
 *     DB센터 운영 홈에서 취소하면 진행 알림의 409를 보고 바로 멈추고, 오류(빨강)가 아니라 '동기화 취소됨'으로 끝납니다.
 * 17) (1.23.0) 세금계산서 점검(2026-12-11 관리자 요청 "DB센터에서 세금계산서를 발행하니 발주오라와 금액이 같아야 한다 · 10월부터 다시 확인"):
 *     주문 동기화·전체 동기화 때 발주오라 정산 > 매출처 정산(GET merchant/settlements/sellers?startDate&endDate)을 달마다 읽어
 *     매출처마다 판매·취소/반품·전표·합계만 보냅니다(연락처·주소·계좌·메모는 보내지 않음, 못 읽어도 주문 동기화는 그대로).
 *     주문 기간이 길어 발주오라가 거절하면(400) 한 달씩 나눠 읽습니다(DB센터가 부가세 신고 기간 첫날부터 읽게 해서 기간이 길어짐).
 */
(function () {
  "use strict";

  var VERSION = "1.23.0";
  var API_BASE = "https://api.baljuora.com/";
  var PRICE_FIELDS = ["supplyPrice", "consumerPrice", "purchaseCost", "groupPrice"];
  // 상품명은 상품 정보 저장(PUT products/:id/info), 카테고리는 상품 수정(PUT products/:id)으로 따로 보냅니다(1.9.1, 아래 applyCategory).
  var INFO_FIELDS = ["name"];
  // 발주오라 상품 이미지 올리기(2026-11-23 발주오라 상품 등록·수정 화면 코드 확인):
  // POST files/presign {kind:"product-image", fileName, contentType, size, source:"product-form"} → 받은 uploadUrl 로 PUT(받은 headers 그대로)
  // → 받은 file.value 를 imageUrls 에 넣어 PUT products/:id. 발주오라 화면은 상품 이미지를 JPG·PNG, 1MB 이하, 최대 5장만 받습니다.
  var PRODUCT_IMAGE = { kind: "product-image", source: "product-form", maxBytes: 1024 * 1024, types: ["image/jpeg", "image/png"], limit: 5, maxSide: 2000 };
  var CODE_KEYS = ["code", "productCode", "sku", "skuCode", "managementCode", "manageCode", "customCode", "itemCode", "goodsCode"];
  var READ_ONLY_KEYS = ["id", "createdAt", "updatedAt", "deletedAt", "merchantId", "merchant", "creator", "updater", "createdBy", "updatedBy", "stats", "statistics", "inventory", "inventories", "histories", "orderCount", "salesCount"];

  // 발주오라 상품 수정 화면과 같은 방식으로 상세를 읽습니다(2026-11-23 화면 코드 확인: getProductsById(id, { include: [...] }),
  // 발주오라 API 도구는 배열을 쉼표로 이어 보냄). prices = 매출처별 개별공급가(황금농부 그룹 공급가 포함), productSuppliers = 매입처·매입원가.
  var DETAIL_INCLUDE = "categories,productSuppliers,shippingPolicy,prices,visibility";
  // 상품 목록 include(1.9.1, 2026-11-27 운영 절임배추): 발주오라 목록은 include에 categories가 없으면 상품마다 categoryIds·categories를
  // 빈 칸([])으로 줍니다(같은 상품 상세는 include=categories로 카테고리가 옴). 그래서 목록도 카테고리를 함께 읽고, 거절(400)되면 예전 include → include 없이.
  var LIST_INCLUDES = ["productSuppliers,prices,categories", "productSuppliers,prices"];
  // 상품 정보 칸(1.9.0, 2026-11-26 관리자 요청 "발주오라 상품관리자 페이지와 빠지는 거 없이 양방향으로"): 판매 상태(품절·도매몰 노출)·과세 여부·
  // 원산지·관리코드·바코드·내용량·발주상품명·발주단위·배송 단위·발주마감·인증·간략설명·출고지·제조연월일·소비기한·택배사·해외배송.
  // 발주오라 칸 이름은 발주오라 화면 코드(공개 js)·엑셀 칸 목록에서 확인했습니다. 보내기는 발주오라 상품 수정 화면처럼 PUT products/:id 에
  // 바뀐 칸만 보내고, 저장 뒤 다시 읽어 DB센터가 확인합니다(발주오라가 모르는 칸을 버려도 '반영됨'으로 보이지 않게).
  var EXTRA_FIELDS = ["soldOut", "visible", "taxable", "origin", "managementCode", "barcode", "content", "purchaseName", "purchaseQuantity", "shippingUnit", "purchaseDeadline", "certification", "summary", "shippingLocation", "manufacturingDate", "expirationDate", "courier", "tradeType"];
  var STATUS_KEYS = { soldOut: "isSoldOut", visible: "isVisible" };
  // 발주오라 요청 속도(1.9.1, 2026-11-27 운영: 상품 1,957개를 한 번에 보내자 대부분 "발주오라 응답 429 … 요청이 너무 많습니다. 잠시 후 다시
  // 시도해주세요."로 실패). 요청 사이에 간격을 두고, 429를 받으면 점점 길게 쉬었다가 같은 요청을 다시 보내며 간격도 늘립니다(계속 성공하면 조금씩 줄임).
  var REQUEST_GAP_MIN_MS = 150;
  var REQUEST_GAP_MAX_MS = 3000;
  var THROTTLE_WAITS_MS = [2000, 4000, 8000, 15000, 30000, 30000, 30000, 30000];
  // 보내기 속도(1.9.2, 2026-11-27 운영 "동기화가 매우 느려졌다": 상품 하나에 발주오라 요청 4~6개를 차례로 보내 상품당 1.3~4초,
  // 5개마다 DB센터 응답을 기다림). 상품 3개를 함께 처리하되(각 상품 안의 요청 순서는 그대로) 모든 요청은 위 간격을 함께 지키고,
  // 결과는 상품을 보내는 동안 따로(한 번에 하나씩) DB센터로 보냅니다(20개 또는 4초마다, 일시 오류는 1·3·8초 뒤 다시).
  var PUSH_CONCURRENCY = 3;
  var RESULT_BATCH_SIZE = 20;
  var RESULT_FLUSH_MS = 4000;
  var RESULT_RETRY_WAITS_MS = [1000, 3000, 8000];
  // 신규 등록: DB센터에 값이 없으면 복사한 상품 값을 쓰지 않을 칸(상품마다 다른 칸). 택배사·출고지·발주마감·배송 단위·해외배송은 매입처마다 같아 그대로 둡니다.
  var PRODUCT_SPECIFIC_KEYS = ["managementCode", "barcode", "originText", "description", "manufacturingDate", "expirationDate", "contentAmount", "contentUnit", "contentCount", "contentAmountBasis", "purchaseProductName", "purchaseName", "purchaseQuantity", "taxonomyItemId"];

  // ─── 순수 도우미(테스트에서도 씀) ─────────────────────────────────────────────

  function SyncError(message, detail) {
    var error = new Error(message);
    error.name = "SyncError";
    error.detail = detail;
    return error;
  }

  // ─── 요청 시간 제한 · 멈춘 작업 감시(1.20.0) ──────────────────────────────────────
  // 2026-12-05 관리자 신고 "동기화가 계속 돌아가는데 완료가 안 된다": 응답이 끝내 오지 않는 요청 하나(휴대폰에서 발주오라 창이 뒤로 갔다 오며
  // 끊긴 연결, 발주오라 화면의 로그인 잠금 등)가 작업을 붙잡으면 이 창은 '작업 중'으로 남아 DB센터가 보낸 다음 작업도 시작하지 못했습니다.
  // 이제 모든 요청(발주오라·DB센터)에 본문을 다 받을 때까지의 시간 제한을 두고, 지나면 끊고 오류(일시 오류 — 다시 보내는 곳은 다시 보냄)로 끝냅니다.
  var TIMEOUT_MS = { baljuora: 60000, login: 20000, file: 120000, doogoClaim: 30000, doogoSmall: 15000, doogoNext: 60000, doogoResults: 120000 };
  // 앞 작업이 이만큼 아무 요청도 하지 않으면(요청마다 시간 제한이 있어 정상이면 길어도 2분) 멈춘 것으로 보고 기다리는 작업을 시작합니다.
  var STUCK_AFTER_MS = 3 * 60000;
  // 앞 작업 중에 받은 작업은 30초(2초 × 15)마다 DB센터에 '앞 작업 중'을 다시 알립니다(DB센터가 이 창이 살아 있는지 알 수 있게).
  var HELLO_REPEAT_TICKS = 15;

  function markActivity(win) {
    try { win.__doogoSyncActivity = Date.now(); } catch { /* 무시 */ }
  }

  function timeoutError(ms, label) {
    var error = SyncError((label || "응답") + "이 " + Math.round(ms / 1000) + "초 동안 오지 않아 요청을 끊었어요. 인터넷 연결을 확인해 주세요.");
    error.status = 0;
    error.timeout = true;
    return error;
  }

  function abandonedError() {
    var error = SyncError("멈춘 작업으로 보고 끝냈어요. 새 작업이 이어서 시작했어요.");
    error.status = 409;
    error.abandoned = true;
    return error;
  }

  // fetchImpl(이 창의 fetch, 묶어 둔 것)을 감싸 요청마다 시간 제한(응답 머리 + 본문)을 두고, 요청할 때마다 이 창의 마지막 활동 시각을 적습니다.
  // options: timeoutFor(url, init) → ms · label("발주오라 응답") · stopped() → true면(멈춘 작업으로 보고 끝냄) 새 요청을 보내지 않음 · track false면 활동으로 치지 않음.
  function guardFetch(win, fetchImpl, options) {
    var settings = options || {};
    return function (url, init) {
      if (settings.stopped && settings.stopped()) return Promise.reject(abandonedError());
      var request = init || {};
      var ms = settings.timeoutFor ? settings.timeoutFor(String(url), request) : TIMEOUT_MS.baljuora;
      var Controller = typeof AbortController === "function" ? AbortController : null;
      var controller = Controller ? new Controller() : null;
      var sent = Object.assign({}, request);
      if (controller && !sent.signal) sent.signal = controller.signal;
      // 1.21.0: 동기화 취소 때 이 실행의 진행 중인 요청을 바로 끊으려고 모아 둡니다(settings.registry = Set).
      var registry = settings.registry && controller ? settings.registry : null;
      if (registry) registry.add(controller);
      var forget = function () { if (registry) registry.delete(controller); };
      var deadline = Date.now() + ms;
      var track = settings.track !== false;
      if (track) markActivity(win);
      var within = function (promise) {
        return new Promise(function (resolve, reject) {
          var timer = setTimeout(function () {
            if (controller) { try { controller.abort(); } catch { /* 무시 */ } }
            reject(timeoutError(ms, typeof settings.label === "function" ? settings.label(String(url)) : settings.label));
          }, Math.max(0, deadline - Date.now()));
          Promise.resolve(promise).then(function (value) {
            clearTimeout(timer);
            if (track) markActivity(win);
            resolve(value);
          }, function (error) {
            clearTimeout(timer);
            forget();
            if (track) markActivity(win);
            reject(error);
          });
        });
      };
      var started;
      try { started = fetchImpl(url, sent); } catch (error) { return Promise.reject(error); }
      return within(started).then(function (response) {
        if (!response || typeof response !== "object") return response;
        return {
          ok: response.ok,
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
          url: response.url,
          json: function () { return within(response.json()).finally(forget); },
          text: function () { return within(response.text()).finally(forget); },
          blob: function () { return within(response.blob()).finally(forget); },
          arrayBuffer: function () { return within(response.arrayBuffer()).finally(forget); }
        };
      });
    };
  }

  // 발주오라 창 안에서 보내는 요청의 시간 제한: 로그인 확인 20초 · 이미지 받기·올리기 2분 · 그 밖(발주오라 API·화면 코드) 1분
  function baljuoraTimeoutFor(url, init) {
    if (/\/api\/auth\/refresh(?:[?#]|$)/.test(url)) return TIMEOUT_MS.login;
    if (/\/api\/baljuora\/runner\/[^/]+\/(?:image|bundle-image)\//.test(url)) return TIMEOUT_MS.file;
    var method = String((init && init.method) || "GET").toUpperCase();
    if (method === "PUT" && !/^https:\/\/api\.baljuora\.com\//.test(url)) return TIMEOUT_MS.file;
    return TIMEOUT_MS.baljuora;
  }

  // DB센터(작업 코드 주소) 요청의 시간 제한: 작업 받기 30초 · 진행·상태 알림 15초 · 이어 가기(/next, 서버가 22초씩 반영) 1분 · 결과 2분
  function doogoTimeoutFor(path) {
    if (path === "") return TIMEOUT_MS.doogoClaim;
    if (path === "/next") return TIMEOUT_MS.doogoNext;
    if (path === "/results") return TIMEOUT_MS.doogoResults;
    return TIMEOUT_MS.doogoSmall;
  }

  // 발주오라 창 상태 알림(1.20.0): 작업을 차지하지 않고 DB센터에 받음(seen)·로그인 필요(login)·앞 작업 중(queued)을 알립니다(실패해도 작업은 그대로).
  // 돌려받는 것: { status } = 그 작업의 지금 상태 · { gone: true } = 없거나 만료된 코드 · null = 연결 실패
  function sendHello(win, doogoOrigin, code, state) {
    if (!doogoOrigin || !code || typeof win.fetch !== "function") return Promise.resolve(null);
    var request = guardFetch(win, win.fetch.bind(win), { timeoutFor: function () { return TIMEOUT_MS.doogoSmall; }, label: "DB센터 응답", track: false });
    return request(doogoOrigin + "/api/baljuora/runner/" + encodeURIComponent(code) + "/hello", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ state: state, version: VERSION }) })
      .then(function (response) {
        return response.json().catch(function () { return null; }).then(function (json) {
          if (response.status === 404 || response.status === 409) return { gone: true, message: (json && json.error && json.error.message) || "" };
          if (!response.ok || !json || json.ok === false) return null;
          return { status: json.data && typeof json.data.status === "string" ? json.data.status : null };
        });
      })
      .catch(function () { return null; });
  }

  // 로그인을 기다리려던 작업이 DB센터에서 더는 기다리지 않을 때(취소·끝남·다른 창에서 시작·만료)의 안내
  function helloStopText(answer) {
    if (!answer) return "";
    if (answer.gone) return "이 작업 코드는 만료됐거나 없어요" + (answer.message ? "(" + answer.message + ")" : "") + ". DB센터에서 동기화를 다시 눌러 주세요.";
    if (answer.status === "cancelled") return "DB센터에서 이 작업을 취소했어요. 동기화를 다시 하려면 DB센터에서 버튼을 눌러 주세요.";
    if (answer.status === "running") return "이 작업은 다른 발주오라 창에서 이미 시작했어요. 그 창에서 끝날 때까지 기다려 주세요.";
    if (answer.status === "done" || answer.status === "failed") return "이미 끝난 작업이에요. DB센터에서 결과를 확인해 주세요.";
    if (answer.status === "expired") return "작업 코드가 만료됐어요. DB센터에서 동기화를 다시 눌러 주세요.";
    return "";
  }

  function isObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function toNumber(value) {
    if (value === null || value === undefined || value === "") return null;
    var number = typeof value === "number" ? value : Number(String(value).replace(/[,\s원]/g, ""));
    return isFinite(number) ? Math.round(number) : null;
  }

  function unwrap(payload) {
    if (isObject(payload) && "data" in payload && (payload.statusCode !== undefined || payload.message !== undefined || Object.keys(payload).length <= 4)) return payload.data;
    return payload;
  }

  function pickArray(data) {
    if (Array.isArray(data)) return data;
    if (!isObject(data)) return [];
    var keys = ["items", "data", "list", "rows", "results", "products", "content"];
    for (var index = 0; index < keys.length; index += 1) {
      if (Array.isArray(data[keys[index]])) return data[keys[index]];
    }
    return [];
  }

  function pageMeta(data) {
    var meta = isObject(data) && isObject(data.meta) ? data.meta : isObject(data) && isObject(data.pagination) ? data.pagination : isObject(data) ? data : {};
    return {
      hasNext: typeof meta.hasNext === "boolean" ? meta.hasNext : undefined,
      totalPages: toNumber(meta.totalPages || meta.lastPage || meta.pageCount),
      total: toNumber(meta.total || meta.totalCount || meta.totalItems || meta.count)
    };
  }

  function firstString(record, keys) {
    for (var index = 0; index < keys.length; index += 1) {
      var value = record[keys[index]];
      if (typeof value === "string" && value.trim()) return { key: keys[index], value: value.trim() };
      if (typeof value === "number" && isFinite(value)) return { key: keys[index], value: String(value) };
    }
    return null;
  }

  function extractImages(record) {
    if (Array.isArray(record.imageUrls)) return record.imageUrls.filter(function (url) { return typeof url === "string" && url; });
    if (Array.isArray(record.images)) {
      return record.images.map(function (image) { return typeof image === "string" ? image : isObject(image) ? image.url || image.imageUrl || image.fileUrl || "" : ""; }).filter(Boolean);
    }
    var single = record.thumbnailUrl || record.imageUrl || record.mainImageUrl;
    return typeof single === "string" && single ? [single] : [];
  }

  // 카테고리 칸이 아예 없으면 undefined(읽지 못함), 칸은 있는데 비어 있으면 []
  function extractCategoryIds(record) {
    if (Array.isArray(record.categoryIds)) return record.categoryIds.filter(function (id) { return typeof id === "string"; });
    if ("categoryId" in record) return typeof record.categoryId === "string" && record.categoryId ? [record.categoryId] : [];
    if ("category" in record) return isObject(record.category) && typeof record.category.id === "string" ? [record.category.id] : [];
    if (Array.isArray(record.categories)) {
      // 줄마다 카테고리 객체({id, name}) 또는 잇는 줄({id: 줄 id, categoryId} — 발주오라 묶음상품 categories)이 옵니다 → categoryId 먼저
      return record.categories.map(function (category) { return typeof category === "string" ? category : isObject(category) ? (typeof category.categoryId === "string" ? category.categoryId : isObject(category.category) && typeof category.category.id === "string" ? category.category.id : category.id) : null; }).filter(function (id) { return typeof id === "string"; });
    }
    if (Array.isArray(record.productCategories)) {
      return record.productCategories.map(function (entry) { return isObject(entry) ? entry.categoryId || (isObject(entry.category) ? entry.category.id : null) : null; }).filter(function (id) { return typeof id === "string"; });
    }
    return undefined;
  }

  function groupEntryInfo(entry) {
    if (!isObject(entry)) return null;
    // 개별공급가 줄은 매출처(셀러) 줄과 그룹 줄이 섞여 있습니다(발주오라 화면 "타입: 그룹/매출처").
    var type = String(entry.targetType || entry.type || entry.priceType || entry.kind || "").toUpperCase();
    var target = isObject(entry.target) ? entry.target : null;
    var group = isObject(entry.sellerGroup) ? entry.sellerGroup : isObject(entry.group) ? entry.group : target && /GROUP/.test(type) ? target : {};
    var sellerOnly = (/SELLER/.test(type) && !/GROUP/.test(type)) || (!group.id && !entry.sellerGroupId && !entry.groupId && (isObject(entry.seller) || typeof entry.sellerId === "string"));
    var price = ["supplyPrice", "price", "groupPrice", "groupSupplyPrice", "amount", "unitPrice"].find(function (key) { return key in entry; });
    var id = entry.sellerGroupId || entry.groupId || group.id || (/GROUP/.test(type) && typeof entry.targetId === "string" ? entry.targetId : null) || null;
    return {
      kind: sellerOnly ? "seller" : id || /GROUP/.test(type) ? "group" : null,
      id: sellerOnly ? null : id,
      name: sellerOnly ? "" : entry.sellerGroupName || entry.groupName || group.name || entry.targetName || (target && target.name) || entry.name || "",
      priceKey: price || null,
      price: price ? toNumber(entry[price]) : null
    };
  }

  function groupArrayKeys(record) {
    return Object.keys(record).filter(function (key) {
      return Array.isArray(record[key]) && /group|tier|grade|^prices$|sellerPrices|customPrices|individualPrices/i.test(key) && record[key].every(function (entry) { return isObject(entry); });
    });
  }

  function matchesGroup(info, group, keyword) {
    if (!info || info.kind === "seller") return false;
    if (group && group.id && info.id === group.id) return true;
    return Boolean(keyword && info.name && String(info.name).indexOf(keyword) >= 0);
  }

  // 수강생 단가 = 매출처 그룹(이름에 keyword) 공급가. 그룹 가격 칸이 없으면 undefined(읽지 못함), 칸은 있는데 그 그룹이 없으면 null
  function extractGroupPrice(record, group, keyword) {
    var keys = groupArrayKeys(record);
    if (keys.length === 0) return undefined;
    for (var index = 0; index < keys.length; index += 1) {
      var list = record[keys[index]];
      for (var entryIndex = 0; entryIndex < list.length; entryIndex += 1) {
        var info = groupEntryInfo(list[entryIndex]);
        if (matchesGroup(info, group, keyword)) return info.price;
      }
    }
    return null;
  }

  // 매입원가: 상품 칸(purchaseCost·purchasePrice)이 없으면 매입처 목록(productSuppliers)의 기본 매입처 매입원가를 씁니다. 못 읽으면 undefined.
  function extractPurchaseCost(record) {
    if (record.purchaseCost !== undefined) return toNumber(record.purchaseCost);
    if (record.purchasePrice !== undefined) return toNumber(record.purchasePrice);
    if (!Array.isArray(record.productSuppliers)) return undefined;
    var entries = record.productSuppliers.filter(isObject);
    var main = entries.find(function (entry) { return entry.isDefault === true || entry.isMain === true || entry.default === true; }) || entries[0];
    if (!main) return undefined;
    var key = ["purchasePrice", "purchaseCost", "costPrice", "price", "unitPrice"].find(function (name) { return main[name] !== undefined && main[name] !== null; });
    return key ? toNumber(main[key]) : undefined;
  }

  function decimalOf(value) {
    if (value === null || value === undefined || value === "") return null;
    var number = typeof value === "number" ? value : Number(String(value).replace(/,/g, ""));
    return isFinite(number) ? Math.round(number * 100) / 100 : null;
  }

  function textOf(value) {
    if (typeof value === "number" && isFinite(value)) return String(value);
    return typeof value === "string" ? value.replace(/\s+/g, " ").trim() || null : null;
  }

  // 상품 정보 칸(1.9.0): 응답에 있는 칸만 읽습니다(없는 칸은 넣지 않음 = 읽지 못함). 칸이 하나도 없으면 undefined.
  function extractExtra(record) {
    if (!isObject(record)) return undefined;
    var extra = {};
    var found = false;
    var set = function (key, value) { extra[key] = value; found = true; };
    ["originText", "managementCode", "barcode", "contentUnit", "shippingUnitType", "purchaseDeadline", "description", "shippingLocation", "manufacturingDate", "expirationDate", "courier", "tradeType", "taxonomyItemId"].forEach(function (key) {
      if (key in record) set(key, textOf(record[key]));
    });
    if ("contentAmountBasis" in record) set("contentBasis", textOf(record.contentAmountBasis));
    ["contentAmount", "contentCount", "purchaseQuantity", "shippingUnitValue"].forEach(function (key) {
      if (key in record) set(key, decimalOf(record[key]));
    });
    // 발주상품명: 상품 정보는 purchaseProductName(내보내기 엑셀 칸 이름), 없으면 purchaseName(올리기 엑셀 칸 이름)
    if ("purchaseProductName" in record) { set("purchaseName", textOf(record.purchaseProductName)); extra.purchaseNameKey = "purchaseProductName"; }
    else if ("purchaseName" in record) { set("purchaseName", textOf(record.purchaseName)); extra.purchaseNameKey = "purchaseName"; }
    // 인증: 도매몰 목록은 certificationKinds, 상품 정보는 인증 상태 + 인증 목록(인증 있음 HAS_CERT일 때만 인증 종류를 씀 — 발주오라 화면과 같은 규칙)
    if (Array.isArray(record.certificationKinds)) {
      set("certificationKinds", record.certificationKinds.filter(function (kind) { return typeof kind === "string" && kind; }));
    } else if (Array.isArray(record.certifications)) {
      var status = record.certificationStatus !== undefined ? record.certificationStatus : record.certStatus;
      var kinds = status !== undefined && status !== null && status !== "HAS_CERT" ? [] : record.certifications.map(function (entry) { return isObject(entry) ? entry.kind || entry.type : typeof entry === "string" ? entry : null; }).filter(function (kind) { return typeof kind === "string" && kind; });
      set("certificationKinds", kinds.filter(function (kind, index) { return kinds.indexOf(kind) === index; }));
    }
    var taxonomy = isObject(record.taxonomyItem) ? record.taxonomyItem : null;
    if (taxonomy) {
      if (!("taxonomyItemId" in extra) && typeof taxonomy.id === "string") set("taxonomyItemId", taxonomy.id);
      var taxonomyName = textOf(taxonomy.path || taxonomy.fullName || taxonomy.fullPath || taxonomy.name);
      if (taxonomyName) set("taxonomyName", taxonomyName);
    } else if (typeof record.taxonomyItemName === "string") {
      set("taxonomyName", textOf(record.taxonomyItemName));
    }
    return found ? extra : undefined;
  }

  // 발주상품명을 보낼 칸 이름(상품 정보에 있는 칸)
  function purchaseNameKeyOf(detail) {
    if (isObject(detail)) {
      if ("purchaseProductName" in detail) return "purchaseProductName";
      if ("purchaseName" in detail) return "purchaseName";
    }
    return "purchaseProductName";
  }

  // DB센터 칸 하나 → 보낼 발주오라 칸들(extra = DB센터가 보낸 값, 발주오라 칸 이름). 보낼 값을 모르면 null. 인증은 보내지 않습니다.
  function extraBodyFor(field, extra, detail) {
    var e = isObject(extra) ? extra : {};
    var has = function (key) { return Object.prototype.hasOwnProperty.call(e, key); };
    var one = function (key, value) { var body = {}; body[key] = value; return body; };
    if (field === "soldOut") return typeof e.isSoldOut === "boolean" ? { isSoldOut: e.isSoldOut } : null;
    if (field === "visible") return typeof e.isVisible === "boolean" ? { isVisible: e.isVisible } : null;
    if (field === "taxable") return typeof e.isTaxable === "boolean" ? { isTaxable: e.isTaxable } : null;
    if (field === "content") return has("contentAmount") || has("contentCount") ? { contentAmount: e.contentAmount === undefined ? null : e.contentAmount, contentUnit: e.contentUnit || null, contentCount: e.contentCount === undefined ? null : e.contentCount, contentAmountBasis: e.contentBasis || null } : null;
    if (field === "shippingUnit") return has("shippingUnitType") || has("shippingUnitValue") ? { shippingUnitType: e.shippingUnitType || null, shippingUnitValue: e.shippingUnitValue === undefined ? null : e.shippingUnitValue } : null;
    if (field === "purchaseName") return has("purchaseName") ? one(purchaseNameKeyOf(detail), e.purchaseName) : null;
    // 발주단위를 지우면 기본값 1로 보냅니다.
    if (field === "purchaseQuantity") return has("purchaseQuantity") ? { purchaseQuantity: e.purchaseQuantity === null ? 1 : e.purchaseQuantity } : null;
    var simple = { origin: "originText", managementCode: "managementCode", barcode: "barcode", purchaseDeadline: "purchaseDeadline", summary: "description", shippingLocation: "shippingLocation", manufacturingDate: "manufacturingDate", expirationDate: "expirationDate", courier: "courier", tradeType: "tradeType" };
    var key = simple[field];
    return key && has(key) ? one(key, e[key]) : null;
  }

  // 보내기 전 발주오라 값과 같은지(빈 값끼리·숫자 모양 차이는 같게 봄)
  function sameExtraValue(live, wanted) {
    var blank = function (value) { return value === null || value === undefined || value === ""; };
    if (blank(live) && blank(wanted)) return true;
    if (blank(live) || blank(wanted)) return false;
    if (typeof wanted === "boolean" || typeof live === "boolean") return live === wanted;
    var liveNumber = Number(live);
    var wantedNumber = Number(wanted);
    if (typeof wanted === "number" && isFinite(liveNumber)) return Math.abs(liveNumber - wantedNumber) < 1e-6;
    // 시각("09:30:00" = "09:30")·날짜("2026-11-01T00:00:00Z" = "2026-11-01")는 발주오라가 돌려주는 모양이 달라도 같게 봅니다.
    var shape = function (value) {
      var text = String(value).replace(/\s+/g, " ").trim();
      var time = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(text);
      if (time) return ("0" + time[1]).slice(-2) + ":" + time[2];
      var iso = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}/.exec(text);
      return iso ? iso[1] : text;
    };
    return shape(live) === shape(wanted);
  }

  function normalizeProduct(record, context) {
    if (!isObject(record) || typeof record.id !== "string") return null;
    var code = firstString(record, CODE_KEYS);
    var snapshot = {
      id: record.id,
      kind: record.targetType === "bundle" || record.type === "bundle" || record.productType === "bundle" ? "bundle" : "product",
      code: code ? code.value : null,
      name: String(record.name || record.productName || "").replace(/\s+/g, " ").trim(),
      supplyPrice: toNumber(record.supplyPrice),
      consumerPrice: toNumber(record.consumerPrice !== undefined ? record.consumerPrice : record.retailPrice),
      purchaseCost: (function () { var cost = extractPurchaseCost(record); return cost === undefined ? null : cost; })(),
      imageUrls: extractImages(record).slice(0, 20),
      isVisible: typeof record.isVisible === "boolean" ? record.isVisible : null,
      isSoldOut: typeof record.isSoldOut === "boolean" ? record.isSoldOut : null,
      updatedAt: typeof record.updatedAt === "string" ? record.updatedAt : typeof record.createdAt === "string" ? record.createdAt : null
    };
    // 발주오라 등록일시(1.11.0): DB센터 상품 리스트 '발주오라 번호'(발주오라 상품 리스트처럼 등록일시 최신순)에 씁니다.
    if (typeof record.createdAt === "string" && record.createdAt) snapshot.createdAt = record.createdAt;
    // 과세 여부(1.7.0): 홈택스 세금계산서(과세)·계산서(면세) 나누기에 씀. 칸이 없으면 보내지 않음.
    if (typeof record.isTaxable === "boolean") snapshot.isTaxable = record.isTaxable;
    var categoryIds = extractCategoryIds(record);
    if (categoryIds !== undefined) snapshot.categoryIds = categoryIds;
    var groupPrice = extractGroupPrice(record, context && context.group, context && context.groupKeyword);
    if (groupPrice !== undefined) snapshot.groupPrice = groupPrice;
    // 매출배송정책(배송비 정책): sellShippingPolicyId(없으면 shippingPolicy.id). 칸이 아예 없으면 읽지 못함(보내지 않음)
    if ("sellShippingPolicyId" in record) snapshot.shippingPolicyId = typeof record.sellShippingPolicyId === "string" && record.sellShippingPolicyId ? record.sellShippingPolicyId : null;
    else if (isObject(record.shippingPolicy) && typeof record.shippingPolicy.id === "string") snapshot.shippingPolicyId = record.shippingPolicy.id;
    var extra = extractExtra(record);
    if (extra) snapshot.extra = extra;
    return snapshot;
  }

  // 발주오라 배송비 정책(GET merchant/shipping-policies): 유형 fixed·free·byPrice·byQuantity·byUnit, 구간 rules[{startRange, endRange, fee, unitType}].
  // 구간을 읽지 못했으면 rules는 null(정책 상세를 다시 읽음).
  function normalizeShippingPolicy(raw) {
    if (!isObject(raw) || typeof raw.id !== "string") return null;
    return {
      id: raw.id,
      code: typeof raw.code === "string" && raw.code ? raw.code : null,
      name: String(raw.name || "").replace(/\s+/g, " ").trim(),
      type: typeof raw.type === "string" ? raw.type : null,
      fixedFee: toNumber(raw.fixedFee),
      isConditionRepeat: raw.isConditionRepeat === true,
      isSameOrderFree: raw.isSameOrderFree === true,
      isJejuAndRemoteAdditionalFee: raw.isJejuAndRemoteAdditionalFee === true,
      jejuAdditionalFee: toNumber(raw.jejuAdditionalFee) || 0,
      remoteAdditionalFee: toNumber(raw.remoteAdditionalFee) || 0,
      rules: Array.isArray(raw.rules) ? raw.rules.filter(isObject).map(function (rule) {
        return { startRange: toNumber(rule.startRange), endRange: toNumber(rule.endRange), fee: toNumber(rule.fee) || 0, unitType: typeof rule.unitType === "string" ? rule.unitType : null };
      }) : null
    };
  }

  // 목록에서 읽은 값에 상세에서 읽은 값을 더합니다(상세에만 있는 카테고리·그룹 가격·상품코드).
  function mergeSnapshots(listSnapshot, detailSnapshot) {
    if (!detailSnapshot) return listSnapshot;
    var merged = Object.assign({}, listSnapshot);
    Object.keys(detailSnapshot).forEach(function (key) {
      var value = detailSnapshot[key];
      if (value === undefined) return;
      if (key === "imageUrls" && Array.isArray(value) && value.length === 0 && merged.imageUrls && merged.imageUrls.length) return;
      if ((key === "code" || key === "name") && !value && merged[key]) return;
      merged[key] = value;
    });
    return merged;
  }

  // ─── 판매·매출처(1.7.0, 2026-11-23 관리자 요청 "1차 개발") ─────────────────────
  // 발주오라 주문 목록 화면과 같은 API(GET orders/items, 커서 방식 meta.nextCursor)로 주문 상품 줄을 읽습니다
  // (발주오라 판매자·관리자 화면 공용 코드 확인: limit·rangeType·startDate·endDate·cursor, 항목 id·orderId·createdAt·quantity·
  //  csProcessedQuantity(취소·반품 처리 수량)·effectiveQuantity·supplyPrice·purchaseCost·salesShippingFee·purchaseShippingFee·
  //  productId·productName·supplierId·supplierName·sellerName·status). 받는 사람 이름·연락처는 읽어도 보내지 않습니다.
  function pickString(record, keys) {
    if (!isObject(record)) return null;
    var found = firstString(record, keys);
    return found ? found.value : null;
  }

  // 취소·반품·교환 요청(1.13.0, 2026-11-29 3차 관리자 신고 "DB센터 취소·반품 1,424,395 · 발주오라 −1,402,725"): 발주오라 주문 관리 화면이 CS 줄을
  // 만드는 칸 그대로 보냅니다(공개 화면 코드 6598 확인) — 종류 csType·상태(접수 received/완료 confirmed)·수량 csQuantity·접수 시각 ·
  // 금액 returnTotalSupplyPrice/returnTotalPurchaseCost · 배송비 환불 returnSales/PurchaseShippingFee · 회수비 collectionSales/PurchaseShippingFee.
  // DB센터가 발주오라와 같은 계산(취소 = 배송비 환불, 반품·교환 = 환불 − 회수비)으로 매출·매입 취소/반품을 맞춥니다. 사유·메모·사진은 보내지 않습니다.
  function csRequestsOf(record) {
    if (!Array.isArray(record.csRequests)) return null;
    return record.csRequests.filter(isObject).slice(0, 30).map(function (request) {
      return {
        type: (pickString(request, ["csType", "type"]) || "").toLowerCase() || null,
        status: (pickString(request, ["status"]) || "").toLowerCase() || null,
        quantity: Math.max(0, toNumber(request.csQuantity !== undefined ? request.csQuantity : request.quantity) || 0),
        at: pickString(request, ["createdAt"]),
        supply: toNumber(request.returnTotalSupplyPrice),
        purchase: toNumber(request.returnTotalPurchaseCost),
        salesShip: toNumber(request.returnSalesShippingFee),
        salesCollect: toNumber(request.collectionSalesShippingFee),
        purchaseShip: toNumber(request.returnPurchaseShippingFee),
        purchaseCollect: toNumber(request.collectionPurchaseShippingFee),
        // 1.13.1: 처리(완료)한 때 — 발주오라가 취소·반품 금액을 처리한 달에 넣는지 맞춰 봄
        confirmedAt: pickString(request, ["confirmedAt"])
      };
    });
  }

  // 발주 시각(1.17.0, 2026-12-01 관리자 요청 "발주일 기준으로 주 정산"): 발주오라 매입처관리대장은 '발주'를 발주한 때(발주일자·회계코드) 적어요.
  // 주문 상품 줄의 발주 시각 칸 이름은 발주오라 철자 그대로 purhcasedAt(운영 진단 structure.orderItem에서 확인 — 고쳐지면 purchasedAt).
  // 칸이 있으면 purchaseKnown(비어 있으면 아직 발주 전), 칸이 아예 없으면 DB센터는 예전처럼 주문일로 셉니다.
  var PURCHASE_TIME_KEYS = ["purhcasedAt", "purchasedAt"];
  function purchaseTimeOf(record) {
    var key = PURCHASE_TIME_KEYS.find(function (name) { return Object.prototype.hasOwnProperty.call(record, name); });
    if (!key) return { known: false, at: null };
    var value = record[key];
    return { known: true, at: typeof value === "string" && value.trim() && isFinite(Date.parse(value)) ? value.trim() : null };
  }

  function normalizeOrderItem(record) {
    if (!isObject(record)) return null;
    var id = pickString(record, ["id", "orderItemId", "itemId"]);
    if (!id) return null;
    var purchase = purchaseTimeOf(record);
    var product = isObject(record.product) ? record.product : {};
    var seller = isObject(record.seller) ? record.seller : isObject(record.sellerTarget) ? record.sellerTarget : {};
    var supplier = isObject(record.supplier) ? record.supplier : {};
    var order = isObject(record.order) ? record.order : {};
    var quantity = Math.max(0, toNumber(record.quantity) || 0);
    var processed = Math.max(0, toNumber(record.csProcessedQuantity) || 0);
    var effective = record.effectiveQuantity !== undefined && record.effectiveQuantity !== null ? toNumber(record.effectiveQuantity) : quantity - processed;
    var supplyPrice = toNumber(record.supplyPrice);
    if (supplyPrice === null) supplyPrice = toNumber(record.unitPrice !== undefined ? record.unitPrice : record.price);
    return {
      id: id,
      orderId: pickString(record, ["orderId"]) || pickString(order, ["id"]),
      orderedAt: pickString(record, ["orderedAt", "orderDate", "createdAt"]) || pickString(order, ["orderedAt", "createdAt"]),
      status: (pickString(record, ["status", "orderStatus"]) || pickString(order, ["status"]) || "").toLowerCase() || null,
      productId: pickString(record, ["productId"]) || pickString(product, ["id"]),
      productCode: pickString(record, ["productCode"]) || pickString(product, ["code"]),
      productName: (pickString(record, ["productName"]) || pickString(product, ["name"]) || "").replace(/\s+/g, " ").trim(),
      supplierId: pickString(record, ["supplierId"]) || pickString(supplier, ["id"]),
      supplierName: pickString(record, ["supplierName"]) || pickString(supplier, ["companyName", "name"]),
      sellerId: pickString(record, ["sellerId", "sellerTargetId"]) || pickString(seller, ["id"]),
      sellerName: pickString(record, ["sellerName", "sellerCompanyName"]) || pickString(seller, ["companyName", "name"]),
      quantity: quantity,
      netQuantity: Math.max(0, Math.min(quantity, effective === null ? quantity : effective)),
      supplyPrice: supplyPrice === null ? 0 : supplyPrice,
      purchaseCost: toNumber(record.purchaseCost),
      salesShippingFee: Math.max(0, toNumber(record.salesShippingFee) || 0),
      purchaseShippingFee: Math.max(0, toNumber(record.purchaseShippingFee) || 0),
      // 1.13.0: 주문(order)의 상태 — 발주오라 '최근 7일간 주문 현황'은 전량 취소된 상품 줄을 주문 상태로 셉니다
      orderStatus: (pickString(order, ["status", "orderStatus"]) || "").toLowerCase() || null,
      cs: csRequestsOf(record),
      // 1.17.0: 발주 시각(ISO) · 발주오라가 발주 시각 칸을 주는지(칸이 있는데 비어 있으면 아직 발주 전)
      purchasedAt: purchase.at,
      purchaseKnown: purchase.known
    };
  }

  // 1.17.0 진단(값 없음): 발주 시각 칸을 받은 줄 · 발주 시각이 있는 줄 · 발주 시각이 없는 줄의 상태별 수 · 발주일 기준으로 더 읽은 줄
  function purchaseStats(lines, extra) {
    var stats = { known: 0, withTime: 0, withoutTime: {}, extra: extra };
    lines.forEach(function (line) {
      if (!line.purchaseKnown) return;
      stats.known += 1;
      if (line.purchasedAt) stats.withTime += 1;
      else stats.withoutTime[line.status || "-"] = (stats.withoutTime[line.status || "-"] || 0) + 1;
    });
    return stats;
  }

  // 발주오라 매출처(셀러) 회원(GET merchant/sellers, 매출처 상세 화면과 같은 칸). 계좌·비밀번호·사업자등록증 파일·설정은 보내지 않습니다.
  function normalizeSeller(record, groupNames) {
    if (!isObject(record)) return null;
    var id = pickString(record, ["id"]);
    if (!id) return null;
    var group = isObject(record.group) ? record.group : isObject(record.sellerGroup) ? record.sellerGroup : {};
    var groupId = pickString(record, ["groupId"]) || pickString(group, ["id"]);
    return {
      id: id,
      companyName: pickString(record, ["companyName"]) || pickString(record, ["name", "username"]) || id,
      representativeName: pickString(record, ["representativeName", "ceoName"]),
      businessNumber: pickString(record, ["businessNumber", "businessRegistrationNumber"]),
      businessType: pickString(record, ["businessType"]),
      businessCategory: pickString(record, ["businessCategory", "businessItem"]),
      email: pickString(record, ["email"]),
      phone: pickString(record, ["phone", "phoneNumber"]),
      managerName: pickString(record, ["name", "managerName"]),
      zipCode: pickString(record, ["zipCode"]),
      address: pickString(record, ["address"]),
      addressDetail: pickString(record, ["addressDetail"]),
      groupId: groupId,
      groupName: pickString(group, ["name"]) || (groupId && groupNames && groupNames[groupId]) || null,
      status: pickString(record, ["status"]),
      orderAcceptType: pickString(record, ["orderAcceptType"]),
      username: pickString(record, ["username"]),
      lastLoginAt: pickString(record, ["lastLoginAt"]),
      joinedAt: pickString(record, ["createdAt"])
    };
  }

  // 발주오라 매입처(거래처 관리 > 매입처, GET merchant/suppliers — 1.10.0 운영 홈 '주문 동기화'): DB센터 공급사 관리에 없는 매입처를
  // 새로 등록하려고 이름·사업자 정보만 보냅니다(계좌·비밀번호·서류 파일은 보내지 않음). 쓰지 않는 매입처는 isActive false.
  function normalizeSupplier(record) {
    if (!isObject(record)) return null;
    var id = pickString(record, ["id"]);
    var name = pickString(record, ["companyName", "name", "supplierName"]);
    if (!id || !name) return null;
    var status = pickString(record, ["status"]);
    var active = typeof record.isActive === "boolean" ? record.isActive : status ? !/^(inactive|deleted|suspended|stopped|disabled|withdrawn)$/i.test(status) : null;
    var address = [pickString(record, ["address"]), pickString(record, ["addressDetail"])].filter(Boolean).join(" ");
    return {
      id: id,
      name: name,
      representativeName: pickString(record, ["representativeName", "ceoName"]),
      businessNumber: pickString(record, ["businessNumber", "businessRegistrationNumber"]),
      phone: pickString(record, ["phone", "phoneNumber", "tel"]),
      email: pickString(record, ["email"]),
      address: address || null,
      isActive: active
    };
  }

  // 목록에 세금계산서용 칸(사업자번호·대표자·주소)이 없으면 매출처 상세를 읽습니다.
  function sellerNeedsDetail(buyer) {
    return !buyer.businessNumber || !buyer.representativeName || !buyer.address;
  }

  function flattenCategories(tree) {
    var result = [];
    function walk(nodes, parent) {
      if (!Array.isArray(nodes)) return;
      nodes.forEach(function (node) {
        if (!isObject(node) || typeof node.id !== "string" || typeof node.name !== "string") return;
        var category = { id: node.id, name: node.name, parentId: parent ? parent.id : null, path: parent ? parent.path + " > " + node.name : node.name };
        result.push(category);
        walk(node.children, category);
      });
    }
    walk(Array.isArray(tree) ? tree : pickArray(tree), null);
    return result;
  }

  // ─── 발주오라 상품 카테고리 트리 맞추기(DB센터 → 발주오라, 2026-11-23) ───────────────────────────
  // 발주오라 상품 카테고리 화면 코드(page-3ad178912d96b35e.js) 확인 결과:
  //  - 읽기 GET merchant/categories/tree → [{ id, name, description, sortOrder, isVisible, children: [...] }]
  //  - 저장 POST merchant/categories/tree { categories: 트리 전체 } — 각 칸 { id(새 카테고리는 없음), name, description, sortOrder: 같은 단계 순서(0부터), isVisible, children }
  //    트리에 없는 카테고리는 지워집니다. 그래서 지금 트리를 그대로 두고 추가·이름 바꾸기만 더해 전체를 보냅니다(브랜드별 아래도 그대로).
  //  - 최대 3단계, 카테고리 이름은 트리 전체에서 겹치면 안 됩니다(앞뒤 공백·대소문자 무시).

  // 이모지·띄어쓰기를 뺀 이름(제외할 1차 카테고리 '브랜드별' 찾기)
  function plainName(name) {
    return String(name || "").replace(/[^\p{L}\p{N}]+/gu, "").toLowerCase();
  }

  function treeRootsOf(payload) {
    var value = unwrap(payload);
    if (Array.isArray(value)) return value;
    if (isObject(value) && Array.isArray(value.categories)) return value.categories;
    var list = pickArray(value);
    return list.length || Array.isArray(value) ? list : null;
  }

  // 모든 칸에 id·이름·children 목록이 있어야 저장할 수 있습니다(하나라도 다르면 바꾸지 않음).
  function treeShapeProblem(roots) {
    var problem = null;
    var seen = 0;
    (function walk(nodes, depth) {
      if (problem) return;
      if (!Array.isArray(nodes)) { problem = "children 목록 없음"; return; }
      nodes.forEach(function (node) {
        if (problem) return;
        seen += 1;
        if (!isObject(node) || typeof node.id !== "string" || !node.id) problem = "id 없는 카테고리";
        else if (typeof node.name !== "string") problem = "이름 없는 카테고리";
        else if (node.children !== undefined && node.children !== null && !Array.isArray(node.children)) problem = "children 형식 다름";
        else if (depth > 5) problem = "단계가 너무 깊음";
        else walk(node.children || [], depth + 1);
      });
    })(roots, 0);
    if (!problem && seen === 0) problem = "카테고리가 하나도 없음";
    return problem;
  }

  // 제외한 1차 카테고리(브랜드별) 아래 모든 카테고리 id
  function excludedTreeIds(flat, excludeNames) {
    var names = (excludeNames || []).map(plainName).filter(Boolean);
    var roots = {};
    flat.forEach(function (category) { if (category.parentId === null && names.indexOf(plainName(category.name)) >= 0) roots[category.id] = true; });
    var parentOf = {};
    flat.forEach(function (category) { parentOf[category.id] = category.parentId; });
    var result = {};
    flat.forEach(function (category) {
      var current = category.id;
      for (var depth = 0; current && depth < 10; depth += 1) {
        if (roots[current]) { result[category.id] = true; break; }
        current = parentOf[current];
      }
    });
    return result;
  }

  // 지금 트리에 추가·이름 바꾸기를 더한 저장용 트리를 만듭니다(원래 트리는 바꾸지 않음).
  function planTreeSave(roots, ops, excludeNames) {
    var draft = (function copy(nodes) {
      return nodes.map(function (node) {
        return { id: node.id, name: node.name, description: node.description === null ? undefined : node.description, isVisible: node.isVisible, children: copy(Array.isArray(node.children) ? node.children : []) };
      });
    })(roots);
    var index = {};
    (function walk(nodes, parent, depth) {
      nodes.forEach(function (node) { index[node.id] = { node: node, parent: parent, depth: depth }; walk(node.children, node, depth + 1); });
    })(draft, null, 0);
    var flat = flattenCategories(roots);
    var excluded = excludedTreeIds(flat, excludeNames);
    var names = function () {
      var list = [];
      (function walk(nodes) { nodes.forEach(function (node) { list.push({ node: node, key: String(node.name).trim().toLowerCase() }); walk(node.children); }); })(draft);
      return list;
    };
    var nameTaken = function (name, except) {
      var key = String(name).trim().toLowerCase();
      return names().some(function (entry) { return entry.node !== except && entry.key === key; });
    };
    var result = { draft: draft, changed: false, applied: [], skipped: [], pending: {}, linked: {} };
    var label = function (op) { return op.type === "rename" ? op.to : op.name; };
    var keyOf = function (op) { return op.type === "rename" ? "r:" + op.baljuoraId : op.ref; };
    var skip = function (op, reason) { result.skipped.push({ key: keyOf(op), name: label(op), reason: reason }); };
    (ops || []).forEach(function (op) {
      if (!isObject(op)) return;
      if (op.type === "rename") {
        var entry = index[op.baljuoraId];
        if (!entry) return skip(op, "발주오라에서 이 카테고리를 찾지 못했습니다(발주오라 상품 불러오기를 다시 해 주세요).");
        if (excluded[op.baljuoraId]) return skip(op, "브랜드별 아래 카테고리라 바꾸지 않았습니다.");
        var to = String(op.to || "").trim();
        if (!to) return skip(op, "새 이름이 비어 있습니다.");
        if (String(entry.node.name).trim() === to) { result.applied.push({ key: keyOf(op), type: "rename", name: to, already: true }); return; }
        if (nameTaken(to, entry.node)) return skip(op, "발주오라에 같은 이름의 카테고리가 이미 있어 바꾸지 않았습니다(발주오라는 카테고리 이름이 겹치면 안 됩니다).");
        entry.node.name = to;
        result.changed = true;
        result.applied.push({ key: keyOf(op), type: "rename", name: to, from: op.from, baljuoraId: op.baljuoraId });
        return;
      }
      if (op.type !== "add") return;
      var name = String(op.name || "").trim();
      if (!name) return skip(op, "이름이 비어 있습니다.");
      var siblings;
      if (op.parentBaljuoraId) {
        var parent = index[op.parentBaljuoraId];
        if (!parent) return skip(op, "발주오라에서 1차 카테고리를 찾지 못했습니다(발주오라 상품 불러오기를 다시 해 주세요).");
        if (excluded[op.parentBaljuoraId]) return skip(op, "브랜드별 아래에는 추가하지 않습니다.");
        if (parent.depth >= 2) return skip(op, "발주오라 카테고리는 3단계까지만 만들 수 있습니다.");
        siblings = parent.node.children;
      } else if (op.parentRef) {
        var pendingParent = result.pending[op.parentRef];
        if (!pendingParent) return skip(op, "1차 카테고리를 먼저 만들지 못해 추가하지 않았습니다.");
        siblings = pendingParent.children;
      } else {
        siblings = draft;
      }
      var same = siblings.filter(function (node) { return String(node.name).trim().toLowerCase() === name.toLowerCase() || plainName(node.name) === plainName(name); })[0];
      if (same) {
        // 발주오라에 이미 같은 이름이 있으면 새로 만들지 않고 연결만 합니다.
        result.pending[op.ref] = same;
        if (same.id) result.linked[op.ref] = same.id;
        result.applied.push({ key: op.ref, type: "add", name: same.name, linked: true });
        return;
      }
      if (nameTaken(name, null)) return skip(op, "발주오라 다른 곳에 같은 이름의 카테고리가 있어 추가하지 않았습니다(발주오라는 카테고리 이름이 겹치면 안 됩니다).");
      var node = { name: name, description: "", isVisible: true, children: [], ref: op.ref };
      if (siblings === draft) {
        // 새 1차 카테고리는 제외한 카테고리(브랜드별) 앞에 넣어 브랜드별이 맨 뒤에 그대로 있게 합니다.
        var at = draft.findIndex(function (item) { return item.id && excluded[item.id]; });
        if (at < 0) draft.push(node); else draft.splice(at, 0, node);
      } else {
        siblings.push(node);
      }
      result.pending[op.ref] = node;
      result.changed = true;
      result.applied.push({ key: op.ref, type: "add", name: name });
    });
    return result;
  }

  // 발주오라 상품 카테고리 화면의 저장(prepareForSave)과 같은 모양: sortOrder = 같은 단계 순서, 새 카테고리는 id 없음
  function treeSaveBody(nodes) {
    return nodes.map(function (node, index) {
      return { id: node.id || undefined, name: node.name, description: node.description, sortOrder: index, isVisible: node.isVisible, children: treeSaveBody(node.children || []) };
    });
  }

  // 저장 뒤 다시 읽은 트리 확인: 원래 카테고리가 모두 있는지, 바꾼 이름·새 카테고리가 보이는지(새 카테고리 id를 찾음)
  function verifyTreeSave(beforeRoots, afterRoots, saved) {
    var after = flattenCategories(afterRoots);
    var byId = {};
    after.forEach(function (category) { byId[category.id] = category; });
    var missing = flattenCategories(beforeRoots).filter(function (category) { return !byId[category.id]; });
    var created = {};
    var failed = [];
    saved.applied.forEach(function (entry) {
      if (entry.type === "rename" && !entry.already) {
        var now = byId[entry.baljuoraId];
        if (!now || String(now.name).trim() !== entry.name) failed.push({ key: entry.key, name: entry.name, reason: "저장 뒤 다시 읽은 이름이 바뀌지 않았습니다." });
      }
      if (entry.type === "add") {
        var node = saved.pending[entry.key];
        if (node && node.id) { created[entry.key] = node.id; return; }
        var parent = null;
        Object.keys(saved.pending).forEach(function (ref) { if (saved.pending[ref] && (saved.pending[ref].children || []).indexOf(node) >= 0) parent = saved.pending[ref]; });
        var parentId = parent ? parent.id || created[parent.ref] || null : null;
        if (!parentId) {
          (function find(nodes) { nodes.forEach(function (item) { if ((item.children || []).indexOf(node) >= 0) parentId = item.id || created[item.ref] || null; find(item.children || []); }); })(saved.draft);
        }
        var match = after.filter(function (category) { return String(category.name).trim() === entry.name && (category.parentId || null) === (parentId || null); })[0];
        if (match) created[entry.key] = match.id;
        else failed.push({ key: entry.key, name: entry.name, reason: "저장 뒤 다시 읽은 발주오라 카테고리에서 찾지 못했습니다." });
      }
    });
    return { missing: missing, created: created, failed: failed, categories: after };
  }

  // 발주오라 응답의 칸 이름·형식만 남깁니다(값은 남기지 않음).
  function structureOf(value, depth) {
    var level = depth || 0;
    if (Array.isArray(value)) return value.length === 0 ? "array(0)" : ["array", structureOf(value[0], level + 1)];
    if (isObject(value)) {
      if (level > 3) return "object";
      var shape = {};
      Object.keys(value).slice(0, 140).forEach(function (key) { shape[key] = structureOf(value[key], level + 1); });
      return shape;
    }
    return value === null ? "null" : typeof value;
  }

  function messagesOf(error) {
    var data = error && error.data;
    var messages = [];
    var push = function (value) {
      if (typeof value === "string") messages.push(value);
      else if (Array.isArray(value)) value.forEach(push);
      else if (isObject(value)) Object.keys(value).forEach(function (key) { push(value[key]); });
    };
    if (data) {
      push(data.message);
      push(data.errors);
      push(data.details);
    }
    if (messages.length === 0 && error && error.message) messages.push(error.message);
    return messages;
  }

  function forbiddenProperties(messages) {
    var names = [];
    messages.forEach(function (message) {
      var match = /property\s+([A-Za-z0-9_.]+)\s+should not exist/i.exec(message);
      if (match) names.push(match[1].split(".")[0]);
    });
    return names;
  }

  // 목록 안쪽 칸 오류("prices.0.property sellShippingPolicyId should not exist") → [{ parent: "prices", key: "sellShippingPolicyId" }]
  function nestedForbidden(messages) {
    var list = [];
    messages.forEach(function (message) {
      var match = /([A-Za-z][A-Za-z0-9_]*)\.\d+\.property\s+([A-Za-z0-9_]+)\s+should not exist/i.exec(message);
      if (match) list.push({ parent: match[1], key: match[2] });
    });
    return list;
  }

  function missingProperties(messages) {
    var names = [];
    messages.forEach(function (message) {
      var match = /^([A-Za-z][A-Za-z0-9_]*)\s+(should not be empty|must be|must not be|is required|should not be null)/i.exec(String(message).trim());
      if (match) names.push(match[1]);
    });
    return names;
  }

  // 발주오라는 칸 검사 오류를 한글로 돌려줍니다(예: "상품명은 문자열이어야 합니다."). 문구 속 칸 이름으로 어느 칸인지 찾습니다.
  var KOREAN_FIELD_LABELS = [["상품명", "name"], ["상품코드", "code"], ["카테고리", "categoryIds"], ["이미지", "imageUrls"], ["과세", "isTaxable"], ["매입원가", "purchaseCost"], ["소비자가", "consumerPrice"], ["공급가", "supplyPrice"]];

  function koreanFieldsOf(messages) {
    var names = [];
    messages.forEach(function (message) {
      var text = String(message);
      if (!/(이어야|필수|입력|선택해|비어|없습니다|해야|올바르지)/.test(text)) return;
      KOREAN_FIELD_LABELS.some(function (pair) {
        if (text.indexOf(pair[0]) < 0) return false;
        if (names.indexOf(pair[1]) < 0) names.push(pair[1]);
        return true;
      });
    });
    return names;
  }

  function describeError(error) {
    if (!error) return "알 수 없는 오류";
    if (error.name === "SyncError") return error.message;
    var messages = messagesOf(error);
    var status = error.status ? "발주오라 응답 " + error.status + (error.path ? " (" + error.path + ")" : "") + ": " : "";
    return (status + messages.join(" / ")).slice(0, 600) || "알 수 없는 오류";
  }

  // 상세 정보를 다시 보낼 때: 읽기 전용 칸을 빼고, {id,...} 객체는 "<이름>Id"로 바꿉니다.
  function writable(value) {
    if (Array.isArray(value)) return value.map(writable);
    if (!isObject(value)) return value;
    var result = {};
    Object.keys(value).forEach(function (key) {
      if (READ_ONLY_KEYS.indexOf(key) >= 0) return;
      var item = value[key];
      if (isObject(item) && typeof item.id === "string") {
        if (!((key + "Id") in value)) result[key + "Id"] = item.id;
        return;
      }
      result[key] = writable(item);
    });
    return result;
  }

  function firstId(values) {
    for (var index = 0; index < values.length; index += 1) {
      var value = values[index];
      if (typeof value === "string" && value) return value;
      if (isObject(value) && typeof value.id === "string" && value.id) return value.id;
    }
    return null;
  }

  // 개별공급가(매출처/그룹별 공급가) 저장 모양 — 2026-11-23 발주오라 상품 수정 화면 코드 확인:
  // 화면은 PUT products/:id 에 바뀐 칸만 보내고, 개별공급가는 sellerProductPrices 목록 전체
  // [{ targetType: "group" | "seller", targetId, shippingPolicyId?, supplyPrice }]로 보냅니다.
  // (PUT products/:id/pricing 에 prices 목록을 보내면 발주오라가 오류 없이 무시합니다 — 운영 약과 18:31, 공급가만 바뀜.)
  // 목록에서 빠진 줄은 지워질 수 있으므로 지금 줄을 모두 그대로 옮기고 황금농부 줄만 바꿉니다(없으면 추가).
  // 대상(id)·공급가를 모르는 줄이 하나라도 있으면 다른 매출처 값이 바뀔 수 있어 보내지 않습니다(null).
  function buildSellerProductPrices(detail, group, keyword, price) {
    if (!isObject(detail) || !Array.isArray(detail.prices)) return null;
    var list = [];
    var found = false;
    for (var index = 0; index < detail.prices.length; index += 1) {
      var entry = detail.prices[index];
      var info = groupEntryInfo(entry);
      if (!info || !info.kind) return null;
      var targetId = firstId([entry.targetId, entry.sellerGroupId, entry.sellerId, entry.sellerGroup, entry.seller, entry.target]);
      var supply = toNumber(entry.supplyPrice);
      if (!targetId || supply === null || supply < 0) return null;
      var row = { targetType: info.kind === "seller" ? "seller" : "group", targetId: targetId, supplyPrice: supply };
      var shipping = firstId([entry.shippingPolicyId, entry.shippingPolicy]);
      if (shipping) row.shippingPolicyId = shipping;
      if (matchesGroup(info, group, keyword)) {
        row.supplyPrice = price;
        found = true;
      }
      list.push(row);
    }
    if (!found) {
      if (!group || !group.id) return null;
      list.push({ targetType: "group", targetId: group.id, supplyPrice: price });
    }
    return list;
  }

  // ─── 발주오라 화면 코드에서 저장 방식 찾기 ─────────────────────────────────────
  // 매출처별 개별공급가(수강생 단가 = '황금농부' 그룹 공급가)는 상품 정보(GET products/:id)에 들어 있지 않습니다(2026-11-23 운영 확인).
  // 발주오라 상품 수정 화면이 그 값을 어떻게 읽고 저장하는지 알 수 있게, 그 화면의 공개 코드(js)에서 관련 부분만 잘라 기술 정보로 보냅니다.
  // 화면 코드만 보내고 상품 값·로그인 정보는 보내지 않습니다.
  var DISCOVERY_ANCHORS = ["개별공급가", "매출처별", "매출처/그룹", "노출/숨김", "매입원가", "sellerGroup", "SellerGroup", "productSuppliers", "purchasePrice", "pricing", "getProductsById", "productDisplays", "supplyPrice"];

  function chunkPathsOf(text) {
    var found = String(text || "").match(/static\/chunks\/[^"'\s\\,\]]+?\.js/g) || [];
    return found.filter(function (path, index) { return found.indexOf(path) === index; });
  }

  // 코드에서 표시 단어 앞뒤 radius 글자를 잘라 냅니다(겹치는 부분은 하나로 합침). 단어 순서가 앞일수록 먼저 담습니다.
  function codeSnippets(code, anchors, radius, perAnchor) {
    var text = String(code || "");
    var windows = [];
    anchors.forEach(function (anchor, rank) {
      var from = 0;
      for (var count = 0; count < perAnchor; count += 1) {
        var at = text.indexOf(anchor, from);
        if (at < 0) break;
        windows.push({ start: Math.max(0, at - radius), end: Math.min(text.length, at + anchor.length + radius), anchor: anchor, rank: rank });
        from = at + anchor.length + radius;
      }
    });
    windows.sort(function (a, b) { return a.start - b.start; });
    var merged = [];
    windows.forEach(function (slot) {
      var last = merged[merged.length - 1];
      if (last && slot.start <= last.end) {
        last.end = Math.max(last.end, slot.end);
        if (slot.rank < last.rank) { last.rank = slot.rank; last.anchor = slot.anchor; }
      } else {
        merged.push({ start: slot.start, end: slot.end, anchor: slot.anchor, rank: slot.rank });
      }
    });
    merged.sort(function (a, b) { return a.rank - b.rank || a.start - b.start; });
    return merged.map(function (slot) { return { anchor: slot.anchor, at: slot.start, text: text.slice(slot.start, slot.end) }; });
  }

  // 매입원가(2026-11-24 운영 확인): 가격 저장(PUT products/:id/pricing)에 purchaseCost를 넣으면 발주오라가 오류 없이 버려 매입원가가 그대로였습니다.
  // 발주오라 매입원가는 매입처 줄(productSuppliers)에 있어, 발주오라 상품 수정 화면처럼 매입처 목록 전체
  // productSuppliers [{ supplierId, shippingPolicyId, purchaseCost, materialCost, isDefault }]를 PUT products/:id 로 보냅니다.
  // 기본 매입처 줄의 매입원가만 바꾸고 다른 매입처 줄(매입처·매입배송정책·매입원가·부자재가)은 그대로 둡니다.
  // 매입처·매입원가·매입배송정책을 알 수 없는 줄이 있거나 기본 매입처를 못 찾으면 null(다른 매입처 값 보호를 위해 보내지 않음).
  function buildProductSuppliers(detail, cost) {
    if (!isObject(detail) || !Array.isArray(detail.productSuppliers)) return null;
    var rows = detail.productSuppliers.filter(isObject);
    if (rows.length === 0) return null;
    var defaults = rows.filter(function (row) { return row.isDefault === true || row.isMain === true || row.default === true; });
    var main = defaults.length === 1 ? defaults[0] : rows.length === 1 ? rows[0] : null;
    if (!main) return null;
    var list = [];
    for (var index = 0; index < rows.length; index += 1) {
      var row = rows[index];
      var supplierId = typeof row.supplierId === "string" && row.supplierId ? row.supplierId : isObject(row.supplier) && typeof row.supplier.id === "string" && row.supplier.id ? row.supplier.id : null;
      if (!supplierId) return null;
      var current = toNumber(row.purchaseCost !== undefined ? row.purchaseCost : row.purchasePrice);
      if (row !== main && (current === null || current < 0)) return null;
      var material = toNumber(row.materialCost);
      var entry = { supplierId: supplierId, purchaseCost: row === main ? cost : current, materialCost: material !== null && material >= 0 ? material : 0, isDefault: row === main };
      // 매입배송정책: 줄에 정책 칸이 아예 없으면(include 없이 읽음 등) 정책을 모르는 것이라, 빼고 보내면 발주오라 매입배송정책이
      // 지워질 수 있어 보내지 않습니다. 정책 칸이 null이면 정책 없는 줄(발주오라 화면도 shippingPolicyId 없이 보냄).
      if (!("shippingPolicy" in row) && !("shippingPolicyId" in row)) return null;
      var policyId = typeof row.shippingPolicyId === "string" && row.shippingPolicyId ? row.shippingPolicyId : isObject(row.shippingPolicy) && typeof row.shippingPolicy.id === "string" && row.shippingPolicy.id ? row.shippingPolicy.id : null;
      if (policyId) entry.shippingPolicyId = policyId;
      list.push(entry);
    }
    return list;
  }

  // 매입처 이름 비교(1.8.0): 띄어쓰기·기호·(주)·㈜·주식회사·(유)·유한회사는 빼고 비교합니다("봄날 농원(주)" = "봄날농원").
  function supplierNameKey(value) {
    return String(value || "").toLowerCase().replace(/\(주\)|㈜|주식회사|\(유\)|유한회사/g, "").replace(/[^0-9a-z가-힣]/g, "");
  }

  // 매입처관리대장 줄(1.19.0): 날짜(일자 칸 → 회계 코드 안 날짜 → 만든 시각, 서버가 한국 날짜로 바꿈)·구분·매입·지급·잔액·회계 코드만 보냅니다.
  var LEDGER_DATE_FIELDS = ["date", "ledgerDate", "transactionDate", "accountingDate", "settlementDate", "tradeDate", "occurredAt", "purchasedAt", "orderDate"];
  function ledgerDateOf(record) {
    var explicit = pickString(record, LEDGER_DATE_FIELDS);
    if (explicit) return explicit;
    var code = pickString(record, ["accountingCode", "code"]);
    var match = code ? code.match(/(20\d{2})[-./]?([01]\d)[-./]?([0-3]\d)/) : null;
    if (match && Number(match[2]) >= 1 && Number(match[2]) <= 12 && Number(match[3]) >= 1 && Number(match[3]) <= 31) return match[1] + "-" + match[2] + "-" + match[3];
    return pickString(record, ["createdAt", "created_at", "updatedAt"]);
  }

  function normalizeLedgerItem(record) {
    if (!isObject(record)) return null;
    return {
      date: ledgerDateOf(record),
      type: pickString(record, ["typeString", "type", "typeName", "category"]) || "",
      purchase: toNumber(record.purchaseAmount !== undefined ? record.purchaseAmount : record.purchase),
      payment: toNumber(record.paymentAmount !== undefined ? record.paymentAmount : record.payment),
      balance: toNumber(record.outstandingBond !== undefined ? record.outstandingBond : record.balance),
      code: pickString(record, ["accountingCode", "code"])
    };
  }

  // 정산 매입처 목록(merchant/settlements/suppliers) 한 줄에서 발주오라 매입처 id·이름·움직임(0이 아닌 금액·건수)을 꺼냅니다.
  var SETTLEMENT_ACTIVITY_FIELDS = ["purchaseAmount", "totalPurchaseAmount", "paymentAmount", "totalPaymentAmount", "purchase", "payment", "amount", "totalAmount", "count", "totalCount", "outstandingBond"];
  function settlementSupplierOf(record) {
    if (!isObject(record)) return null;
    var nested = isObject(record.supplier) ? record.supplier : null;
    var id = pickString(record, ["supplierId"]) || (nested ? pickString(nested, ["id"]) : null) || pickString(record, ["id"]);
    var name = pickString(record, ["supplierName", "companyName", "name"]) || (nested ? pickString(nested, ["companyName", "name"]) : null);
    if (!id) return null;
    var known = SETTLEMENT_ACTIVITY_FIELDS.filter(function (key) { return key in record; });
    var active = known.length === 0 ? null : known.some(function (key) { var value = toNumber(record[key]); return value !== null && value !== 0; });
    return { id: id, name: name, active: active };
  }

  // 정산 매출처 목록(merchant/settlements/sellers, 1.23.0) 한 줄 → 매출처 id·상호·사업자번호(숫자)와 금액 칸만(매입처 쪽과 같은 모양:
  // salesAmount·csAmount·voucherAmount·salesTotal·totalPaymentAmount — 칸 이름이 다르면 비슷한 이름을 찾고, 못 찾으면 null).
  function settlementSellerRowOf(record) {
    if (!isObject(record)) return null;
    var nested = isObject(record.seller) ? record.seller : null;
    var id = pickString(record, ["sellerId"]) || (nested ? pickString(nested, ["id"]) : null) || pickString(record, ["id"]);
    if (!id) return null;
    function amount(keys) {
      for (var index = 0; index < keys.length; index += 1) {
        if (keys[index] in record) {
          var value = toNumber(record[keys[index]]);
          if (value !== null) return value;
        }
      }
      return null;
    }
    var business = pickString(record, ["businessNumber"]) || (nested ? pickString(nested, ["businessNumber"]) : null);
    return {
      id: id,
      name: pickString(record, ["companyName", "sellerName", "name"]) || (nested ? pickString(nested, ["companyName", "name"]) : null) || "",
      businessNumber: business ? String(business).replace(/\D/g, "").slice(0, 13) : null,
      sales: amount(["salesAmount", "saleAmount", "sellAmount", "orderAmount", "totalSalesAmount"]),
      cs: amount(["csAmount", "salesCsAmount", "cancelAmount", "returnAmount"]),
      voucher: amount(["voucherAmount", "salesVoucherAmount"]),
      total: amount(["salesTotal", "saleTotal", "salesTotalAmount", "totalSales"]),
      payment: amount(["totalPaymentAmount", "totalDepositAmount", "depositAmount", "totalCollectionAmount", "paymentAmount", "receivedAmount"])
    };
  }

  // 달(YYYY-MM)의 마지막 날 · 기간을 달마다 나누기(1.23.0)
  function monthLastDay(month) {
    var year = Number(month.slice(0, 4));
    var value = Number(month.slice(5, 7));
    var day = new Date(Date.UTC(year, value, 0)).getUTCDate();
    return month + "-" + (day < 10 ? "0" + day : String(day));
  }
  function monthChunks(start, end) {
    var chunks = [];
    var month = start.slice(0, 7);
    for (var guard = 0; guard < 36 && month <= end.slice(0, 7); guard += 1) {
      var from = month === start.slice(0, 7) ? start : month + "-01";
      var last = monthLastDay(month);
      chunks.push({ start: from, end: last < end ? last : end });
      var year = Number(month.slice(0, 4));
      var value = Number(month.slice(5, 7));
      month = value === 12 ? (year + 1) + "-01" : year + "-" + (value + 1 < 10 ? "0" + (value + 1) : String(value + 1));
    }
    return chunks;
  }

  // 상품명 비교(1.9.2): 발주오라는 상품명이 같은 상품의 신규 등록을 거절합니다("이미 존재하는 상품 명 입니다: …").
  // 발주오라가 받아 줄 이름을 막지 않게 앞뒤 공백만 빼고 그대로 비교합니다.
  function productNameKey(value) {
    return typeof value === "string" ? value.trim() : "";
  }

  // 같은 이름 상품이 있어 신규 등록을 하지 않을 때 알릴 말(existing = { id, code } 또는 null)
  function duplicateNameMessage(item, existing) {
    var name = item && item.values && item.values.name ? item.values.name : item && item.name ? item.name : "";
    var where = existing && existing.code ? "(발주오라 상품코드 " + existing.code + ")" : "";
    return "발주오라에 이름이 같은 상품 '" + name + "'" + where + "이 이미 있어 새로 등록하지 않았습니다(발주오라는 상품명이 같은 상품을 새로 받지 않아요). " +
      "같은 상품이면 발주오라에서 그 상품의 상품코드를 DB센터 상품코드(" + (item && item.code ? item.code : "없음") + ")로 바꾼 뒤 '발주오라 상품 불러오기(비교)'를 다시 하면 연결돼요. " +
      "다른 상품이면 DB센터 상품명을 조금 다르게 바꿔 주세요.";
  }

  // 발주오라 상품의 기본 매입처 이름: 매입처 목록(productSuppliers)의 기본 줄(없으면 하나뿐인 줄) → 상품의 매입처 칸. 못 읽으면 null.
  function defaultSupplierName(record) {
    if (!isObject(record)) return null;
    if (Array.isArray(record.productSuppliers)) {
      var rows = record.productSuppliers.filter(isObject);
      var main = rows.find(function (row) { return row.isDefault === true || row.isMain === true || row.default === true; }) || (rows.length === 1 ? rows[0] : null);
      var name = main ? pickString(main, ["supplierName", "supplierCompanyName"]) || pickString(main.supplier, ["companyName", "name"]) : null;
      if (name) return name;
    }
    return pickString(record, ["supplierName"]) || pickString(record.supplier, ["companyName", "name"]);
  }

  function categoryKeyOf(detail) {
    if (Array.isArray(detail.categoryIds)) return "categoryIds";
    return "categoryId";
  }

  function buildCreateBody(template, item) {
    var body = writable(template);
    ["code", "productCode", "name", "imageUrls", "images", "thumbnailUrl", "isSoldOut", "categories", "productCategories", "category"].forEach(function (key) { delete body[key]; });
    groupArrayKeys(body).forEach(function (key) { delete body[key]; });
    var codeKey = firstString(template, CODE_KEYS);
    if (item.code) body[codeKey ? codeKey.key : "code"] = item.code;
    body.name = item.values.name;
    body.supplyPrice = item.values.supplyPrice;
    if ("consumerPrice" in template || item.values.consumerPrice !== null) body.consumerPrice = item.values.consumerPrice;
    // 신규 등록은 설정 복사용 상품의 매입처 줄을 그대로 복사하므로, 그 기본 매입처 줄의 매입원가를 DB센터 원가로 바꿉니다.
    if (item.values.purchaseCost !== null) {
      var suppliers = buildProductSuppliers(template, item.values.purchaseCost);
      if (suppliers) {
        body.productSuppliers = suppliers;
        delete body.purchaseCost;
      } else {
        body.purchaseCost = item.values.purchaseCost;
      }
    }
    if ("isTaxable" in template) body.isTaxable = Boolean(item.values.isTaxable);
    if ("isVisible" in template) body.isVisible = true;
    var exactCreate = exactCategoryIds(item);
    if (exactCreate && exactCreate.length > 0) body[categoryKeyOf(template)] = categoryKeyOf(template) === "categoryIds" ? exactCreate : exactCreate[0];
    else if (item.values.categoryId) body[categoryKeyOf(template)] = categoryKeyOf(template) === "categoryIds" ? [item.values.categoryId] : item.values.categoryId;
    // 상품 정보 칸(1.9.0): 상품마다 다른 칸은 복사한 상품 값을 지우고 DB센터 값(있으면)을 넣습니다. 판매 상태(품절·도매몰 노출)도 DB센터 값으로.
    var extra = isObject(item.values.extra) ? item.values.extra : null;
    if (extra) {
      PRODUCT_SPECIFIC_KEYS.forEach(function (key) { delete body[key]; });
      (item.fields || []).forEach(function (field) {
        if (EXTRA_FIELDS.indexOf(field) < 0) return;
        var part = extraBodyFor(field, extra, template);
        if (part) Object.keys(part).forEach(function (key) { body[key] = part[key]; });
      });
      if (typeof extra.taxonomyItemId === "string" && extra.taxonomyItemId) body.taxonomyItemId = extra.taxonomyItemId;
    }
    return body;
  }

  // 발주오라 상품 이미지 조건(JPG·PNG, 1MB 이하)에 맞는지. 형식 이름은 소문자·"image/jpg" → "image/jpeg"로 맞춥니다.
  function productImageType(type) {
    var value = String(type || "").split(";")[0].trim().toLowerCase();
    return value === "image/jpg" ? "image/jpeg" : value;
  }

  function fitsProductImage(blob) {
    return Boolean(blob) && blob.size >= 1 && blob.size <= PRODUCT_IMAGE.maxBytes && PRODUCT_IMAGE.types.indexOf(productImageType(blob.type)) >= 0;
  }

  // 발주오라가 다른 칸을 꼭 달라고 할 때(예: "상품명은 문자열이어야 합니다.") 채울 지금 값(값은 바뀌지 않음).
  function currentProductValues(detail, keys) {
    var values = {};
    (keys || ["name", "code", "supplyPrice", "categoryIds", "imageUrls"]).forEach(function (key) { if (detail[key] !== undefined && detail[key] !== null) values[key] = detail[key]; });
    return values;
  }

  // 이 창(브라우저)에서 이미지를 JPG로 바꿔 maxBytes 이하로 줄입니다(긴 변 최대 2000px부터 시작해 화질·크기를 차례로 낮춤).
  // 투명한 부분은 흰 배경으로 채웁니다. DB센터에서 받은 파일(blob)이라 다른 사이트 이미지 제한(캔버스 오염)이 없습니다.
  function makeImageConverter(win) {
    return async function (blob, maxBytes) {
      var bitmap = null;
      var objectUrl = null;
      try {
        var source = null;
        var width = 0;
        var height = 0;
        if (typeof win.createImageBitmap === "function") {
          try { bitmap = await win.createImageBitmap(blob); } catch { bitmap = null; }
        }
        if (bitmap) {
          source = bitmap;
          width = bitmap.width;
          height = bitmap.height;
        } else {
          objectUrl = win.URL.createObjectURL(blob);
          source = await new Promise(function (resolve, reject) {
            var image = new win.Image();
            // 1.20.0: 이미지가 끝내 열리지 않아도(onload·onerror 둘 다 안 옴) 작업이 멈추지 않게 30초까지만 기다립니다.
            var timer = setTimeout(function () { reject(SyncError("DB센터 이미지를 30초 안에 열지 못했습니다. JPG·PNG 이미지로 다시 올려 주세요.")); }, 30000);
            image.onload = function () { clearTimeout(timer); resolve(image); };
            image.onerror = function () { clearTimeout(timer); reject(SyncError("DB센터 이미지를 열지 못했습니다. JPG·PNG 이미지로 다시 올려 주세요.")); };
            image.src = objectUrl;
          });
          width = source.naturalWidth || source.width;
          height = source.naturalHeight || source.height;
        }
        if (!width || !height) throw SyncError("DB센터 이미지 크기를 읽지 못했습니다. 이미지를 다시 올려 주세요.");
        var toJpeg = function (canvas, quality) {
          // 1.20.0: 브라우저가 결과를 끝내 주지 않으면 30초 뒤 '못 만듦'(null)으로 넘어갑니다.
          return new Promise(function (resolve) {
            var timer = setTimeout(function () { resolve(null); }, 30000);
            canvas.toBlob(function (result) { clearTimeout(timer); resolve(result); }, "image/jpeg", quality);
          });
        };
        var scale = Math.min(1, PRODUCT_IMAGE.maxSide / Math.max(width, height));
        for (var round = 0; round < 6; round += 1) {
          var canvas = win.document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(width * scale));
          canvas.height = Math.max(1, Math.round(height * scale));
          var context = canvas.getContext("2d");
          if (!context) throw SyncError("이 브라우저에서 이미지를 줄이지 못했습니다. JPG 1MB 이하 이미지로 다시 올려 주세요.");
          context.fillStyle = "#ffffff";
          context.fillRect(0, 0, canvas.width, canvas.height);
          context.drawImage(source, 0, 0, canvas.width, canvas.height);
          var qualities = [0.9, 0.8, 0.7];
          for (var step = 0; step < qualities.length; step += 1) {
            var output = await toJpeg(canvas, qualities[step]);
            if (output && output.size >= 1 && output.size <= maxBytes) return output;
          }
          scale *= 0.7;
        }
        throw SyncError("이미지를 1MB 이하로 줄이지 못했습니다. 더 작은 이미지로 다시 올려 주세요.");
      } finally {
        if (bitmap && typeof bitmap.close === "function") bitmap.close();
        if (objectUrl) win.URL.revokeObjectURL(objectUrl);
      }
    };
  }

  // 상품 카테고리 ids 가운데 하나라도 받을 카테고리(accept)이거나 그 아래 카테고리면 맞습니다(서버 categoryMatches와 같은 규칙,
  // 예: 연결 카테고리 "🥕 농산"이면 발주오라 "🥕 농산 > 배추류" 상품도 맞음). flat = flattenCategories 결과(parentId).
  function categoryCovers(categoryIds, accept, flat) {
    if (!Array.isArray(categoryIds) || !Array.isArray(accept) || accept.length === 0) return false;
    var parentOf = {};
    (flat || []).forEach(function (category) { parentOf[category.id] = category.parentId; });
    return categoryIds.some(function (id) {
      var current = id;
      for (var depth = 0; current && depth < 10; depth += 1) {
        if (accept.indexOf(current) >= 0) return true;
        current = parentOf[current];
      }
      return false;
    });
  }

  // 카테고리 묶음 비교(1.14.0, 2026-11-30 함께 넣은 카테고리): 보낼 카테고리(desired)마다 상품에 그 카테고리나 그 아래가 있고,
  // 상품 카테고리마다 보낼 카테고리이거나 그 아래면 맞습니다(서버 categorySetMatches와 같은 규칙 — 브랜드별 카테고리까지 똑같이).
  function categorySetCovers(categoryIds, desired, flat) {
    if (!Array.isArray(categoryIds) || !Array.isArray(desired)) return false;
    if (desired.length === 0) return categoryIds.length === 0;
    var parentOf = {};
    (flat || []).forEach(function (category) { parentOf[category.id] = category.parentId; });
    var sameOrUnder = function (id, ancestor) {
      var current = id;
      for (var depth = 0; current && depth < 10; depth += 1) {
        if (current === ancestor) return true;
        current = parentOf[current];
      }
      return false;
    };
    return desired.every(function (wanted) { return categoryIds.some(function (id) { return sameOrUnder(id, wanted); }); })
      && categoryIds.every(function (id) { return desired.some(function (wanted) { return sameOrUnder(id, wanted); }); });
  }

  // 서버가 카테고리 묶음 그대로 보내라고 한 상품(1.14.0 categoryExact)이면 그 묶음, 아니면 null(예전처럼 대표 카테고리 하나 + 브랜드별 유지)
  function exactCategoryIds(item) {
    if (!item || !item.values || item.values.categoryExact !== true || !Array.isArray(item.values.categoryIds)) return null;
    var list = [];
    item.values.categoryIds.forEach(function (value) { if (typeof value === "string" && value && list.indexOf(value) < 0) list.push(value); });
    return list;
  }

  // 오류 문구용 카테고리 이름(경로). 트리에 없으면 id 앞 8자, 비었으면 "없음".
  function categoryLabel(ids, flat) {
    var list = (Array.isArray(ids) ? ids : [ids]).filter(function (id) { return typeof id === "string" && id; });
    if (list.length === 0) return "없음";
    return list.map(function (id) {
      var found = (flat || []).find(function (category) { return category.id === id; });
      return found ? found.path : id.slice(0, 8);
    }).join(", ");
  }

  function expectedValue(field, values) {
    if (field === "shippingPolicy") return values.baljuoraShippingPolicyId === undefined ? undefined : values.baljuoraShippingPolicyId;
    if (field === "supplyPrice") return values.supplyPrice;
    if (field === "consumerPrice") return values.consumerPrice;
    if (field === "purchaseCost") return values.purchaseCost;
    if (field === "groupPrice") return values.groupPrice;
    if (field === "name") return values.name;
    return undefined;
  }

  // 보낸 칸이 발주오라에 실제로 저장됐는지 다시 읽어 확인합니다.
  // checks.image = { before: 보내기 전 첫 이미지, sent: 올려서 넣은 이미지 } — 저장 뒤 첫 이미지가 그대로면 반영 안 됨으로 봅니다.
  function verifyApplied(result, item, snapshot, checks) {
    var still = [];
    var imageCheck = checks && checks.image;
    (result.applied || []).forEach(function (field) {
      var expected = expectedValue(field, item.values);
      var actual = field === "name" ? snapshot.name : field === "shippingPolicy" ? snapshot.shippingPolicyId : snapshot[field];
      if (field === "image") {
        var first = Array.isArray(snapshot.imageUrls) ? snapshot.imageUrls[0] || null : undefined;
        if (imageCheck && first !== undefined && first !== imageCheck.sent && (first === null || first === imageCheck.before)) {
          result.skipped.push({ field: field, reason: "발주오라 대표 이미지가 바뀌지 않았습니다(저장 뒤 다시 읽은 값 기준)." });
          return;
        }
      } else if (field === "category") {
        // checks.category = { accept: 받을 카테고리(보낸 카테고리 + DB센터 카테고리와 연결된 발주오라 카테고리), flat: 발주오라 카테고리 트리 }
        var categoryCheck = checks && checks.category;
        var exactWanted = categoryCheck ? (categoryCheck.exact ? categoryCheck.accept : null) : exactCategoryIds(item);
        var accept = categoryCheck ? categoryCheck.accept : exactWanted || (item.values.categoryId ? [item.values.categoryId] : []);
        var flat = categoryCheck ? categoryCheck.flat : [];
        var categoryOk = exactWanted ? categorySetCovers(snapshot.categoryIds, exactWanted, flat) : categoryCovers(snapshot.categoryIds, accept, flat);
        if (snapshot.categoryIds !== undefined && accept.length > 0 && !categoryOk) {
          result.skipped.push({ field: field, reason: "발주오라에 저장된 카테고리가 다릅니다(보낸 카테고리: " + categoryLabel(exactWanted || accept[0], flat) + " · 저장 뒤 다시 읽은 카테고리: " + categoryLabel(snapshot.categoryIds, flat) + "). 발주오라 상품 수정 화면에서 카테고리를 확인해 주세요." });
          return;
        }
      } else if (field === "groupPrice" && (actual === undefined || (actual === null && (expected === snapshot.supplyPrice || expected === item.values.supplyPrice)))) {
        // 그룹 가격을 다시 읽을 수 없거나, 황금농부 줄이 없고 수강생 단가 = 공급가(그룹도 공급가로 삼)면 맞는 것으로 봅니다.
      } else if (expected !== undefined && actual !== undefined && String(expected === null ? "" : expected) !== String(actual === null ? "" : actual)) {
        result.skipped.push({ field: field, reason: "보낸 값(" + expected + ")과 발주오라에 저장된 값(" + actual + ")이 다릅니다." });
        return;
      }
      still.push(field);
    });
    result.applied = still;
  }

  // ─── 묶음상품(1.16.0, 2026-11-30 관리자 요청 "DB센터에서 묶은 옵션 묶음을 발주오라에도 똑같은 묶음상품으로 — 카테고리·상품명·상품 선택·
  // 상품이미지까지만, 상세페이지·간략설명은 발주오라에서 직접") ─────────────────────────────────────────────────────────────
  // 발주오라 화면 코드(공개 js, 2026-11-30 확인): 목록 GET merchant/bundle-products · 상세 GET merchant/bundle-products/:id/with-relations ·
  // 등록 POST merchant/bundle-products · 수정 PATCH merchant/bundle-products/:id · 삭제 DELETE merchant/bundle-products/:id,
  // 등록 화면의 '상품선택'은 고른 상품 목록(isExposed: true, "협력사페이지에 아래 순서대로 노출됩니다"). 등록 화면 자체는 로그인해야 열려
  // 저장 본문 모양을 미리 볼 수 없었습니다 — 처음 보낼 때 일부러 거절되는 확인 요청(모르는 칸 __doogoProbe가 있어 발주오라가 아무것도 만들지 않음)의
  // 오류 문구로 받는 칸을 알아내고(learnBundleShape), 저장한 뒤 다시 읽어 이름·상품 구성이 그대로인지 확인합니다. 새로 만든 묶음에 상품이
  // 들어가지 않았으면 그 묶음을 바로 지우고 실패로 알립니다(발주오라 화면 코드 조각은 기술 정보로 남겨 다음에 고침).
  // 1.17.1(2026-12-01 운영 확인 — '전체 동기화' 확인 요청의 오류 문구·저장 실패 응답·상세 응답 칸): 저장 칸은 name(상품명, 1자 이상) ·
  // productIds(발주오라 상품 id 목록, 1개 이상 — 보낸 순서대로 items[].sortOrder) · categoryIds(카테고리 id 목록) · imageUrls(이미지 주소 목록,
  // 5개까지·겹치면 안 됨)입니다. 발주오라 묶음상품은 모르는 칸을 오류 없이 버리고(확인 요청의 __doogoProbe에도 "should not exist"가 없음) 오류 문구가
  // 한글이라("올바른 상품 ID가 아닙니다." · "상품 ID 목록은 배열이어야 합니다." …) 칸 이름이 나오지 않아, 1.16.0은 첫 후보 products 칸으로 보냈고
  // 발주오라가 그 칸을 버려 "productIds must contain at least 1 elements"로 거절했습니다. 이제 확인 요청이 모르는 칸을 알려 주지 않으면 이 저장 칸을
  // 그대로 씁니다(BUNDLE_SAVE_SHAPE). 상세 응답은 items[{id(줄), product{id…}, sortOrder}] · categories[{id(줄), bundleProductId, categoryId}] · imageUrls.
  var BUNDLE_SAVE_SHAPE = { nameKey: "name", productKey: "productIds", categoryKey: "categoryIds", imageKey: "imageUrls" };
  // 한글 오류 문구 → 칸(진단에 남겨 저장 칸이 그대로인지 봄)
  var BUNDLE_KOREAN_FIELDS = [[/묶음상품명/, "name"], [/카테고리\s*ID/i, "categoryIds"], [/상품\s*ID/i, "productIds"], [/이미지/, "imageUrls"]];
  var BUNDLE_PATH = "merchant/bundle-products";
  var BUNDLE_RELATION_KEYS = ["products", "items", "bundleItems", "bundleProducts", "productItems", "bundleProductItems", "productList", "children"];
  var BUNDLE_NAME_KEYS = ["name", "title", "bundleName"];
  var BUNDLE_PRODUCT_KEYS = ["products", "items", "bundleItems", "bundleProducts", "productItems", "productIds"];
  var BUNDLE_CATEGORY_KEYS = ["categoryIds", "categoryId"];
  var BUNDLE_IMAGE_KEYS = ["imageUrls", "imageUrl", "thumbnailUrl", "mainImageUrl", "image"];
  var BUNDLE_ORDER_KEYS = ["sortOrder", "displayOrder", "order", "position"];

  // 서버 bundleNameKey와 같은 규칙(발주오라 목록은 "[본] 설향 딸기 (4개)"처럼 상품 수를 붙여 보여 줌)
  function bundleNameKey(name) {
    var text = String(name == null ? "" : name);
    if (typeof text.normalize === "function") text = text.normalize("NFC");
    return text.replace(/\(\s*\d+\s*개\s*\)\s*$/, "").replace(/\s+/g, "").toLowerCase();
  }

  function sameIdSet(first, second) {
    var a = {};
    var b = {};
    (first || []).forEach(function (id) { a[id] = true; });
    (second || []).forEach(function (id) { b[id] = true; });
    var keysA = Object.keys(a);
    return keysA.length === Object.keys(b).length && keysA.every(function (id) { return b[id]; });
  }

  // 상세 응답이 { bundleProduct: {...}, products: [...] }처럼 나뉘어 오면 하나로 합칩니다.
  function bundleRecordOf(payload) {
    if (!isObject(payload)) return null;
    if (typeof payload.id === "string") return payload;
    var inner = isObject(payload.bundleProduct) ? payload.bundleProduct : isObject(payload.bundle) ? payload.bundle : null;
    if (!inner || typeof inner.id !== "string") return null;
    var merged = Object.assign({}, inner);
    BUNDLE_RELATION_KEYS.concat(["productIds"]).forEach(function (key) { if (!(key in merged) && Array.isArray(payload[key])) merged[key] = payload[key]; });
    return merged;
  }

  // 묶음에 든 상품(발주오라 순서대로): 줄마다 productId → product.id → id(상품 그대로인 줄), 순서 칸이 있으면 그 순서
  function bundleRelationOf(record) {
    if (!isObject(record)) return null;
    for (var index = 0; index < BUNDLE_RELATION_KEYS.length; index += 1) {
      var key = BUNDLE_RELATION_KEYS[index];
      var list = record[key];
      if (!Array.isArray(list)) continue;
      var rows = [];
      var firstRow = null;
      list.forEach(function (entry, position) {
        var id = null;
        var order = null;
        if (typeof entry === "string") id = entry;
        else if (isObject(entry)) {
          if (!firstRow) firstRow = entry;
          id = typeof entry.productId === "string" ? entry.productId : isObject(entry.product) && typeof entry.product.id === "string" ? entry.product.id : typeof entry.id === "string" ? entry.id : null;
          for (var orderIndex = 0; orderIndex < BUNDLE_ORDER_KEYS.length && order === null; orderIndex += 1) order = toNumber(entry[BUNDLE_ORDER_KEYS[orderIndex]]);
        }
        if (id) rows.push({ id: id, order: order, position: position });
      });
      if (rows.some(function (row) { return row.order !== null; })) {
        rows.sort(function (a, b) { return (a.order === null ? Infinity : a.order) - (b.order === null ? Infinity : b.order) || a.position - b.position; });
      }
      var ids = [];
      rows.forEach(function (row) { if (ids.indexOf(row.id) < 0) ids.push(row.id); });
      return { key: key, ids: ids, objects: Boolean(firstRow), firstRow: firstRow };
    }
    if (Array.isArray(record.productIds)) return { key: "productIds", ids: record.productIds.filter(function (id) { return typeof id === "string" && id; }), objects: false, firstRow: null };
    return null;
  }

  function normalizeBundle(record) {
    if (!isObject(record) || typeof record.id !== "string") return null;
    var relation = bundleRelationOf(record);
    var images = extractImages(record);
    var snapshot = {
      id: record.id,
      name: String(record.name || record.title || record.bundleName || "").replace(/\s+/g, " ").trim(),
      imageUrl: images[0] || (typeof record.image === "string" && record.image ? record.image : null),
      isVisible: typeof record.isVisible === "boolean" ? record.isVisible : null
    };
    var categoryIds = extractCategoryIds(record);
    if (categoryIds !== undefined) snapshot.categoryIds = categoryIds;
    if (relation) snapshot.productIds = relation.ids.slice(0, 300);
    var count = toNumber(record.productCount !== undefined ? record.productCount : record.itemCount !== undefined ? record.itemCount : record.productsCount);
    if (count === null && isObject(record._count)) count = toNumber(record._count.products !== undefined ? record._count.products : record._count.items);
    if (count !== null) snapshot.productCount = count;
    if (typeof record.createdAt === "string") snapshot.createdAt = record.createdAt;
    if (typeof record.updatedAt === "string") snapshot.updatedAt = record.updatedAt;
    return snapshot;
  }

  // 읽은 묶음 상세에서 쓰는 칸 이름(확인 요청이 답을 주지 않을 때 대신 씀)
  function bundleReadShape(record) {
    if (!isObject(record)) return null;
    var relation = bundleRelationOf(record);
    var row = relation && relation.firstRow;
    var orderKey = null;
    if (row) BUNDLE_ORDER_KEYS.forEach(function (key) { if (!orderKey && key in row) orderKey = key; });
    var imageKey = Array.isArray(record.imageUrls) ? "imageUrls" : null;
    ["imageUrl", "thumbnailUrl", "mainImageUrl"].forEach(function (key) { if (!imageKey && key in record) imageKey = key; });
    return {
      relationKey: relation ? relation.key : null,
      form: relation ? (relation.objects ? "objects" : "ids") : null,
      idKey: row ? ("productId" in row ? "productId" : "id") : null,
      exposedKey: row && "isExposed" in row ? "isExposed" : null,
      orderKey: orderKey,
      imageKey: imageKey,
      categoryKey: Array.isArray(record.categoryIds) ? "categoryIds" : "categoryId" in record ? "categoryId" : null
    };
  }

  // 확인 요청 본문: 받을 만한 칸 이름을 모두 넣되 값은 일부러 틀리게(빈 이름·숫자) + 모르는 칸 __doogoProbe → 발주오라는 무엇도 만들지 않고
  // "property X should not exist"(받지 않는 칸) · "products.0.property id should not exist"(줄 안 받지 않는 칸) · "each value in productIds …"(id 목록)를 돌려줍니다.
  function bundleProbeBody() {
    var body = { __doogoProbe: true };
    BUNDLE_NAME_KEYS.forEach(function (key) { body[key] = ""; });
    BUNDLE_CATEGORY_KEYS.concat(BUNDLE_IMAGE_KEYS).forEach(function (key) { body[key] = 0; });
    BUNDLE_PRODUCT_KEYS.forEach(function (key) { body[key] = [{ productId: 0, id: 0, isExposed: "x", sortOrder: "x", displayOrder: "x", order: "x", position: "x", __doogoProbe: 1 }]; });
    return body;
  }

  function analyzeBundleProbe(messages) {
    var out = { forbidden: [], nestedForbidden: {}, nestedMentioned: {}, eachValue: {}, mentioned: {}, korean: {}, messages: [] };
    (messages || []).forEach(function (message) {
      var text = String(message).trim();
      if (out.messages.length < 40) out.messages.push(text.slice(0, 160));
      BUNDLE_KOREAN_FIELDS.some(function (entry) { if (entry[0].test(text)) { out.korean[entry[1]] = true; return true; } return false; });
      var top = /^property\s+([A-Za-z0-9_]+)\s+should not exist/i.exec(text);
      if (top) { out.forbidden.push(top[1]); return; }
      var nested = /^([A-Za-z][A-Za-z0-9_]*)\.\d+\.property\s+([A-Za-z0-9_]+)\s+should not exist/i.exec(text);
      if (nested) {
        (out.nestedForbidden[nested[1]] = out.nestedForbidden[nested[1]] || []).push(nested[2]);
        out.nestedMentioned[nested[1]] = true;
        return;
      }
      var nestedField = /^([A-Za-z][A-Za-z0-9_]*)\.\d+\.([A-Za-z0-9_]+)\s/.exec(text);
      if (nestedField) { out.nestedMentioned[nestedField[1]] = true; return; }
      var each = /^each value in\s+([A-Za-z0-9_]+)\s/i.exec(text);
      if (each) { out.eachValue[each[1]] = true; return; }
      var nestedObject = /^nested property\s+([A-Za-z0-9_]+)\s+must be either object or array/i.exec(text);
      if (nestedObject) { out.nestedMentioned[nestedObject[1]] = true; return; }
      var field = /^([A-Za-z][A-Za-z0-9_]*)\s+(should not be empty|must be|must not be|is required|should not be null|must contain)/i.exec(text);
      if (field) out.mentioned[field[1]] = true;
    });
    return out;
  }

  // 보낼 칸 이름 정하기: 확인 요청이 모르는 칸(__doogoProbe)을 "property X should not exist"로 알려 주는 발주오라면 그 오류 문구로 받는 칸을 고르고,
  // 그렇지 않으면(지금 발주오라 — 모르는 칸을 버리고 한글 문구, 확인 요청이 실패했거나 받아들여진 경우도) 확인된 저장 칸(BUNDLE_SAVE_SHAPE) 그대로.
  // 읽은 묶음 상세(read)의 칸(items 줄 객체)은 저장 칸이 아니라 쓰지 않습니다(진단에만 남김).
  function decideBundleShape(probe, read, sentKeys) {
    var sent = sentKeys || [];
    var info = probe && Array.isArray(probe.forbidden) ? probe : null;
    if (!info || info.forbidden.indexOf("__doogoProbe") < 0) {
      return {
        nameKey: BUNDLE_SAVE_SHAPE.nameKey,
        products: { key: BUNDLE_SAVE_SHAPE.productKey, form: "ids", idKey: null, exposedKey: null, orderKey: null },
        category: { key: BUNDLE_SAVE_SHAPE.categoryKey, array: true },
        image: { key: BUNDLE_SAVE_SHAPE.imageKey, array: true },
        required: [],
        source: "confirmed",
        mentioned: info && info.korean ? Object.keys(info.korean) : []
      };
    }
    var exists = function (key) { return Boolean(info) && sent.indexOf(key) >= 0 && info.forbidden.indexOf(key) < 0; };
    var shape = { nameKey: "name", products: null, category: null, image: null, required: [], source: info ? "probe" : read ? "read" : "default" };
    if (info) {
      BUNDLE_NAME_KEYS.some(function (key) { if (exists(key)) { shape.nameKey = key; return true; } return false; });
      var productKeys = BUNDLE_PRODUCT_KEYS.filter(exists);
      productKeys.sort(function (a, b) { return Number(Boolean(info.eachValue[b] || info.nestedMentioned[b])) - Number(Boolean(info.eachValue[a] || info.nestedMentioned[a])); });
      var productKey = productKeys[0];
      if (productKey) {
        var form = info.eachValue[productKey] || productKey === "productIds" ? "ids" : info.nestedMentioned[productKey] ? "objects" : read && read.relationKey === productKey && read.form ? read.form : "objects";
        var products = { key: productKey, form: form, idKey: null, exposedKey: null, orderKey: null };
        if (form === "objects") {
          if (info.nestedMentioned[productKey]) {
            var blocked = info.nestedForbidden[productKey] || [];
            var allowed = function (key) { return blocked.indexOf(key) < 0; };
            products.idKey = allowed("productId") ? "productId" : allowed("id") ? "id" : "productId";
            products.exposedKey = allowed("isExposed") ? "isExposed" : null;
            BUNDLE_ORDER_KEYS.some(function (key) { if (allowed(key)) { products.orderKey = key; return true; } return false; });
          } else {
            products.idKey = read && read.idKey ? read.idKey : "productId";
            products.exposedKey = read && read.exposedKey ? read.exposedKey : "isExposed";
            products.orderKey = read && read.orderKey ? read.orderKey : null;
          }
        }
        shape.products = products;
      }
      BUNDLE_CATEGORY_KEYS.some(function (key) { if (exists(key)) { shape.category = { key: key, array: key === "categoryIds" }; return true; } return false; });
      BUNDLE_IMAGE_KEYS.some(function (key) { if (exists(key)) { shape.image = { key: key, array: key === "imageUrls" }; return true; } return false; });
      shape.required = Object.keys(info.mentioned).filter(function (key) { return sent.indexOf(key) < 0; }).slice(0, 10);
    }
    if (!shape.products && read && read.relationKey) {
      shape.products = { key: read.relationKey, form: read.form || "objects", idKey: read.idKey || "productId", exposedKey: read.exposedKey || (read.form === "ids" ? null : "isExposed"), orderKey: read.orderKey || null };
    }
    if (!shape.products) shape.products = { key: "products", form: "objects", idKey: "productId", exposedKey: "isExposed", orderKey: null };
    if (!info) {
      if (!shape.category && read && read.categoryKey) shape.category = { key: read.categoryKey, array: read.categoryKey === "categoryIds" };
      if (!shape.image && read && read.imageKey) shape.image = { key: read.imageKey, array: read.imageKey === "imageUrls" };
      if (!read) {
        shape.category = { key: "categoryIds", array: true };
        shape.image = { key: "imageUrls", array: true };
      }
    }
    return shape;
  }

  // 보낼 본문: 새로 등록 = 이름·상품(DB센터 옵션 순서, 노출)·카테고리·이미지, 고치기 = 바뀐 칸만. 상세페이지·간략설명은 넣지 않습니다.
  function buildBundleBody(shape, item, ids, categoryIds, image) {
    var body = {};
    var create = item.action === "create";
    if (create || item.sendName) body[shape.nameKey || "name"] = item.name;
    if (create || item.sendProducts) {
      var products = shape.products || { key: "products", form: "objects", idKey: "productId", exposedKey: "isExposed", orderKey: null };
      body[products.key] = products.form === "ids" ? ids.slice() : ids.map(function (id, index) {
        var row = {};
        row[products.idKey || "productId"] = id;
        if (products.exposedKey) row[products.exposedKey] = true;
        if (products.orderKey) row[products.orderKey] = index;
        return row;
      });
    }
    if (Array.isArray(categoryIds) && categoryIds.length > 0 && shape.category) body[shape.category.key] = shape.category.array ? categoryIds.slice() : categoryIds[0];
    if (typeof image === "string" && image && shape.image) body[shape.image.key] = shape.image.array ? [image] : image;
    return body;
  }

  // ─── 실행 ─────────────────────────────────────────────────────────────────

  function createRunner(env) {
    // gapMs·nextAt: 요청 간격 조절(floorMs: 429를 받은 뒤 한동안 지킬 간격, cooldownUntil: 429 뒤 모든 요청이 함께 쉬는 시각),
    // writes: 지금까지 보낸 저장 요청 수, writesById: 발주오라 상품별 저장 요청 수(상품을 함께 보내도 그 상품에 저장했는지 알 수 있게),
    // throttled: 429로 쉰 횟수, stats: 요청 수·응답 시간·쉰 시간(진단 정보, 값·토큰 없음)
    var state = {
      token: null, structure: {}, endpoints: {}, errors: [],
      gapMs: REQUEST_GAP_MIN_MS, floorMs: REQUEST_GAP_MIN_MS, nextAt: 0, cooldownUntil: 0, lastThrottleAt: -Infinity,
      writes: 0, writesById: {}, throttled: 0, onThrottle: null, refreshing: null,
      stats: { requests: 0, totalMs: 0, maxMs: 0, pausedMs: 0, resultPosts: 0, resultRetries: 0, rateHeaders: {} }
    };
    var testHooks = scope.__DOOGO_SYNC_TEST__ || null;
    var sleep = env.sleep || (testHooks && testHooks.sleep) || function (ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); };
    var clock = env.now || (testHooks && testHooks.now) || function () { return Date.now(); };

    // 429로 쉬는 동안 패널·DB센터 진행 칸에 알립니다(current = { done, total, label }, 기록 줄은 1분에 한 번만).
    function watchThrottle(report, current) {
      var lastLogAt = -Infinity;
      state.onThrottle = function (waitMs, attempt) {
        report.progress(current.done, current.total, "발주오라가 '요청이 너무 많다'고 해 " + Math.round(waitMs / 1000) + "초 쉬었다가 이어서 보내요(" + attempt + "번째)" + (current.label ? " · " + current.label : "") + "…");
        var now = clock();
        if (now - lastLogAt > 60000) {
          lastLogAt = now;
          report.log("⏸ 발주오라 요청 제한(429): 잠시 쉬었다가 이어서 보냅니다. 창을 닫지 말고 기다려 주세요.", false);
        }
      };
    }

    // 요청 사이 간격(state.gapMs)을 지킵니다. 동시에 여러 요청(상세 5개씩·상품 3개씩)을 보내도 차례로 간격을 두고,
    // 기다리는 동안 다른 요청이 429를 받아 모두 쉬기로 했으면(cooldownUntil) 그 뒤로 다시 줄을 섭니다.
    async function pace() {
      var now = clock();
      var at = Math.max(now, state.nextAt, state.cooldownUntil);
      state.nextAt = at + state.gapMs;
      if (at > now) await sleep(at - now);
      if (state.cooldownUntil > at && state.cooldownUntil > clock()) return pace();
    }

    function note(path, status) {
      state.endpoints[path] = status;
    }

    // 발주오라 응답에 요청 제한 머리글(X-RateLimit-* 등)이 보이면 이름만 기록합니다(다음 속도 조절에 쓰려고, 값 없음).
    function noteRateHeaders(response) {
      try {
        if (!response.headers || typeof response.headers.forEach !== "function") return;
        response.headers.forEach(function (_value, name) {
          var key = String(name).toLowerCase();
          if (key.indexOf("ratelimit") >= 0 || key === "retry-after") state.stats.rateHeaders[key] = true;
        });
      } catch { /* 진단만 */ }
    }

    async function refreshToken() {
      var work = async function () {
        var response = await env.fetch(new URL("/api/auth/refresh", env.consoleOrigin).toString(), { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include" });
        note("console:/api/auth/refresh", response.status);
        if (!response.ok) throw SyncError("발주오라 관리자에 로그인되어 있지 않습니다. 이 창에서 로그인한 뒤 책갈피를 다시 눌러 주세요.");
        var json = await response.json().catch(function () { return null; });
        var token = json && (json.accessToken || (json.data && json.data.accessToken));
        if (!token) throw SyncError("발주오라 로그인 정보를 읽지 못했습니다. 새로고침 후 다시 눌러 주세요.");
        return token;
      };
      // 발주오라 화면과 같은 잠금 이름을 써서 화면의 토큰 갱신과 겹치지 않게 합니다.
      // 1.20.0: 화면이 잠금을 오래 쥐고 있으면(화면의 토큰 갱신이 끝나지 않음) 20초만 기다리고 멈춥니다 — 예전에는 끝없이 기다려
      // 이 창이 '작업 중'으로 남고 DB센터 작업은 '기다리는 중'으로 계속 돌았습니다. 잠금을 받은 뒤의 요청은 요청 시간 제한을 따릅니다.
      if (env.locks && env.locks.request) {
        var Controller = typeof AbortController === "function" ? AbortController : null;
        if (!Controller) return env.locks.request("baljuora-token-refresh", work);
        var controller = new Controller();
        var waitMs = env.lockTimeoutMs || TIMEOUT_MS.login;
        var timer = setTimeout(function () { try { controller.abort(); } catch { /* 무시 */ } }, waitMs);
        try {
          return await env.locks.request("baljuora-token-refresh", { signal: controller.signal }, function () {
            clearTimeout(timer);
            return work();
          });
        } catch (error) {
          if (error && error.name === "AbortError") throw SyncError("발주오라 화면이 로그인 정보를 새로 받는 중이라 " + Math.round(waitMs / 1000) + "초를 기다렸는데 끝나지 않았어요. 발주오라 창을 새로 고친 뒤 동기화 버튼(또는 책갈피)을 다시 눌러 주세요.");
          throw error;
        } finally {
          clearTimeout(timer);
        }
      }
      return work();
    }

    // 여러 요청이 함께 로그인 만료(401)를 받아도 로그인 정보는 한 번만 새로 받습니다.
    function renewToken() {
      if (!state.refreshing) {
        state.refreshing = refreshToken().then(function (token) {
          state.token = token;
          state.refreshing = null;
          return token;
        }, function (error) {
          state.refreshing = null;
          throw error;
        });
      }
      return state.refreshing;
    }

    function writeKeyOf(path) {
      var match = /^\/?products\/([^/?#]+)/.exec(path);
      if (!match) return null;
      try { return decodeURIComponent(match[1]); } catch { return match[1]; }
    }

    async function api(method, path, body, options) {
      var opts = options || {};
      if (!state.token) await renewToken();
      var url = new URL(path.replace(/^\//, ""), env.apiBase);
      if (opts.params) Object.keys(opts.params).forEach(function (key) { if (opts.params[key] !== undefined && opts.params[key] !== null) url.searchParams.set(key, String(opts.params[key])); });
      var payload;
      if (body !== undefined) payload = JSON.stringify(body);
      await pace();
      var usedToken = state.token;
      var headers = { Authorization: "Bearer " + usedToken };
      if (payload !== undefined) headers["Content-Type"] = "application/json";
      if (method !== "GET") {
        state.writes += 1;
        var writeKey = writeKeyOf(path);
        if (writeKey) state.writesById[writeKey] = (state.writesById[writeKey] || 0) + 1;
      }
      var sentAt = clock();
      var response;
      try {
        response = await env.fetch(url.toString(), { method: method, headers: headers, body: payload });
      } catch (networkError) {
        // 1.20.0: 연결이 끊기거나 응답이 시간 안에 오지 않으면 읽기(GET)만 2·5초 뒤 두 번까지 다시 보냅니다
        // (저장 요청은 발주오라에 두 번 저장될 수 있어 다시 보내지 않고 그 상품만 실패로 알림).
        var networkAttempt = opts.networkAttempt || 0;
        if (method === "GET" && !(networkError && networkError.abandoned) && networkAttempt < 2) {
          await sleep(networkAttempt === 0 ? 2000 : 5000);
          return api(method, path, body, Object.assign({}, opts, { networkAttempt: networkAttempt + 1 }));
        }
        throw networkError;
      }
      var tookMs = Math.max(0, clock() - sentAt);
      state.stats.requests += 1;
      state.stats.totalMs += tookMs;
      if (tookMs > state.stats.maxMs) state.stats.maxMs = tookMs;
      noteRateHeaders(response);
      note(method + " " + path.replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, ":id"), response.status);
      if (response.status === 401 && !opts.retried) {
        // 다른 요청이 그사이 새 로그인 정보를 받았으면 그것으로 다시 보냅니다.
        if (state.token === usedToken) await renewToken();
        return api(method, path, body, Object.assign({}, opts, { retried: true }));
      }
      // 429 요청이 너무 많음: 모든 요청이 함께 쉬었다가(점점 길게, 최대 8번·약 2분 50초) 같은 요청을 다시 보냅니다.
      // 처음 막혔을 때의 간격보다 조금 넓은 간격(floorMs)을 한동안 지켜 다시 막히지 않게 하고, 성공할 때마다 조금씩 좁힙니다.
      if (response.status === 429) {
        var attempt = opts.throttleAttempt || 0;
        if (attempt < THROTTLE_WAITS_MS.length) {
          state.throttled += 1;
          var now = clock();
          // 1분 넘게 막히지 않다가 새로 막혔으면 그때 간격보다 30% 넓은 간격을 바닥으로 삼습니다(같은 때 거듭 막혀도 바닥은 한 번만 정함).
          if (now - state.lastThrottleAt > 60000) state.floorMs = Math.min(REQUEST_GAP_MAX_MS, Math.max(REQUEST_GAP_MIN_MS, Math.round(state.gapMs * 1.3)));
          state.lastThrottleAt = now;
          // 이미 함께 쉬는 중에 다른 요청도 막힌 것이면(상품 3개를 함께 보냄) 간격을 거듭 늘리지 않습니다.
          if (now >= state.cooldownUntil) state.gapMs = Math.min(REQUEST_GAP_MAX_MS, Math.max(state.gapMs * 2, 400));
          var waitMs = THROTTLE_WAITS_MS[attempt];
          // 발주오라가 기다릴 시간(Retry-After, 초)을 알려 주고 읽을 수 있으면 그만큼(최대 1분) 기다립니다.
          var retryAfter = Number(response.headers.get("retry-after"));
          if (isFinite(retryAfter) && retryAfter > 0) waitMs = Math.min(60000, Math.max(waitMs, retryAfter * 1000));
          var until = now + waitMs;
          if (until > state.cooldownUntil) {
            state.stats.pausedMs += until - Math.max(now, state.cooldownUntil);
            state.cooldownUntil = until;
          }
          if (typeof state.onThrottle === "function") {
            try { state.onThrottle(waitMs, attempt + 1); } catch { /* 표시는 실패해도 계속 */ }
          }
          await sleep(waitMs);
          return api(method, path, body, Object.assign({}, opts, { throttleAttempt: attempt + 1 }));
        }
      } else if (response.ok) {
        if (state.gapMs > state.floorMs) state.gapMs = Math.max(state.floorMs, Math.round(state.gapMs * 0.9));
        if (state.floorMs > REQUEST_GAP_MIN_MS) {
          state.floorMs -= 1;
          if (state.gapMs > REQUEST_GAP_MIN_MS && state.gapMs > state.floorMs) state.gapMs = Math.max(state.floorMs, state.gapMs - 1);
        }
      }
      var type = response.headers.get("content-type") || "";
      var data = type.indexOf("json") >= 0 ? await response.json().catch(function () { return null; }) : await response.text().catch(function () { return ""; });
      if (!response.ok) {
        var error = new Error(isObject(data) && data.message ? String(data.message) : "HTTP " + response.status);
        error.status = response.status;
        error.data = data;
        error.path = method + " " + path;
        throw error;
      }
      return data;
    }

    // 발주오라가 받지 않는 칸("property X should not exist")은 빼고, 꼭 필요한 칸이 비었다고 하면 원래 값으로 채워 다시 보냅니다.
    async function sendAdaptive(method, path, body, source, tracker) {
      var removed = [];
      for (var attempt = 0; attempt < 5; attempt += 1) {
        try {
          var response = await api(method, path, body);
          if (tracker) tracker.removed = removed;
          return response;
        } catch (error) {
          if (error.status !== 400) throw error;
          var messages = messagesOf(error);
          // 목록 안쪽 칸만 거절했으면 그 칸만 각 줄에서 빼고 다시 보냅니다(목록 자체는 그대로).
          var nested = nestedForbidden(messages).filter(function (entry) {
            return Array.isArray(body[entry.parent]) && body[entry.parent].some(function (row) { return isObject(row) && entry.key in row; });
          });
          if (nested.length > 0) {
            nested.forEach(function (entry) {
              body[entry.parent].forEach(function (row) { if (isObject(row)) delete row[entry.key]; });
              removed.push(entry.parent + "[]." + entry.key);
            });
            continue;
          }
          var forbidden = forbiddenProperties(messages).filter(function (name) { return name in body; });
          if (forbidden.length > 0) {
            forbidden.forEach(function (name) { delete body[name]; removed.push(name); });
            if (Object.keys(body).length === 0) throw error;
            continue;
          }
          var missing = source ? missingProperties(messages).concat(koreanFieldsOf(messages)).filter(function (name, index, list) { return list.indexOf(name) === index && !(name in body) && name in source; }) : [];
          if (missing.length > 0) {
            missing.forEach(function (name) { body[name] = writable(source[name]); });
            continue;
          }
          state.errors.push({ path: method + " " + path, status: error.status, messages: messages.slice(0, 8), sentKeys: Object.keys(body) });
          throw error;
        }
      }
      throw SyncError("발주오라가 같은 오류를 계속 돌려줘 멈췄습니다(" + path + ").");
    }

    async function findGroup(keyword) {
      try {
        var payload = unwrap(await api("GET", "merchant/seller-groups", undefined, { params: { page: 1, limit: 100 } }));
        var list = pickArray(payload);
        if (list[0]) state.structure.sellerGroup = structureOf(list[0]);
        var match = list.find(function (group) { return isObject(group) && typeof group.name === "string" && group.name.indexOf(keyword) >= 0; });
        return match ? { id: match.id, name: match.name } : null;
      } catch (error) {
        state.errors.push({ path: "GET merchant/seller-groups", status: error.status || 0, messages: messagesOf(error).slice(0, 3) });
        return null;
      }
    }

    // 배송비 정책 목록(최대 10쪽). 목록에 구간이 없으면 정책 상세를 읽고, 그래도 없으면 상품 상세에서 모은 정책으로 채웁니다.
    async function loadShippingPolicies(fromDetails) {
      var list = [];
      try {
        for (var page = 1; page <= 10; page += 1) {
          var payload = unwrap(await api("GET", "merchant/shipping-policies", undefined, { params: { page: page, limit: 100 } }));
          var items = pickArray(payload);
          if (items[0] && !state.structure.shippingPolicy) state.structure.shippingPolicy = structureOf(items[0]);
          items.forEach(function (item) { var policy = normalizeShippingPolicy(item); if (policy && !list.some(function (known) { return known.id === policy.id; })) list.push(policy); });
          var meta = isObject(payload) && isObject(payload.meta) ? payload.meta : null;
          if (items.length === 0 || !meta || !(meta.hasNext || (meta.totalPages && page < meta.totalPages))) break;
        }
      } catch (error) {
        state.errors.push({ path: "GET merchant/shipping-policies", status: error.status || 0, messages: messagesOf(error).slice(0, 3) });
      }
      var known = fromDetails || {};
      Object.keys(known).forEach(function (id) { if (!list.some(function (policy) { return policy.id === id; })) list.push(known[id]); });
      var missing = list.filter(function (policy) { return policy.rules === null; }).slice(0, 60);
      for (var index = 0; index < missing.length; index += 1) {
        var policy = missing[index];
        if (known[policy.id] && known[policy.id].rules) { policy.rules = known[policy.id].rules; continue; }
        try {
          var detail = normalizeShippingPolicy(unwrap(await api("GET", "merchant/shipping-policies/" + encodeURIComponent(policy.id))));
          if (detail && detail.rules) policy.rules = detail.rules;
        } catch (error) {
          state.errors.push({ path: "GET merchant/shipping-policies/:id", status: error.status || 0, messages: messagesOf(error).slice(0, 3) });
        }
      }
      list.forEach(function (policy) { if (policy.rules === null) policy.rules = []; });
      return list;
    }

    async function loadCategories() {
      try {
        var payload = unwrap(await api("GET", "merchant/categories/tree"));
        if (!state.structure.categoryTree) state.structure.categoryTree = structureOf(payload);
        return flattenCategories(payload);
      } catch (error) {
        state.errors.push({ path: "GET merchant/categories/tree", status: error.status || 0, messages: messagesOf(error).slice(0, 3) });
        return [];
      }
    }

    async function listAllProducts(onPage) {
      var items = [];
      var limit = 100;
      for (var page = 1; page <= 400; page += 1) {
        var payload;
        // state.listInclude: LIST_INCLUDES 순서(0 = 카테고리 포함) → 거절되면 다음 → false(include 없이)
        var includeIndex = typeof state.listInclude === "number" ? state.listInclude : 0;
        var include = state.listInclude === false ? null : LIST_INCLUDES[includeIndex] || null;
        try {
          payload = unwrap(await api("GET", "products", undefined, { params: include ? { page: page, limit: limit, include: include } : { page: page, limit: limit } }));
          state.listIncludeUsed = include;
        } catch (error) {
          if (page === 1 && error.status === 400 && include) {
            state.listInclude = includeIndex + 1 < LIST_INCLUDES.length ? includeIndex + 1 : false;
            state.errors.push({ path: "GET products?include=" + include, status: 400, messages: messagesOf(error).slice(0, 3) });
            page -= 1;
            continue;
          }
          if (page === 1 && error.status === 400 && limit > 20) {
            limit = limit === 100 ? 50 : 20;
            page -= 1;
            continue;
          }
          throw error;
        }
        var list = pickArray(payload);
        if (page === 1) state.structure.productList = list[0] ? structureOf(list[0]) : structureOf(payload);
        items = items.concat(list);
        var meta = pageMeta(payload);
        if (onPage) onPage(items.length, meta.total);
        if (list.length === 0) break;
        if (meta.hasNext === false) break;
        if (meta.totalPages && page >= meta.totalPages) break;
        if (meta.hasNext === undefined && !meta.totalPages && list.length < limit) break;
      }
      return items;
    }

    async function mapLimit(items, limit, worker) {
      var results = new Array(items.length);
      var cursor = 0;
      async function next() {
        while (cursor < items.length) {
          var index = cursor;
          cursor += 1;
          results[index] = await worker(items[index], index);
        }
      }
      var workers = [];
      for (var index = 0; index < Math.min(limit, items.length); index += 1) workers.push(next());
      await Promise.all(workers);
      return results;
    }

    async function getDetail(id) {
      var path = "products/" + encodeURIComponent(id);
      var detail;
      if (state.includeOk !== false) {
        try {
          detail = unwrap(await api("GET", path, undefined, { params: { include: DETAIL_INCLUDE } }));
          state.includeOk = true;
        } catch (error) {
          if (error.status !== 400 || state.includeOk === true) throw error;
          state.includeOk = false;
          state.errors.push({ path: "GET products/:id?include", status: 400, messages: messagesOf(error).slice(0, 3) });
        }
      }
      if (detail === undefined) detail = unwrap(await api("GET", path));
      if (isObject(detail) && isObject(detail.product) && typeof detail.product.id === "string" && !detail.id) detail = detail.product;
      if (!state.structure.productDetail && isObject(detail)) state.structure.productDetail = structureOf(detail);
      return detail;
    }

    // 매출처 그룹 공급가를 읽거나 저장하지 못했을 때 한 번만: 발주오라 상품 수정 화면의 코드(js)를 찾아 기술 정보로 남깁니다.
    // 2차(1.2.0): 상품 화면이 불러오는 코드 파일 이름을 모두 남기고, 그중 "개별공급가·매출처별" 화면(저장하는 코드)을 찾아 앞뒤를 넉넉히 잘라 보냅니다.
    // 발주오라 상품 카테고리 화면이 카테고리 트리를 어떻게 저장하는지(POST merchant/categories/tree 본문 모양) 확인하려고(2026-11-23),
    // 이 창의 로그인으로 그 화면의 코드 조각 경로(RSC)와 저장 부분 코드 일부만 읽어 진단 정보로 보냅니다(공개 js 코드만, 상품 값·토큰 없음).
    // 발주오라는 모르는 칸을 오류 없이 버리므로, 형식을 확인하기 전에는 카테고리 트리를 바꾸지 않습니다.
    async function discoverCategoryPage() {
      if (state.categoryDiscovery || !env.consoleOrigin || !env.pagePath) return;
      var out = state.categoryDiscovery = { status: null, chunks: [], pageChunks: [], snippets: [] };
      try {
        var slug = String(env.pagePath).split("/").filter(Boolean)[0] || "";
        if (!slug) return;
        var response = await env.fetch(new URL("/" + slug + "/products/category", env.consoleOrigin).toString(), { headers: { RSC: "1" }, credentials: "include" });
        var text = await response.text();
        out.status = response.status;
        out.chunks = chunkPathsOf(text).slice(0, 80);
        out.pageChunks = out.chunks.filter(function (chunk) { return /products/i.test(chunk) && /categor/i.test(chunk); });
        var budget = 9000;
        for (var index = 0; index < out.pageChunks.length && index < 4 && budget > 0; index += 1) {
          var chunkPath = out.pageChunks[index];
          var file = await env.fetch(new URL("/_next/" + chunkPath, env.consoleOrigin).toString());
          if (!file.ok) continue;
          var code = await file.text();
          var pieces = codeSnippets(code, ["mutateAsync", "저장하기", "parentId", "children:"], 600, 2);
          for (var pieceIndex = 0; pieceIndex < pieces.length && budget > 0; pieceIndex += 1) {
            budget -= pieces[pieceIndex].text.length;
            out.snippets.push({ chunk: chunkPath.split("/").slice(-1)[0], anchor: pieces[pieceIndex].anchor, at: pieces[pieceIndex].at, text: pieces[pieceIndex].text });
          }
        }
      } catch (error) {
        out.error = describeError(error);
      }
    }

    // anchors: 함께 찾을 단어(1.9.1: 카테고리 저장이 어긋나면 "categoryIds" 앞뒤 화면 코드를 먼저 남김)
    async function discoverProductForm(sampleId, anchors) {
      if (state.discovery || !env.consoleOrigin || !env.pagePath) return;
      var out = state.discovery = { pages: [], allChunks: [], formChunks: [], snippets: [] };
      try {
        var slug = String(env.pagePath).split("/").filter(Boolean)[0] || "";
        if (!slug) return;
        var id = sampleId ? encodeURIComponent(sampleId) : null;
        var candidates = (id ? ["/products/" + id] : []).concat(["/products/create"]);
        var loaded = {};
        (env.loadedScripts || []).forEach(function (src) { chunkPathsOf(src).forEach(function (path) { loaded[path] = true; }); });
        for (var index = 0; index < candidates.length && out.allChunks.length === 0; index += 1) {
          var path = "/" + slug + candidates[index];
          var shown = candidates[index].replace(id || "\u0000", ":id");
          try {
            var response = await env.fetch(new URL(path, env.consoleOrigin).toString(), { headers: { RSC: "1" }, credentials: "include" });
            var text = await response.text();
            var chunks = chunkPathsOf(text);
            out.pages.push({ path: shown, status: response.status, size: text.length, chunks: chunks.length });
            if (response.ok && chunks.some(function (chunk) { return /products/i.test(chunk); })) out.allChunks = chunks;
          } catch (error) {
            out.pages.push({ path: shown, error: describeError(error) });
          }
        }
        var budget = 52000;
        var targets = out.allChunks.filter(function (chunk) { return !loaded[chunk]; }).slice(0, 60);
        for (var chunkIndex = 0; chunkIndex < targets.length && budget > 0; chunkIndex += 1) {
          var chunkPath = targets[chunkIndex];
          try {
            var file = await env.fetch(new URL("/_next/" + chunkPath, env.consoleOrigin).toString());
            if (!file.ok) continue;
            var code = await file.text();
            if (code.indexOf("개별공급가") < 0 && code.indexOf("매출처별") < 0) continue;
            out.formChunks.push(chunkPath);
            var pieces = codeSnippets(code, (Array.isArray(anchors) ? anchors : []).concat(["개별공급가", "prices", "visibility", "productSuppliers", "mutate", "onSubmit", "supplyPrice"]), 900, 4);
            for (var pieceIndex = 0; pieceIndex < pieces.length && budget > 0; pieceIndex += 1) {
              var piece = pieces[pieceIndex];
              budget -= piece.text.length;
              out.snippets.push({ chunk: chunkPath.split("/").slice(-1)[0], anchor: piece.anchor, at: piece.at, text: piece.text });
            }
          } catch (error) {
            out.snippets.push({ chunk: chunkPath, error: describeError(error) });
          }
        }
      } catch (error) {
        out.error = describeError(error);
      }
    }

    // 목록 읽기: 발주오라는 목록마다 커서(meta.nextCursor) 또는 쪽(page) 방식을 씁니다. 둘 다 지원하고, 같은 쪽이 되풀이되면 멈춥니다.
    async function listAll(path, params, options) {
      var opts = options || {};
      var limit = opts.limit || 100;
      var query = Object.assign({}, params || {});
      var items = [];
      var cursor = null;
      var page = 1;
      var mode = null;
      var lastFirstId = null;
      for (var round = 0; round < (opts.maxPages || 1000); round += 1) {
        var request = Object.assign({}, query, { limit: limit });
        if (mode === "cursor" && cursor) request.cursor = cursor;
        if (mode === "page") request.page = page;
        var payload;
        try {
          payload = unwrap(await api("GET", path, undefined, { params: request }));
        } catch (error) {
          if (items.length === 0 && error.status === 400) {
            var text = messagesOf(error).join(" ");
            var dropped = (opts.optionalParams || []).filter(function (key) { return key in query && text.indexOf(key) >= 0; });
            if (dropped.length > 0) {
              dropped.forEach(function (key) { delete query[key]; });
              state.errors.push({ path: "GET " + path, status: 400, messages: ["보내지 않음: " + dropped.join(",")] });
              round -= 1;
              continue;
            }
            if (limit > 20) {
              limit = limit === 100 ? 50 : 20;
              round -= 1;
              continue;
            }
          }
          throw error;
        }
        var list = pickArray(payload);
        if (round === 0 && opts.onStructure) opts.onStructure(list[0] ? structureOf(list[0]) : structureOf(payload));
        var firstId = list[0] && isObject(list[0]) ? list[0].id : null;
        if (round > 0 && firstId && firstId === lastFirstId) break;
        lastFirstId = firstId;
        items = items.concat(list);
        if (opts.onPage) opts.onPage(items.length);
        if (list.length === 0) break;
        var meta = isObject(payload) && isObject(payload.meta) ? payload.meta : {};
        var next = typeof meta.nextCursor === "string" && meta.nextCursor ? meta.nextCursor : null;
        if (next) {
          if (next === cursor) break;
          mode = "cursor";
          cursor = next;
          continue;
        }
        if (mode === "cursor" || "nextCursor" in meta) break;
        var info = pageMeta(payload);
        if (info.hasNext === false) break;
        if (info.totalPages && page >= info.totalPages) break;
        if (info.hasNext === undefined && !info.totalPages && list.length < limit) break;
        mode = "page";
        page += 1;
      }
      return items;
    }

    async function loadSellerGroupNames() {
      var names = {};
      try {
        var groups = await listAll("merchant/seller-groups", {}, { limit: 100, maxPages: 20 });
        groups.forEach(function (group) { if (isObject(group) && typeof group.id === "string" && typeof group.name === "string") names[group.id] = group.name; });
      } catch (error) {
        state.errors.push({ path: "GET merchant/seller-groups", status: error.status || 0, messages: messagesOf(error).slice(0, 3) });
      }
      return names;
    }

    // 판매·매출처 읽기: 매출처 → 주문 상품 줄(주문일 start~end) → 아직 모르는 상품의 과세 여부 → DB센터로 보내기.
    // options.final = false 면 마지막 보고를 끝으로 하지 않음(비교 작업 안에서 쓸 때는 true로 끝냄). options.taxMap = 이번 비교에서 읽은 과세 여부.
    // 발주오라 대시보드 숫자(1.11.0, 2026-11-27 관리자 요청 "주문 동기화를 누르면 대시보드의 최근 7일 주문 현황·기간별 매출·매출처 TOP 5·
    // 상품별 매출까지 똑같이"): 발주오라 대시보드 화면과 같은 API(발주오라 화면 코드 8198 조각: getStatisticsRecentOrders →
    // GET statistics/recent-orders, getStatisticsSummaryByPeriod → statistics/summary-by-period, getStatisticsTopSellers → statistics/top-sellers,
    // getStatisticsTopProducts → statistics/top-products)를 읽어 그대로 보냅니다. 대시보드 화면이 이미 부른 주소가 있으면 같은 조건(쿼리)으로,
    // 없으면(다른 화면에서 책갈피) 조건 없이 부릅니다. 받는 사람 이름·연락처·주소 같은 칸은 보내지 않습니다.
    var DASHBOARD_ENDPOINTS = ["statistics/recent-orders", "statistics/summary-by-period", "statistics/top-sellers", "statistics/top-products"];
    var DASHBOARD_PRIVATE_KEY = /(phone|mobile|receiver|recipient|address|zipcode|postcode|email|password|token|accountnumber|bankaccount|birth)/i;

    function dashboardRequestsFromPage() {
      var found = {};
      try {
        var entries = env.resourceEntries ? env.resourceEntries() : [];
        var base = new URL(env.apiBase);
        (entries || []).forEach(function (entry) {
          var url;
          try { url = new URL(entry && entry.name); } catch { return; }
          if (url.host !== base.host) return;
          var path = url.pathname.replace(/^\/+/, "");
          DASHBOARD_ENDPOINTS.forEach(function (endpoint) {
            if (path !== endpoint) return;
            var params = {};
            url.searchParams.forEach(function (value, key) { params[key] = value; });
            var list = found[endpoint] || (found[endpoint] = []);
            var key = JSON.stringify(params);
            if (!list.some(function (item) { return JSON.stringify(item) === key; }) && list.length < 4) list.push(params);
          });
        });
      } catch { /* 무시: 조건 없이 부름 */ }
      return found;
    }

    function cleanDashboardValue(value, depth) {
      if (value === null || typeof value === "number" || typeof value === "boolean") return value;
      if (typeof value === "string") return value.slice(0, 200);
      if (depth > 6) return null;
      if (Array.isArray(value)) return value.slice(0, 100).map(function (item) { return cleanDashboardValue(item, depth + 1); });
      if (isObject(value)) {
        var out = {};
        Object.keys(value).slice(0, 80).forEach(function (key) {
          if (DASHBOARD_PRIVATE_KEY.test(key)) return;
          out[key] = cleanDashboardValue(value[key], depth + 1);
        });
        return out;
      }
      return null;
    }

    async function readDashboard(report) {
      report.progress(0, 0, "발주오라 대시보드 숫자(최근 7일 주문 현황·기간별 매출·매출처 TOP·상품별 매출)를 읽는 중…");
      var fromPage = dashboardRequestsFromPage();
      var responses = [];
      for (var index = 0; index < DASHBOARD_ENDPOINTS.length; index += 1) {
        var endpoint = DASHBOARD_ENDPOINTS[index];
        var paramsList = fromPage[endpoint] && fromPage[endpoint].length ? fromPage[endpoint] : [{}];
        for (var p = 0; p < paramsList.length; p += 1) {
          var params = paramsList[p];
          try {
            var payload = unwrap(await api("GET", endpoint, undefined, Object.keys(params).length ? { params: params } : undefined));
            state.structure["dashboard:" + endpoint] = structureOf(payload);
            responses.push({ endpoint: endpoint, params: params, fromPage: Boolean(fromPage[endpoint]), status: 200, data: cleanDashboardValue(payload, 0) });
          } catch (error) {
            state.errors.push({ path: "GET " + endpoint, status: error.status || 0, messages: messagesOf(error).slice(0, 3) });
            responses.push({ endpoint: endpoint, params: params, fromPage: Boolean(fromPage[endpoint]), status: error.status || 0, error: messagesOf(error).slice(0, 2).join(" / ").slice(0, 300) || describeError(error) });
          }
        }
      }
      var ok = responses.filter(function (item) { return item.status === 200; }).length;
      report.log(ok > 0 ? "발주오라 대시보드 숫자를 읽었습니다(" + ok + "가지)." : "발주오라 대시보드 숫자를 읽지 못했습니다(주문은 계속 읽어요).", ok === 0);
      return { at: new Date(clock()).toISOString(), page: String(env.pagePath || "").slice(0, 120), responses: responses };
    }

    // 매입처관리대장(1.19.0): 정산 매입처 목록으로 이 기간 움직인 매입처 + DB센터가 알려 준 이름(step.names)의 매입처를 골라
    // 매입처마다 끝까지(커서) 읽어, 매입처 하나는 늘 한 묶음으로 보냅니다(서버는 끝까지 읽은 매입처만 그 기간 줄을 바꿈). 실패해도 멈추지 않습니다.
    async function readSupplierLedger(ledgerStep, report, knownSuppliers) {
      var out = { listed: 0, chosen: 0, read: 0, items: 0, failed: 0, undated: 0, activity: null, complete: false, error: null };
      var start = ledgerStep.start;
      var end = ledgerStep.end;
      report.progress(0, 0, "발주오라 매입처관리대장(" + start + " ~ " + end + ")을 읽을 매입처를 고르는 중…");
      var suppliers = Array.isArray(knownSuppliers) ? knownSuppliers.map(function (item) { return { id: item.id, name: item.name }; }) : null;
      if (!suppliers) {
        try {
          var raw = await listAll("merchant/suppliers", {}, { limit: 100, maxPages: 100, onStructure: function (shape) { if (!state.structure.supplierList) state.structure.supplierList = shape; } });
          suppliers = raw.map(normalizeSupplier).filter(Boolean).map(function (item) { return { id: item.id, name: item.name }; });
        } catch (error) {
          state.errors.push({ path: "GET merchant/suppliers (ledger)", status: error.status || 0, messages: messagesOf(error).slice(0, 3) });
          suppliers = [];
        }
      }
      var byId = {};
      suppliers.forEach(function (item) { byId[item.id] = item; });
      var chosen = {};
      try {
        var activity = await listAll("merchant/settlements/suppliers", { startDate: start, endDate: end }, {
          limit: 100,
          maxPages: 50,
          optionalParams: ["startDate", "endDate"],
          onStructure: function (shape) { state.structure.settlementSuppliers = shape; }
        });
        var rows = activity.map(settlementSupplierOf).filter(Boolean);
        out.activity = rows.length;
        var knownList = suppliers.length > 0;
        rows.forEach(function (row) {
          // 매입처 목록을 읽었으면 그 목록에 있는 id만(정산 줄 id를 매입처 id로 잘못 쓰지 않게)
          if (!byId[row.id]) {
            if (knownList) return;
            byId[row.id] = { id: row.id, name: row.name };
          } else if (!byId[row.id].name && row.name) byId[row.id].name = row.name;
          if (row.active !== false) chosen[row.id] = true;
        });
      } catch (error) {
        state.errors.push({ path: "GET merchant/settlements/suppliers", status: error.status || 0, messages: messagesOf(error).slice(0, 3) });
        out.activity = null;
      }
      var wanted = {};
      (ledgerStep.names || []).forEach(function (name) { var key = supplierNameKey(name); if (key) wanted[key] = true; });
      Object.keys(byId).forEach(function (id) { if (wanted[supplierNameKey(byId[id].name)]) chosen[id] = true; });
      // 움직인 매입처도 이름도 모르면(목록을 못 읽음) 매입처 전부를 읽습니다
      if (Object.keys(chosen).length === 0 && out.activity === null) Object.keys(byId).forEach(function (id) { chosen[id] = true; });
      var list = Object.keys(chosen).map(function (id) { return byId[id]; }).filter(function (item) { return item && item.name; }).slice(0, 400);
      out.listed = Object.keys(byId).length;
      out.chosen = list.length;
      var pending = [];
      var pendingItems = 0;
      async function flush() {
        if (pending.length === 0) return;
        var batch = pending;
        pending = [];
        pendingItems = 0;
        await sendResults(report, { final: false, supplierLedger: batch });
      }
      var done = 0;
      var sendChain = Promise.resolve();
      await mapLimit(list, 3, async function (supplier) {
        var entry = { supplierId: supplier.id, name: supplier.name, from: start, to: end, complete: false, underlyingBond: null, items: [] };
        try {
          var items = [];
          var cursor = null;
          var limit = 500;
          for (var round = 0; round < 40; round += 1) {
            var params = { limit: limit, startDate: start, endDate: end };
            if (cursor) params.cursor = cursor;
            var payload;
            try {
              payload = unwrap(await api("GET", "merchant/settlements/ledger/supplier/" + encodeURIComponent(supplier.id), undefined, { params: params }));
            } catch (error) {
              if (error.status === 400 && items.length === 0 && limit > 50) {
                limit = limit === 500 ? 100 : 50;
                round -= 1;
                continue;
              }
              throw error;
            }
            var page = pickArray(payload);
            if (round === 0) {
              if (!state.structure.supplierLedger && page[0]) state.structure.supplierLedger = structureOf(page[0]);
              if (isObject(payload) && isObject(payload.summary)) {
                if (!state.structure.supplierLedgerSummary) state.structure.supplierLedgerSummary = Object.keys(payload.summary).slice(0, 40);
                entry.underlyingBond = toNumber(payload.summary.underlyingBond);
              }
            }
            items = items.concat(page.map(normalizeLedgerItem).filter(Boolean));
            var meta = isObject(payload) && isObject(payload.meta) ? payload.meta : {};
            var next = typeof meta.nextCursor === "string" && meta.nextCursor ? meta.nextCursor : null;
            if (page.length === 0 || !next || next === cursor) {
              entry.complete = true;
              break;
            }
            cursor = next;
          }
          if (items.length > 6000) {
            entry.complete = false;
            items = items.slice(0, 6000);
          }
          entry.items = items;
          if (entry.complete) {
            out.read += 1;
            out.items += items.length;
            out.undated += items.filter(function (item) { return !item.date; }).length;
          } else {
            out.failed += 1;
          }
        } catch (error) {
          out.failed += 1;
          if (error && error.status === 401) throw error;
          if (state.errors.length < 30) state.errors.push({ path: "GET merchant/settlements/ledger/supplier/:id", status: error.status || 0, messages: messagesOf(error).slice(0, 3) });
          entry.items = [];
        } finally {
          done += 1;
          if (done % 5 === 0 || done === list.length) report.progress(done, list.length, "매입처관리대장 " + done + " / " + list.length + "곳 읽음");
        }
        if (entry.complete) {
          pending.push(entry);
          pendingItems += entry.items.length;
          if (pendingItems >= 2000 || pending.length >= 40) {
            sendChain = sendChain.then(flush);
            await sendChain;
          }
        }
      });
      await sendChain;
      await flush();
      out.complete = out.failed === 0 && list.length > 0;
      if (list.length === 0) out.error = "매입처관리대장을 읽을 매입처를 찾지 못했습니다.";
      else if (out.failed > 0) out.error = "매입처 " + out.failed + "곳의 매입처관리대장을 끝까지 읽지 못했습니다.";
      await sendResults(report, { final: false, supplierLedgerDone: { complete: out.complete, error: out.error, from: start, to: end, list: list.map(function (item) { return item.id; }).slice(0, 2000) } });
      report.log("매입처관리대장 " + out.read + "곳(" + out.items + "줄)을 보냈습니다." + (out.failed ? " 못 읽은 매입처 " + out.failed + "곳" : ""), out.failed > 0);
      return out;
    }

    // 매출처 정산(1.23.0, 세금계산서 점검): 달마다 발주오라 정산 > 매출처 정산을 읽어 그 달 한 묶음씩 보냅니다.
    // 기간 조건(startDate·endDate)은 꼭 보냅니다 — 빼고 읽으면 전체 기간 숫자가 와서 달 비교가 틀어지므로, 거절되면 그 달은 '못 읽음'으로 둡니다.
    async function readSellerSettlement(settlementStep, report) {
      var out = { months: 0, rows: 0, failed: 0, error: null };
      var months = (settlementStep.months || []).filter(function (month) { return /^\d{4}-\d{2}$/.test(month); }).slice(-12);
      for (var index = 0; index < months.length; index += 1) {
        var month = months[index];
        var entry = { month: month, from: month + "-01", to: monthLastDay(month), complete: false, error: null, rows: [], fields: [] };
        report.progress(index, months.length, "발주오라 매출처 정산(" + month + ")을 읽는 중…");
        try {
          var raw = await listAll("merchant/settlements/sellers", { startDate: entry.from, endDate: entry.to }, {
            limit: 100,
            maxPages: 50,
            onStructure: function (shape) { if (!state.structure.settlementSellers) state.structure.settlementSellers = shape; }
          });
          var first = raw.find(isObject);
          entry.fields = first ? Object.keys(first).slice(0, 40) : [];
          entry.rows = raw.map(settlementSellerRowOf).filter(Boolean).slice(0, 3000);
          entry.complete = true;
          out.months += 1;
          out.rows += entry.rows.length;
        } catch (error) {
          if (error && error.status === 401) throw error;
          out.failed += 1;
          entry.error = describeError(error);
          if (state.errors.length < 30) state.errors.push({ path: "GET merchant/settlements/sellers", status: error.status || 0, messages: messagesOf(error).slice(0, 3) });
        }
        await sendResults(report, { final: false, sellerSettlement: [entry] });
      }
      if (out.failed > 0) out.error = "매출처 정산 " + out.failed + "개월을 읽지 못했습니다.";
      report.log("발주오라 매출처 정산 " + out.months + "개월(" + out.rows + "곳)을 보냈습니다." + (out.failed ? " 못 읽은 달 " + out.failed + "개월" : ""), out.failed > 0);
      return out;
    }

    // 주문 상품 줄 읽기(1.23.0): 기간이 길어 발주오라가 거절하면(400) 한 달씩 나눠 읽고 같은 줄은 한 번만 둡니다.
    async function readOrderRange(rangeType, start, end, options) {
      try {
        return await listAll("orders/items", { rangeType: rangeType, startDate: start, endDate: end }, options);
      } catch (error) {
        var chunks = monthChunks(start, end);
        if (!error || error.status !== 400 || chunks.length < 2) throw error;
        state.errors.push({ path: "GET orders/items (" + rangeType + " range)", status: 400, messages: ["한 달씩 나눠 읽음"].concat(messagesOf(error).slice(0, 2)) });
        var seenIds = {};
        var all = [];
        for (var index = 0; index < chunks.length; index += 1) {
          var part = await listAll("orders/items", { rangeType: rangeType, startDate: chunks[index].start, endDate: chunks[index].end }, Object.assign({}, options, { onStructure: index === 0 ? options.onStructure : undefined }));
          part.forEach(function (item) {
            var id = isObject(item) && item.id ? String(item.id) : null;
            if (id && seenIds[id]) return;
            if (id) seenIds[id] = true;
            all.push(item);
          });
        }
        return all;
      }
    }

    async function runSales(step, report, options) {
      var opts = options || {};
      if (!opts.taxMap) watchThrottle(report, { done: 0, total: 0, label: "판매·매출처 읽기" });
      var result = { lines: 0, buyers: 0, suppliers: 0, complete: false, error: null };
      var known = {};
      (step.knownTax || []).forEach(function (id) { known[id] = true; });
      var productTax = Object.assign({}, opts.taxMap || {});
      if (step.buyers !== false) {
        report.progress(0, 0, "발주오라 매출처(셀러) 목록을 읽는 중…");
        try {
          var groupNames = await loadSellerGroupNames();
          var rawSellers = await listAll("merchant/sellers", {}, {
            limit: 100,
            maxPages: 300,
            onStructure: function (shape) { state.structure.sellerList = shape; },
            onPage: function (count) { report.progress(count, 0, "매출처 " + count + "곳 읽음"); }
          });
          var buyers = rawSellers.map(function (record) { return normalizeSeller(record, groupNames); }).filter(Boolean);
          var needDetail = buyers.filter(sellerNeedsDetail).slice(0, 1500);
          if (needDetail.length > 0) {
            var detailDone = 0;
            var details = await mapLimit(needDetail, 5, async function (buyer) {
              try {
                var detail = unwrap(await api("GET", "merchant/sellers/" + encodeURIComponent(buyer.id)));
                if (isObject(detail) && isObject(detail.seller) && !detail.id) detail = detail.seller;
                if (!state.structure.sellerDetail && isObject(detail)) state.structure.sellerDetail = structureOf(detail);
                return normalizeSeller(detail, groupNames);
              } catch (error) {
                if (error.status !== 404) state.errors.push({ path: "GET merchant/sellers/:id", status: error.status || 0, messages: messagesOf(error).slice(0, 3) });
                return null;
              } finally {
                detailDone += 1;
                if (detailDone % 20 === 0 || detailDone === needDetail.length) report.progress(detailDone, needDetail.length, "매출처 상세 " + detailDone + " / " + needDetail.length + "곳 읽음");
              }
            });
            var byId = {};
            needDetail.forEach(function (buyer, index) { if (details[index]) byId[buyer.id] = details[index]; });
            buyers = buyers.map(function (buyer) {
              var detail = byId[buyer.id];
              if (!detail) return buyer;
              var merged = Object.assign({}, buyer);
              Object.keys(detail).forEach(function (key) { if (detail[key] !== null && detail[key] !== undefined && detail[key] !== "") merged[key] = detail[key]; });
              return merged;
            });
          }
          for (var start = 0; start < buyers.length; start += 500) await sendResults(report, { final: false, buyers: buyers.slice(start, start + 500) });
          result.buyers = buyers.length;
          report.log("매출처 " + buyers.length + "곳을 보냈습니다.");
        } catch (error) {
          state.errors.push({ path: "GET merchant/sellers", status: error.status || 0, messages: messagesOf(error).slice(0, 3) });
          report.log("매출처를 읽지 못했습니다: " + describeError(error), true);
        }
      }
      // 발주오라 매입처(1.10.0, 운영 홈 '주문 동기화'만): 목록을 못 읽어도 멈추지 않고 그 까닭을 보냅니다(DB센터는 주문 줄의 매입처로 대신 맞춤).
      if (step.suppliers) {
        report.progress(0, 0, "발주오라 매입처 목록을 읽는 중…");
        var supplierRows = null;
        var supplierError = null;
        try {
          var rawSuppliers = await listAll("merchant/suppliers", {}, {
            limit: 100,
            maxPages: 100,
            onStructure: function (shape) { state.structure.supplierList = shape; },
            onPage: function (count) { report.progress(count, 0, "매입처 " + count + "곳 읽음"); }
          });
          supplierRows = rawSuppliers.map(normalizeSupplier).filter(Boolean);
        } catch (error) {
          state.errors.push({ path: "GET merchant/suppliers", status: error.status || 0, messages: messagesOf(error).slice(0, 3) });
          supplierError = describeError(error);
          report.log("매입처 목록을 읽지 못했습니다(주문에 나온 매입처로 맞춰요): " + supplierError, true);
        }
        if (supplierRows) {
          for (var supplierStart = 0; supplierStart < supplierRows.length; supplierStart += 500) await sendResults(report, { final: false, suppliers: supplierRows.slice(supplierStart, supplierStart + 500) });
          result.suppliers = supplierRows.length;
          report.log("매입처 " + supplierRows.length + "곳을 보냈습니다.");
        } else {
          await sendResults(report, { final: false, supplierError: supplierError || "매입처 목록을 읽지 못했습니다." });
        }
      }
      // 발주오라 대시보드 숫자(1.11.0): 주문 줄보다 먼저 읽어 같은 때의 숫자로 맞춰 봅니다. 못 읽어도 주문은 계속 읽습니다.
      if (step.dashboard) {
        var dashboard = await readDashboard(report);
        await sendResults(report, { final: false, dashboard: dashboard });
        result.dashboard = dashboard.responses.filter(function (item) { return item.status === 200; }).length;
      }
      report.progress(0, 0, "발주오라 주문(" + step.start + " ~ " + step.end + ")을 읽는 중…");
      var lines = [];
      var statusPairs = null;
      try {
        var rawItems = await readOrderRange("order", step.start, step.end, {
          limit: 100,
          maxPages: 3000,
          optionalParams: ["rangeType"],
          onStructure: function (shape) { state.structure.orderItem = shape; },
          onPage: function (count) { report.progress(count, 0, "주문 상품 " + count + "줄 읽음"); }
        });
        lines = rawItems.map(normalizeOrderItem).filter(function (line) { return line && line.orderedAt; });
        result.complete = true;
        // 1.13.0 진단(값 없음, 칸 이름·상태 값만): 취소·반품 요청 칸 구조 · 최근 8일 줄의 '줄 상태 > 주문 상태 · 남은 수량 0' 짝 수
        var csSample = rawItems.find(function (item) { return isObject(item) && Array.isArray(item.csRequests) && item.csRequests.length > 0; });
        if (csSample) state.structure.csRequest = structureOf(csSample.csRequests[0]);
        var recentSince = Date.now() - 8 * 86400000;
        var pairs = {};
        lines.forEach(function (line) {
          var time = Date.parse(line.orderedAt || "");
          if (!isFinite(time) || time < recentSince) return;
          var key = (line.status || "-") + ">" + (line.orderStatus || "-") + (line.netQuantity === 0 && line.quantity > 0 ? "|cs0" : "") + (line.cs && line.cs.length ? "|cs" + line.cs.length : "");
          pairs[key] = (pairs[key] || 0) + 1;
        });
        statusPairs = pairs;
      } catch (error) {
        result.error = describeError(error);
        state.errors.push({ path: "GET orders/items", status: error.status || 0, messages: messagesOf(error).slice(0, 3) });
        report.log("주문을 끝까지 읽지 못했습니다: " + result.error, true);
      }
      // 발주일 기준 읽기(1.17.0, step.purchases): 기간 앞에 주문했지만 기간 안에 발주한 줄(예: 10월 31일(토) 주문 → 11월 2일(월) 발주)도
      // 보내야 공급사 정산이 발주오라 매입처관리대장(발주일 기준)과 같아요. 이미 읽은 줄은 건너뜁니다. 못 읽어도 주문 동기화는 그대로.
      var purchaseExtra = null;
      if (step.purchases && result.complete) {
        report.progress(0, 0, "발주일 기준(" + step.start + " ~ " + step.end + ")으로 발주한 주문을 확인하는 중…");
        try {
          var readIds = {};
          lines.forEach(function (line) { readIds[line.id] = true; });
          var purchaseRaw = await readOrderRange("purchase", step.start, step.end, {
            limit: 100,
            maxPages: 3000,
            optionalParams: ["rangeType"],
            onPage: function (count) { report.progress(count, 0, "발주한 주문 " + count + "줄 확인"); }
          });
          var extra = purchaseRaw.map(normalizeOrderItem).filter(function (line) { return line && line.orderedAt && !readIds[line.id] && (readIds[line.id] = true); });
          lines = lines.concat(extra);
          purchaseExtra = extra.length;
        } catch (error) {
          state.errors.push({ path: "GET orders/items (purchase)", status: error.status || 0, messages: messagesOf(error).slice(0, 3) });
          report.log("발주일 기준 주문을 확인하지 못했습니다(주문 동기화는 그대로): " + describeError(error), true);
        }
      }
      var seen = {};
      var unknown = [];
      lines.forEach(function (line) {
        var id = line.productId;
        if (!id || seen[id] || known[id] || typeof productTax[id] === "boolean") return;
        seen[id] = true;
        unknown.push(id);
      });
      unknown = unknown.slice(0, 1500);
      if (unknown.length > 0) {
        var taxDone = 0;
        await mapLimit(unknown, 5, async function (id) {
          try {
            var detail = await getDetail(id);
            if (isObject(detail) && typeof detail.isTaxable === "boolean") productTax[id] = detail.isTaxable;
          } catch (error) {
            if (error.status !== 404) state.errors.push({ path: "GET products/:id (tax)", status: error.status || 0, messages: messagesOf(error).slice(0, 3) });
          } finally {
            taxDone += 1;
            if (taxDone % 20 === 0 || taxDone === unknown.length) report.progress(taxDone, unknown.length, "상품 과세 여부 " + taxDone + " / " + unknown.length + "개 확인");
          }
        });
      }
      if (Object.keys(productTax).length > 0) await sendResults(report, { final: false, productTax: productTax });
      report.progress(0, lines.length, "판매 " + lines.length + "줄을 DB센터로 보내는 중…");
      for (var index = 0; index < lines.length; index += 1000) {
        await sendResults(report, { final: false, salesLines: lines.slice(index, index + 1000) });
        report.progress(Math.min(index + 1000, lines.length), lines.length, "판매 " + lines.length + "줄을 DB센터로 보내는 중…");
      }
      result.lines = lines.length;
      // 1.13.1: 앞 달 주문 중 취소·반품 요청이 있는 줄만(판매 줄로는 저장하지 않음 — 처리한 달 기준 취소·반품 금액 맞춰 보기용). 못 읽어도 주문 동기화는 그대로.
      var priorCount = null;
      if (step.priorCs && step.priorCs.start && step.priorCs.end) {
        report.progress(0, 0, "앞 달(" + step.priorCs.start + " ~ " + step.priorCs.end + ") 취소·반품을 읽는 중…");
        try {
          var priorRaw = await listAll("orders/items", { rangeType: "order", startDate: step.priorCs.start, endDate: step.priorCs.end }, {
            limit: 100,
            maxPages: 1000,
            optionalParams: ["rangeType"],
            onPage: function (count) { report.progress(count, 0, "앞 달 주문 " + count + "줄 읽음"); }
          });
          var priorLines = priorRaw.map(normalizeOrderItem).filter(function (line) { return line && line.orderedAt && line.cs && line.cs.length > 0; });
          await sendResults(report, { final: false, priorCs: { start: step.priorCs.start, end: step.priorCs.end, complete: true, lines: priorLines.slice(0, 2000) } });
          priorCount = priorLines.length;
        } catch (error) {
          state.errors.push({ path: "GET orders/items (prior)", status: error.status || 0, messages: messagesOf(error).slice(0, 3) });
          report.log("앞 달 취소·반품을 읽지 못했습니다(주문 동기화는 그대로): " + describeError(error), true);
        }
      }
      // 1.19.0: 발주오라 정산 > 매입처관리대장(공급사 정산서를 발주오라 매입 금액과 같게). 못 읽어도 주문 동기화는 그대로.
      var ledgerStats = null;
      if (step.supplierLedger && step.supplierLedger.start && step.supplierLedger.end) {
        try {
          ledgerStats = await readSupplierLedger(step.supplierLedger, report, supplierRows);
        } catch (error) {
          state.errors.push({ path: "supplierLedger", status: error.status || 0, messages: messagesOf(error).slice(0, 3) });
          report.log("매입처관리대장을 읽지 못했습니다(주문 동기화는 그대로): " + describeError(error), true);
          ledgerStats = { error: describeError(error) };
          try {
            await sendResults(report, { final: false, supplierLedgerDone: { complete: false, error: describeError(error), from: step.supplierLedger.start, to: step.supplierLedger.end, list: [] } });
          } catch (ignored) { /* 끝 보고가 실패해도 주문 동기화는 계속 */ }
        }
      }
      // 1.23.0: 발주오라 정산 > 매출처 정산(세금계산서 화면 '발주오라와 비교'). 못 읽어도 주문 동기화는 그대로.
      var settlementStats = null;
      if (step.sellerSettlement && Array.isArray(step.sellerSettlement.months) && step.sellerSettlement.months.length > 0) {
        try {
          settlementStats = await readSellerSettlement(step.sellerSettlement, report);
        } catch (error) {
          state.errors.push({ path: "sellerSettlement", status: error.status || 0, messages: messagesOf(error).slice(0, 3) });
          report.log("매출처 정산을 읽지 못했습니다(주문 동기화는 그대로): " + describeError(error), true);
          settlementStats = { error: describeError(error) };
        }
      }
      var isFinal = opts.final !== false;
      await sendResults(report, {
        final: isFinal,
        salesDone: { complete: result.complete, error: result.error },
        diagnostics: isFinal ? diagnostics({ sales: { start: step.start, end: step.end, lines: result.lines, buyers: result.buyers, suppliers: result.suppliers, taxRead: unknown.length, complete: result.complete, csLines: lines.filter(function (line) { return line.cs && line.cs.length > 0; }).length, priorCsLines: priorCount, statusPairs: statusPairs, purchase: purchaseStats(lines, purchaseExtra), supplierLedger: ledgerStats, sellerSettlement: settlementStats } }) : undefined
      });
      return result;
    }

    async function runCompare(plan, report) {
      watchThrottle(report, { done: 0, total: 0, label: "발주오라 상품 읽기" });
      report.progress(0, 0, "발주오라 매출처 그룹·카테고리를 읽는 중…");
      var group = await findGroup(plan.groupKeyword);
      var categories = await loadCategories();
      var context = { group: group, groupKeyword: plan.groupKeyword };
      report.progress(0, 0, "발주오라 상품 목록을 읽는 중…");
      var raw = await listAllProducts(function (count, total) { report.progress(count, total || count, "발주오라 상품 목록 " + count + (total ? " / " + total : "") + "개 읽음"); });
      // position(1.11.0) = 발주오라 상품 목록에서의 순서(0 = 맨 위 = 가장 최근 등록). 같은 때 대량 등록한 상품의 순서를 발주오라와 같게 맞춥니다.
      var snapshots = raw.map(function (record, index) { var snapshot = normalizeProduct(record, context); if (snapshot) snapshot.position = index; return snapshot; }).filter(Boolean);
      var products = snapshots.filter(function (snapshot) { return snapshot.kind === "product"; });
      // 카테고리(1.9.1, 2026-11-27 운영 절임배추): 발주오라 목록은 카테고리를 include하지 않으면 모든 상품의 categoryIds가 빈 칸([])입니다.
      // 1.2.0~1.9.0은 그 빈 칸을 '카테고리 없음'으로 믿어 모든 상품이 "카테고리 없음 > 🥕 농산"처럼 달라 보였습니다(맞추기 카드 '카테고리 2,129').
      // 목록에서 카테고리를 읽지 못했으면(카테고리 include 거절 또는 모든 상품이 빈 칸) 목록 값은 '읽지 못함'으로 두고 연결된 상품 상세에서 읽습니다.
      var listCategories = Boolean(state.listIncludeUsed && state.listIncludeUsed.indexOf("categories") >= 0) && products.some(function (snapshot) { return Array.isArray(snapshot.categoryIds) && snapshot.categoryIds.length > 0; });
      if (!listCategories) products.forEach(function (snapshot) { delete snapshot.categoryIds; });
      // 상품 정보 칸(원산지·관리코드 등, 1.9.0)이 목록에 없으면 연결된 상품의 상세를 읽습니다.
      var needsDetail = products.some(function (snapshot) { return snapshot.categoryIds === undefined || snapshot.groupPrice === undefined || snapshot.shippingPolicyId === undefined || !snapshot.code || snapshot.extra === undefined || snapshot.extra.originText === undefined; });
      var policiesFromDetails = {};
      // 목록에 상품코드가 거의 없으면 상품코드로 연결할 수 있게 모든 상품의 상세를 읽습니다(최대 5,000개).
      var withoutCode = products.filter(function (snapshot) { return !snapshot.code; }).length;
      var readAll = products.length > 0 && withoutCode / products.length > 0.5;
      if (needsDetail && (readAll || (plan.detailIds && plan.detailIds.length))) {
        var wanted = {};
        (plan.detailIds || []).forEach(function (id) { wanted[id] = true; });
        var targets = products.filter(function (snapshot) { return readAll || wanted[snapshot.id]; }).slice(0, 5000);
        var done = 0;
        var details = await mapLimit(targets, 5, async function (snapshot) {
          try {
            var detail = await getDetail(snapshot.id);
            // 상세에 딸려 오는 매출배송정책(구간 포함)도 모아 둡니다(정책 목록을 못 읽을 때 대신 씀).
            var policy = isObject(detail) ? normalizeShippingPolicy(detail.shippingPolicy) : null;
            if (policy && !policiesFromDetails[policy.id]) policiesFromDetails[policy.id] = policy;
            return normalizeProduct(detail, context);
          } catch (error) {
            if (error.status === 404) return null;
            state.errors.push({ path: "GET products/:id", status: error.status || 0, messages: messagesOf(error).slice(0, 3) });
            return null;
          } finally {
            done += 1;
            if (done % 25 === 0 || done === targets.length) report.progress(done, targets.length, "연결된 상품 상세 " + done + " / " + targets.length + "개 읽음");
          }
        });
        var byId = {};
        targets.forEach(function (snapshot, index) { byId[snapshot.id] = details[index]; });
        snapshots = snapshots.map(function (snapshot) { return byId[snapshot.id] ? mergeSnapshots(snapshot, byId[snapshot.id]) : snapshot; });
      }
      // 매출처 그룹 공급가를 목록·상세 어디에서도 읽지 못했으면, 발주오라 화면 코드에서 읽고 저장하는 방식을 찾아 둡니다.
      if (products.length > 0 && snapshots.every(function (snapshot) { return snapshot.kind !== "product" || snapshot.groupPrice === undefined; })) {
        report.progress(0, 0, "발주오라 상품 화면 정보를 확인하는 중…");
        await discoverProductForm(products[0].id);
      }
      report.progress(0, 0, "발주오라 배송비 정책을 읽는 중…");
      var shippingPolicies = await loadShippingPolicies(policiesFromDetails);
      report.progress(0, snapshots.length, "DB센터로 결과를 보내는 중…");
      var batchSize = 400;
      for (var index = 0; index < snapshots.length || index === 0; index += batchSize) {
        var batch = snapshots.slice(index, index + batchSize);
        var first = index === 0;
        var last = index + batchSize >= snapshots.length;
        await sendResults(report, {
          final: last && !plan.sales && !plan.bundles,
          snapshots: batch,
          categories: first ? categories : undefined,
          shippingPolicies: first && shippingPolicies.length > 0 ? shippingPolicies : undefined,
          group: first ? group : undefined,
          diagnostics: last ? diagnostics({ group: group, categories: categories.length, products: products.length, bundles: snapshots.length - products.length, listInclude: state.listIncludeUsed || null, productCategories: listCategories ? "list" : "detail", withCategory: snapshots.filter(function (snapshot) { return Array.isArray(snapshot.categoryIds) && snapshot.categoryIds.length > 0; }).length }) : undefined
        });
        report.progress(Math.min(index + batchSize, snapshots.length), snapshots.length, "DB센터로 결과를 보내는 중…");
        if (last) break;
      }
      // 발주오라 묶음상품(1.16.0): 상품 다음에 묶음 목록·묶음마다 든 상품을 읽어 보냅니다(200개씩, 끝에 bundlesDone).
      var bundleRead = null;
      if (plan.bundles) {
        bundleRead = await readBundles(plan.bundles, report);
        for (var bundleIndex = 0; bundleIndex < bundleRead.bundles.length; bundleIndex += 200) {
          await sendResults(report, { final: false, bundles: bundleRead.bundles.slice(bundleIndex, bundleIndex + 200) });
        }
        await sendResults(report, {
          final: !plan.sales,
          bundlesDone: { complete: bundleRead.complete, error: bundleRead.error },
          diagnostics: diagnostics({ group: group, categories: categories.length, products: products.length, bundles: bundleRead.bundles.length, bundleReads: bundleRead.reads, listInclude: state.listIncludeUsed || null, productCategories: listCategories ? "list" : "detail" })
        });
      }
      // 판매·매출처도 함께(1.7.0): 이번에 읽은 상품의 과세 여부를 그대로 써서 상세를 다시 읽지 않습니다.
      var sales = null;
      if (plan.sales) {
        var taxMap = {};
        snapshots.forEach(function (snapshot) { if (typeof snapshot.isTaxable === "boolean") taxMap[snapshot.id] = snapshot.isTaxable; });
        sales = await runSales(plan.sales, report, { final: true, taxMap: taxMap });
      }
      return { received: snapshots.length, products: products.length, sales: sales, bundles: bundleRead ? bundleRead.bundles.length : null };
    }

    // DB센터 상품 이미지를 받아 발주오라 상품 등록·수정 화면과 같은 방식으로 발주오라 저장소에 올리고, imageUrls 에 넣을 값을 돌려줍니다.
    // (2026-11-23 운영: 예전 방식 { fileName, contentType, fileSize, category } 는 "kind should not be empty / size must not be less than 1"로 거절됨)
    async function uploadImage(item, code) {
      return uploadImageFrom(env.doogoOrigin + "/api/baljuora/runner/" + encodeURIComponent(code) + "/image/" + encodeURIComponent(item.productId), String(item.code || item.productId));
    }

    // DB센터 이미지(작업에 든 상품·묶음만)를 받아 발주오라 저장소에 올리고 imageUrls 에 넣을 값을 돌려줍니다(묶음 이미지 1.16.0도 같은 길).
    async function uploadImageFrom(sourceUrl, nameHint) {
      var response = await env.fetch(sourceUrl);
      if (!response.ok) {
        var failure = await response.json().catch(function () { return null; });
        throw SyncError((failure && failure.error && failure.error.message) || "DB센터 이미지를 받지 못했습니다.");
      }
      var blob = await response.blob();
      if (!blob || blob.size < 1) throw SyncError("DB센터 이미지 파일이 비어 있습니다. 이미지를 다시 올려 주세요.");
      if (!fitsProductImage(blob)) {
        // 발주오라는 상품 이미지를 JPG·PNG, 1MB 이하만 받으므로 WEBP·GIF나 큰 이미지는 이 창에서 JPG로 줄여 올립니다.
        if (typeof env.convertImage !== "function") throw SyncError("발주오라는 상품 이미지를 JPG·PNG, 1MB 이하만 받습니다. DB센터 이미지를 JPG 1MB 이하로 바꿔 다시 올려 주세요.");
        var original = { type: productImageType(blob.type), size: blob.size };
        blob = await env.convertImage(blob, PRODUCT_IMAGE.maxBytes);
        if (!fitsProductImage(blob)) throw SyncError("이미지를 JPG 1MB 이하로 바꾸지 못했습니다. 더 작은 JPG·PNG 이미지로 다시 올려 주세요.");
        note("image:converted " + (original.type || "unknown") + (original.size > PRODUCT_IMAGE.maxBytes ? " >1MB" : ""), 200);
      }
      var type = productImageType(blob.type);
      var fileName = (String(nameHint || "").replace(/[^A-Za-z0-9_-]/g, "") || "product") + (type === "image/png" ? ".png" : ".jpg");
      var presignBody = { kind: PRODUCT_IMAGE.kind, fileName: fileName, contentType: type, size: blob.size, source: PRODUCT_IMAGE.source };
      var presign = unwrap(await sendAdaptive("POST", "files/presign", presignBody, null));
      if (!state.structure.filesPresign) state.structure.filesPresign = structureOf(presign);
      var target = isObject(presign) && !presign.uploadUrl && isObject(presign.data) ? presign.data : presign;
      var uploadUrl = isObject(target) ? target.uploadUrl || target.presignedUrl || target.signedUrl || target.putUrl || null : null;
      var file = isObject(target) && isObject(target.file) ? target.file : null;
      // 발주오라 화면은 올린 파일의 file.value 를 imageUrls 에 그대로 넣습니다(기존 이미지는 value = 주소).
      var value = file ? (typeof file.value === "string" && file.value) || (typeof file.url === "string" && file.url) || null : null;
      if (!value && isObject(target)) value = typeof target.fileUrl === "string" ? target.fileUrl : typeof target.publicUrl === "string" ? target.publicUrl : null;
      if (!uploadUrl) throw SyncError("발주오라 이미지 업로드 주소를 받지 못했습니다.");
      if (!value) throw SyncError("발주오라가 올릴 이미지의 주소를 알려 주지 않았습니다.");
      var headers = isObject(target.headers) ? Object.assign({}, target.headers) : { "Content-Type": type };
      var uploaded;
      try {
        uploaded = await env.fetch(uploadUrl, { method: "PUT", headers: headers, body: blob });
      } catch {
        throw SyncError("발주오라 저장소에 이미지를 올리지 못했습니다(연결 실패). 잠시 뒤 다시 동기화해 주세요.");
      }
      note("upload:image", uploaded.status);
      if (!uploaded.ok) throw SyncError("발주오라 저장소에 이미지를 올리지 못했습니다(" + uploaded.status + ").");
      return value;
    }

    // 썸네일(대표 이미지): 올린 이미지를 첫 이미지로, 나머지 이미지는 그대로 두고 발주오라 상품 수정 화면처럼 PUT products/:id {imageUrls} 로 저장합니다.
    async function applyImage(id, detail, item, result, code, checks) {
      var url = await uploadImage(item, code);
      var before = extractImages(detail);
      var images = [url].concat(before.slice(1).filter(function (value) { return value !== url; })).slice(0, PRODUCT_IMAGE.limit);
      if (checks) checks.image = { before: before[0] || null, sent: url };
      var body = { imageUrls: images };
      await sendAdaptive("PUT", "products/" + encodeURIComponent(id), body, currentProductValues(detail, ["name", "code", "supplyPrice", "categoryIds"]), {});
      if ("imageUrls" in body) result.applied.push("image");
      else result.skipped.push({ field: "image", reason: "발주오라가 이미지 칸(imageUrls)을 받지 않았습니다." });
    }

    async function applyPricing(id, detail, item, fields, result, context) {
      var body = {};
      var values = item.values;
      // 보내기 직전에 읽은 발주오라 값과 이미 같은 칸은 보내지 않고 '반영됨'으로 둡니다(예전 비교 기록으로 넣은 칸 포함).
      // 0원(비어 있음)으로는 발주오라 가격을 바꾸지 않습니다(변경 목록도 0원은 비교하지 않음).
      var same = {};
      var blank = {};
      var liveSupply = toNumber(detail.supplyPrice);
      var liveCost = extractPurchaseCost(detail);
      if (fields.indexOf("supplyPrice") >= 0) {
        if (liveSupply !== null && liveSupply === values.supplyPrice) same.supplyPrice = true;
        else if (values.supplyPrice > 0) body.supplyPrice = values.supplyPrice;
        else blank.supplyPrice = true;
      }
      if (fields.indexOf("consumerPrice") >= 0) body.consumerPrice = values.consumerPrice;
      // 매입원가는 가격 저장이 아니라 매입처 목록(productSuppliers)으로 보냅니다(위 buildProductSuppliers 설명).
      var supplierList = null;
      var costMissing = null;
      if (fields.indexOf("purchaseCost") >= 0 && values.purchaseCost !== null) {
        if (typeof liveCost === "number" && liveCost === values.purchaseCost) same.purchaseCost = true;
        else if (values.purchaseCost < 0) blank.purchaseCost = true;
        else {
          supplierList = buildProductSuppliers(detail, values.purchaseCost);
          if (!supplierList) {
            costMissing = !Array.isArray(detail.productSuppliers)
              ? "발주오라 상품 정보에서 매입처 목록을 읽지 못해 매입원가를 보내지 않았습니다."
              : detail.productSuppliers.length === 0
                ? "발주오라 상품에 매입처가 없어 매입원가를 보낼 곳이 없습니다(발주오라에서 매입처를 먼저 넣어 주세요)."
                : "발주오라 매입처 목록에 기본 매입처·매입원가·매입배송정책을 알 수 없는 줄이 있어 보내지 않았습니다(다른 매입처 값 보호).";
          }
        }
      }
      var groupList = null;
      var groupSame = false;
      var groupMissing = null;
      if (fields.indexOf("groupPrice") >= 0) {
        // 황금농부 공급가가 이미 수강생 단가와 같거나, 황금농부 줄이 없고 수강생 단가 = 일반공급가(공급가로 삼)이면 개별공급가 목록은 건드리지 않습니다.
        var current = extractGroupPrice(detail, context.group, context.groupKeyword);
        if ((typeof current === "number" && current === values.groupPrice) || (current === null && values.groupPrice === values.supplyPrice)) {
          groupSame = true;
        } else if (!(values.groupPrice > 0)) {
          blank.groupPrice = true;
        } else {
          groupList = buildSellerProductPrices(detail, context.group, context.groupKeyword, values.groupPrice);
          if (!groupList) {
            groupMissing = !Array.isArray(detail.prices)
              ? "발주오라 상품 정보에서 개별공급가 목록을 읽지 못해 보내지 않았습니다."
              : !context.group && extractGroupPrice(detail, context.group, context.groupKeyword) === null
                ? "발주오라에서 '" + context.groupKeyword + "' 매출처 그룹을 찾지 못했습니다."
                : "발주오라 개별공급가 목록에 대상이나 공급가를 알 수 없는 줄이 있어 보내지 않았습니다(다른 매출처 값 보호).";
          }
        }
      }
      // 공급가·소비자가·매입원가는 가격 저장으로, 개별공급가는 발주오라 상품 수정 화면처럼 PUT products/:id 로 따로 보냅니다.
      // 한쪽이 실패해도 다른 쪽 결과는 그대로 남깁니다(401은 그대로 중단).
      var pricingError = null;
      if (Object.keys(body).length > 0) {
        try {
          await sendAdaptive("PUT", "products/" + encodeURIComponent(id) + "/pricing", body, writable(detail), {});
        } catch (error) {
          if (error && error.status === 401) throw error;
          pricingError = error;
        }
      }
      var groupError = null;
      var groupSent = false;
      if (groupList) {
        var groupBody = { sellerProductPrices: groupList };
        // 발주오라가 다른 칸을 꼭 달라고 하면(예: "상품명은 문자열이어야 합니다.") 지금 값으로만 채워 다시 보냅니다(값은 바뀌지 않음).
        try {
          await sendAdaptive("PUT", "products/" + encodeURIComponent(id), groupBody, currentProductValues(detail), {});
          groupSent = Array.isArray(groupBody.sellerProductPrices);
        } catch (error) {
          if (error && error.status === 401) throw error;
          groupError = error;
        }
      }
      var costError = null;
      var costSent = false;
      if (supplierList) {
        var costBody = { productSuppliers: supplierList };
        try {
          await sendAdaptive("PUT", "products/" + encodeURIComponent(id), costBody, currentProductValues(detail), {});
          costSent = Array.isArray(costBody.productSuppliers);
        } catch (error) {
          if (error && error.status === 401) throw error;
          costError = error;
        }
      }
      fields.forEach(function (field) {
        if ((field === "groupPrice" && groupSame) || same[field]) { result.applied.push(field); return; }
        if (blank[field]) { result.skipped.push({ field: field, reason: "DB센터 값이 0원이라 보내지 않았습니다(발주오라 가격을 0원으로 바꾸지 않음)." }); return; }
        if (field === "purchaseCost" && values.purchaseCost === null) { result.skipped.push({ field: field, reason: "DB센터 원가가 비어 있어 보내지 않았습니다." }); return; }
        if (field === "purchaseCost") {
          if (costMissing) { result.skipped.push({ field: field, reason: costMissing }); return; }
          if (costError) { result.skipped.push({ field: field, reason: describeError(costError) }); return; }
          if (!costSent) { result.skipped.push({ field: field, reason: "발주오라가 매입처 목록(productSuppliers)을 받지 않았습니다." }); return; }
          result.applied.push(field);
          return;
        }
        if (field === "groupPrice") {
          if (groupMissing) { result.skipped.push({ field: field, reason: groupMissing }); return; }
          if (groupError) { result.skipped.push({ field: field, reason: describeError(groupError) }); return; }
          if (!groupSent) { result.skipped.push({ field: field, reason: "발주오라가 개별공급가 목록(sellerProductPrices)을 받지 않았습니다." }); return; }
          result.applied.push(field);
          return;
        }
        if (pricingError) { result.skipped.push({ field: field, reason: describeError(pricingError) }); return; }
        if (!(field in body)) { result.skipped.push({ field: field, reason: "발주오라가 이 칸을 받지 않았습니다." }); return; }
        result.applied.push(field);
      });
    }

    // 발주오라 상품 카테고리 트리 맞추기: 지금 트리를 읽어 추가·이름 바꾸기만 더한 전체 트리를 발주오라 화면처럼 저장하고, 다시 읽어 확인합니다.
    // 원래 카테고리가 하나라도 안 보이면 오류로 알립니다(브랜드별 아래 포함 모든 카테고리를 그대로 보냄).
    async function applyCategoryTree(tree) {
      var ops = isObject(tree) && Array.isArray(tree.ops) ? tree.ops : [];
      var result = { applied: [], skipped: [], created: {}, categories: undefined, error: null, flat: null };
      var unresolved = function (reason) {
        ops.forEach(function (op) {
          var key = op.type === "rename" ? "r:" + op.baljuoraId : op.ref;
          if (!result.applied.some(function (entry) { return entry.key === key; }) && !result.skipped.some(function (entry) { return entry.key === key; })) result.skipped.push({ key: key, name: op.type === "rename" ? op.to : op.name, reason: reason });
        });
      };
      try {
        var before = treeRootsOf(await api("GET", "merchant/categories/tree"));
        if (!before) throw SyncError("발주오라 카테고리 트리를 읽지 못해 카테고리는 바꾸지 않았습니다.");
        if (!state.structure.categoryTree) state.structure.categoryTree = structureOf(before);
        var problem = treeShapeProblem(before);
        if (problem) throw SyncError("발주오라 카테고리 트리 모양이 예상과 달라(" + problem + ") 카테고리는 바꾸지 않았습니다.");
        var saved = planTreeSave(before, ops, tree.excludeNames || ["브랜드별"]);
        result.skipped = saved.skipped.slice();
        if (!saved.changed) {
          result.applied = saved.applied.map(function (entry) { return { key: entry.key, type: entry.type, name: entry.name }; });
          result.created = Object.assign({}, saved.linked);
          result.flat = flattenCategories(before);
          result.categories = result.flat;
          return result;
        }
        await api("POST", "merchant/categories/tree", { categories: treeSaveBody(saved.draft) });
        var after = treeRootsOf(await api("GET", "merchant/categories/tree"));
        if (!after) throw SyncError("카테고리를 저장했지만 다시 읽지 못했습니다. 발주오라 상품 카테고리 화면에서 확인해 주세요.");
        var check = verifyTreeSave(before, after, saved);
        result.created = check.created;
        result.flat = check.categories;
        result.categories = check.categories;
        var failedKeys = {};
        check.failed.forEach(function (entry) { failedKeys[entry.key] = true; result.skipped.push(entry); });
        result.applied = saved.applied.filter(function (entry) { return !failedKeys[entry.key]; }).map(function (entry) { return { key: entry.key, type: entry.type, name: entry.name }; });
        if (check.missing.length > 0) {
          result.error = "발주오라 카테고리를 저장한 뒤 원래 카테고리 " + check.missing.length + "개가 보이지 않습니다(" + check.missing.slice(0, 5).map(function (category) { return category.path; }).join(", ") + "). 발주오라 상품 카테고리 화면에서 바로 확인해 주세요.";
          state.errors.push({ path: "POST merchant/categories/tree", status: 0, messages: ["missing after save: " + check.missing.length] });
        }
      } catch (error) {
        if (error && error.status === 401) throw error;
        result.error = describeError(error);
        unresolved(result.error);
      }
      // 저장이 실패하거나 확인이 어긋나면 발주오라 카테고리 화면 코드가 바뀌었을 수 있어, 다음 수정을 위해 그 화면 코드 경로를 기술 정보로 남깁니다.
      if (result.error || result.skipped.some(function (entry) { return /저장 뒤/.test(entry.reason); })) await discoverCategoryPage();
      return result;
    }

    // 매출배송정책(배송비 정책): 발주오라 상품 수정 화면처럼 PUT products/:id 에 sellShippingPolicyId 를 보냅니다(2026-11-23 화면 코드 확인).
    // DB센터 배송 정책과 연결한 발주오라 정책이 없으면 보내지 않고 이유를 알립니다. 이미 같으면 보내지 않고 '반영됨'.
    async function applyShipping(id, detail, item, result) {
      var target = item.values.baljuoraShippingPolicyId;
      if (!target) {
        result.skipped.push({ field: "shippingPolicy", reason: "이 상품의 DB센터 배송 정책과 연결된 발주오라 매출배송정책이 없습니다(동기화 설정 > 배송비 정책 맞추기)." });
        return;
      }
      var live = typeof detail.sellShippingPolicyId === "string" ? detail.sellShippingPolicyId : isObject(detail.shippingPolicy) && typeof detail.shippingPolicy.id === "string" ? detail.shippingPolicy.id : null;
      if (live === target) { result.applied.push("shippingPolicy"); return; }
      var body = { sellShippingPolicyId: target };
      await sendAdaptive("PUT", "products/" + encodeURIComponent(id), body, null, {});
      if ("sellShippingPolicyId" in body) result.applied.push("shippingPolicy");
      else result.skipped.push({ field: "shippingPolicy", reason: "발주오라가 이 칸을 받지 않았습니다." });
    }

    // 상품 정보 저장(PUT products/:id/info)은 상품명이 꼭 있어야 합니다(2026-11-23 운영: 카테고리만 보내자 "상품명은 문자열이어야 합니다.").
    // 그래서 바꾸지 않는 칸도 지금 값(상품명·이미지·카테고리)을 함께 보내, 빠진 칸 때문에 발주오라 값이 지워지지 않게 합니다.
    // 썸네일은 applyImage 가 이 저장 뒤에 따로 저장합니다(여기서 보내는 '지금 이미지'가 새 썸네일을 되돌리지 않게 순서 고정).
    async function applyInfo(id, detail, item, fields, result, context) {
      var body = {};
      var sent = {};
      var baseKeys = [];
      var currentName = typeof detail.name === "string" ? detail.name : "";
      body.name = currentName || item.values.name;
      var categoryKey = categoryKeyOf(detail);
      if (Array.isArray(detail.categoryIds)) {
        body.categoryIds = detail.categoryIds.filter(function (value) { return typeof value === "string"; });
        baseKeys.push("categoryIds");
      }
      if (Array.isArray(detail.imageUrls)) {
        body.imageUrls = detail.imageUrls.filter(function (value) { return typeof value === "string"; });
        baseKeys.push("imageUrls");
      }
      var dropBase = function (key) { var index = baseKeys.indexOf(key); if (index >= 0) baseKeys.splice(index, 1); };
      if (fields.indexOf("name") >= 0 && item.values.name) {
        body.name = item.values.name;
        sent.name = "name";
      }
      if (fields.indexOf("category") >= 0) {
        // 같은 작업에서 발주오라에 새로 만든 카테고리(DB센터 카테고리 추가)로도 보낼 수 있습니다.
        var created = context && context.createdCategories && item.values.doogoCategoryId ? context.createdCategories["c:" + item.values.doogoCategoryId] : null;
        if (!item.values.categoryId && created) item.values.categoryId = created;
        var exactInfo = exactCategoryIds(item);
        if (exactInfo && exactInfo.length > 0) {
          // 카테고리 묶음 그대로(1.14.0)
          body[categoryKey] = categoryKey === "categoryIds" ? exactInfo : exactInfo[0];
          sent.category = categoryKey;
          dropBase(categoryKey);
        } else if (!item.values.categoryId) {
          result.skipped.push({ field: "category", reason: "DB센터 카테고리와 연결한 발주오라 카테고리가 없습니다(동기화 설정 > 카테고리 연결)." });
        } else if (categoryKey === "categoryIds") {
          // 상품에 붙은 브랜드별(제외한 카테고리) 아래 카테고리는 그대로 둡니다(2026-11-23 관리자 요청 "브랜드별은 특별히 제외").
          var keep = (Array.isArray(detail.categoryIds) ? detail.categoryIds : []).filter(function (categoryId) { return typeof categoryId === "string" && categoryId !== item.values.categoryId && context && context.preserveCategoryIds && context.preserveCategoryIds[categoryId]; });
          body.categoryIds = [item.values.categoryId].concat(keep);
          sent.category = categoryKey;
          dropBase(categoryKey);
        } else {
          body[categoryKey] = item.values.categoryId;
          sent.category = categoryKey;
          dropBase(categoryKey);
        }
      }
      if (Object.keys(sent).length === 0) return;
      var path = "products/" + encodeURIComponent(id) + "/info";
      try {
        await sendAdaptive("PUT", path, body, writable(detail));
      } catch (error) {
        // 함께 보낸 '지금 값' 칸(이미지·카테고리) 때문에 거절됐을 수 있어 그 칸만 빼고 한 번 더 보냅니다(상품명·바꾸는 칸은 그대로).
        var base = baseKeys.filter(function (key) { return key in body; });
        if (error.status !== 400 || base.length === 0) throw error;
        base.forEach(function (key) { delete body[key]; });
        await sendAdaptive("PUT", path, body, writable(detail));
      }
      Object.keys(sent).forEach(function (field) {
        if (sent[field] in body) result.applied.push(field);
        else result.skipped.push({ field: field, reason: "발주오라가 이 칸을 받지 않았습니다." });
      });
    }

    // 상품 카테고리(1.9.1, 2026-11-27 운영 절임배추 "발주오라에 저장된 카테고리가 다릅니다"): 1.3.0~1.9.0은 카테고리를 상품 정보 저장
    // (PUT products/:id/info)에 넣었는데, 발주오라는 그 칸을 오류 없이 버려(응답 200, 다시 읽어도 카테고리 그대로) 카테고리가 바뀌지 않았습니다.
    // 발주오라 상품 수정 화면 코드(2026-11-23 확인: 수정 본문에 categoryIds = 고른 카테고리 전체, 바뀐 칸만 PUT products/:id)와 같게 보냅니다.
    // - 지금 발주오라 카테고리가 이미 받을 카테고리(연결 카테고리 또는 그 아래)면 보내지 않고 '반영됨'(비교 기록이 틀려도 세부 카테고리를 뭉개지 않음)
    // - 상품에 붙은 브랜드별(제외한 카테고리) 아래 카테고리는 그대로 둡니다
    // - 상품 수정이 카테고리 칸을 받지 않으면("property categoryIds should not exist") 예전처럼 상품 정보 저장으로 한 번 보냅니다
    async function applyCategory(id, detail, item, result, context, checks) {
      var created = context && context.createdCategories && item.values.doogoCategoryId ? context.createdCategories["c:" + item.values.doogoCategoryId] : null;
      if (!item.values.categoryId && created) item.values.categoryId = created;
      // 1.14.0: 함께 넣은 카테고리가 있는 상품은 서버가 준 카테고리 묶음 그대로 보냅니다(브랜드별 카테고리까지 DB센터와 똑같이).
      var exact = exactCategoryIds(item);
      var target = exact && exact.length > 0 ? exact[0] : item.values.categoryId;
      if (!target) {
        result.skipped.push({ field: "category", reason: "DB센터 카테고리와 연결한 발주오라 카테고리가 없습니다(동기화 설정 > 카테고리 연결)." });
        return;
      }
      var flat = (context && context.categoryFlat) || [];
      var accept = exact && exact.length > 0 ? exact : [target].concat((Array.isArray(item.values.categoryIds) ? item.values.categoryIds : []).filter(function (categoryId) { return typeof categoryId === "string" && categoryId && categoryId !== target; }));
      checks.category = { accept: accept, flat: flat, exact: Boolean(exact && exact.length > 0) };
      // 상세를 include 없이 읽었으면(include 거절) 카테고리 칸이 비어 올 수 있어, 브랜드 카테고리를 지우지 않게 보내지 않습니다.
      var live = state.includeOk === false ? undefined : extractCategoryIds(detail);
      if (live === undefined) {
        result.skipped.push({ field: "category", reason: "발주오라 상품의 지금 카테고리를 읽지 못해 보내지 않았습니다(다른 카테고리가 지워지지 않게). 발주오라 상품 수정 화면에서 바꿔 주세요." });
        return;
      }
      if (checks.category.exact ? categorySetCovers(live, accept, flat) : categoryCovers(live, accept, flat)) {
        result.applied.push("category");
        return;
      }
      var categoryKey = categoryKeyOf(detail);
      var body = {};
      if (checks.category.exact) {
        body[categoryKey] = categoryKey === "categoryIds" ? accept.slice() : target;
      } else if (categoryKey === "categoryIds") {
        var keep = live.filter(function (categoryId) { return categoryId !== target && context && context.preserveCategoryIds && context.preserveCategoryIds[categoryId]; });
        body.categoryIds = [target].concat(keep);
      } else {
        body[categoryKey] = target;
      }
      try {
        await sendAdaptive("PUT", "products/" + encodeURIComponent(id), body, null, {});
      } catch (error) {
        if (error && error.status === 401) throw error;
        if (!(error && error.status === 400 && !(categoryKey in body))) throw error;
      }
      if (categoryKey in body) {
        result.applied.push("category");
        return;
      }
      await applyInfo(id, detail, item, ["category"], result, context);
    }

    // 상품 정보 칸(1.9.0): 발주오라 상품 수정 화면처럼 PUT products/:id 에 바뀐 칸만 보냅니다. 이미 같은 칸은 보내지 않고 '반영됨'.
    // 한꺼번에 보내다 거절되면 칸마다 따로 보내 어느 칸이 문제인지 찾고, 판매 상태(품절·도매몰 노출)를 받지 않으면 PUT products/:id/status 로 보냅니다.
    // 저장된 값 확인은 DB센터가 저장 뒤 다시 읽은 상품으로 합니다.
    async function applyExtras(id, detail, item, fields, result) {
      var extra = isObject(item.values.extra) ? item.values.extra : {};
      var path = "products/" + encodeURIComponent(id);
      var source = currentProductValues(detail, ["name", "code", "supplyPrice", "categoryIds"]);
      var keysByField = {};
      var parts = {};
      var body = {};
      fields.forEach(function (field) {
        var part = extraBodyFor(field, extra, detail);
        if (!part) {
          result.skipped.push({ field: field, reason: field === "certification" ? "인증은 발주오라에서 인증번호와 함께 고쳐 주세요(DB센터에서 보내지 않음)." : "보낼 값을 알 수 없습니다." });
          return;
        }
        var keys = Object.keys(part);
        if (keys.every(function (key) { return sameExtraValue(detail[key], part[key]); })) {
          result.applied.push(field);
          return;
        }
        keysByField[field] = keys;
        parts[field] = part;
        keys.forEach(function (key) { body[key] = part[key]; });
      });
      var pending = Object.keys(keysByField);
      if (pending.length === 0) return;
      var statusLeft = [];
      var settle = function (sent, list) {
        list.forEach(function (field) {
          if (keysByField[field].every(function (key) { return key in sent; })) result.applied.push(field);
          else if (STATUS_KEYS[field]) statusLeft.push(field);
          else result.skipped.push({ field: field, reason: "발주오라가 이 칸(" + keysByField[field].join(", ") + ")을 받지 않았습니다." });
        });
      };
      try {
        await sendAdaptive("PUT", path, body, source, {});
        settle(body, pending);
      } catch (error) {
        if (error && error.status === 401) throw error;
        if (pending.length === 1) {
          if (STATUS_KEYS[pending[0]] && error && error.status === 400) statusLeft.push(pending[0]);
          else result.skipped.push({ field: pending[0], reason: describeError(error) });
        } else {
          for (var index = 0; index < pending.length; index += 1) {
            var field = pending[index];
            // 처음 보낸 본문은 sendAdaptive가 받지 않는 칸을 지웠을 수 있어, 그 칸의 원래 값으로 다시 만듭니다.
            var single = Object.assign({}, parts[field]);
            try {
              await sendAdaptive("PUT", path, single, source, {});
              settle(single, [field]);
            } catch (fieldError) {
              if (fieldError && fieldError.status === 401) throw fieldError;
              if (STATUS_KEYS[field] && fieldError && fieldError.status === 400) statusLeft.push(field);
              else result.skipped.push({ field: field, reason: describeError(fieldError) });
            }
          }
        }
      }
      if (statusLeft.length === 0) return;
      var statusBody = {};
      statusLeft.forEach(function (field) { statusBody[STATUS_KEYS[field]] = extra[STATUS_KEYS[field]]; });
      try {
        await sendAdaptive("PUT", path + "/status", statusBody, null, {});
        statusLeft.forEach(function (field) {
          if (STATUS_KEYS[field] in statusBody) result.applied.push(field);
          else result.skipped.push({ field: field, reason: "발주오라가 판매 상태 칸(" + STATUS_KEYS[field] + ")을 받지 않았습니다." });
        });
      } catch (statusError) {
        if (statusError && statusError.status === 401) throw statusError;
        statusLeft.forEach(function (field) { result.skipped.push({ field: field, reason: describeError(statusError) }); });
      }
    }

    // 신규 등록 때 복사할 발주오라 상품 고르기(1.8.0, 2026-11-25 프로세스 점검): 새 상품은 복사한 상품의 매입처 줄(매입처·매입원가·매입배송정책)을
    // 그대로 쓰므로, 매입처가 다른 상품을 복사하면 발주가 엉뚱한 매입처로 갑니다. 복사할 상품의 기본 매입처가 DB센터 매입처명과 같은지 보고,
    // 다르면 발주오라에서 같은 매입처 상품을 찾아 복사합니다. 같은 매입처 상품이 없으면 등록하지 않고 이유를 알립니다.
    // 복사할 상품 상세는 같은 작업에서 한 번만 읽습니다(같은 매입처 새 상품이 여러 개면 같은 상품을 복사함, 읽은 값은 고치지 않고 복사해 씀).
    function templateDetail(context, id) {
      if (!context.templateCache) context.templateCache = {};
      if (!context.templateCache[id]) {
        context.templateCache[id] = getDetail(id).catch(function (error) {
          delete context.templateCache[id];
          throw error;
        });
      }
      return context.templateCache[id];
    }

    async function pickCreateTemplate(item, context) {
      var wantKey = supplierNameKey(item.supplierName);
      var template = null;
      if (item.templateId) {
        // 복사할 상품을 발주오라에서 지웠으면(404) 같은 매입처 상품을 찾아봅니다. 그 밖의 오류(로그인 만료 등)는 그대로 멈춥니다.
        try { template = await templateDetail(context, item.templateId); } catch (error) { if (!error || error.status !== 404) throw error; }
      }
      // DB센터 상품에 매입처가 없으면 비교할 수 없어 설정 복사용 상품을 그대로 씁니다(예전과 같음).
      if (!wantKey) {
        if (!template) throw SyncError("새 상품의 매입처·배송정책을 복사할 발주오라 상품이 없습니다. DB센터 동기화 설정에서 '설정 복사용 상품코드'를 정하거나, 같은 매입처 상품을 먼저 연결해 주세요.");
        return template;
      }
      var templateName = template ? defaultSupplierName(template) : null;
      if (template && templateName && supplierNameKey(templateName) === wantKey) return template;
      // 매입처 이름을 읽지 못했어도 DB센터에서 같은 매입처로 연결된 상품이면 그대로 씁니다.
      if (template && !templateName && item.templateMatch === "supplier") return template;
      var sameId = context.supplierTemplates ? context.supplierTemplates[wantKey] : null;
      if (sameId && (!template || sameId !== template.id)) {
        var same = await templateDetail(context, sameId);
        var sameName = defaultSupplierName(same);
        if (isObject(same) && (!sameName || supplierNameKey(sameName) === wantKey)) return same;
      }
      throw SyncError("발주오라에 '" + item.supplierName + "' 매입처 상품이 없어 신규 등록을 멈췄습니다" + (templateName ? "(설정 복사용 상품의 매입처는 '" + templateName + "')" : "") + ". 다른 매입처로 등록되면 발주가 엉뚱한 매입처로 갑니다. 발주오라에서 이 매입처를 만들고 첫 상품을 1개 직접 등록한 뒤, DB센터에서 '발주오라 상품 불러오기(비교)'를 하고 다시 동기화해 주세요.");
    }

    async function pushItem(item, plan, context, code) {
      var result = { productId: item.productId, action: item.action, ok: false, baljuoraId: item.baljuoraId, code: item.code, applied: [], skipped: [], snapshot: null, error: null };
      // 상세를 읽은 뒤 이 상품에 보낸 저장 요청 수(상품 3개를 함께 보내도 이 상품 것만 셈) — 하나도 없으면 다시 읽지 않습니다.
      var writesAtDetail = null;
      try {
        var id = item.baljuoraId;
        var detail;
        var fields = item.fields.slice();
        if (item.action === "create") {
          // 같은 상품코드가 이미 발주오라에 있으면 새로 만들지 않습니다(중복 등록 방지).
          if (context.existingCodes && item.code && context.existingCodes[String(item.code).toUpperCase()]) {
            throw SyncError("발주오라에 같은 상품코드(" + item.code + ")가 이미 있습니다. DB센터에서 '발주오라 상품 불러오기'를 다시 한 뒤 동기화해 주세요.");
          }
          // 발주오라는 상품명이 같은 상품을 새로 받지 않습니다("이미 존재하는 상품 명 입니다", 2026-11-27 운영). 보내기 전에 알아보고 고칠 방법을 알립니다.
          var sameName = context.existingNames ? context.existingNames[productNameKey(item.values.name || item.name)] : null;
          if (sameName) throw SyncError(duplicateNameMessage(item, sameName));
          var template = await pickCreateTemplate(item, context);
          var body = buildCreateBody(template, item);
          var created;
          try {
            created = unwrap(await sendAdaptive("POST", "products", body, writable(template)));
          } catch (createError) {
            if (createError && createError.status === 400 && messagesOf(createError).some(function (message) { return /이미\s*존재하는\s*상품\s*명/.test(message); })) throw SyncError(duplicateNameMessage(item, null));
            throw createError;
          }
          if (!state.structure.productCreate) state.structure.productCreate = structureOf(created);
          id = isObject(created) ? created.id || (isObject(created.product) ? created.product.id : null) : null;
          if (typeof id !== "string") throw SyncError("발주오라가 새 상품 id를 돌려주지 않았습니다. 발주오라 상품 목록에서 등록됐는지 확인해 주세요.");
          result.baljuoraId = id;
          ["name", "supplyPrice", "consumerPrice", "purchaseCost", "category"].forEach(function (field) {
            var key = field === "category" ? categoryKeyOf(template) : field;
            if (key in body && fields.indexOf(field) >= 0) result.applied.push(field);
          });
          // 상품 정보 칸은 등록 본문에 넣어 보내고, 등록 뒤 다시 읽은 값과 비교해(applyExtras) 같으면 반영됨, 발주오라가 등록 때
          // 받지 않았거나 조용히 버린 칸만 PUT products/:id(판매 상태는 /status)로 한 번 더 보냅니다.
          fields = fields.filter(function (field) { return result.applied.indexOf(field) < 0; });
          detail = await getDetail(id);
        } else {
          if (!id) throw SyncError("연결된 발주오라 상품이 없습니다.");
          detail = await getDetail(id);
        }
        writesAtDetail = state.writesById[id] || 0;
        if (isObject(detail) && groupArrayKeys(detail).length === 0) await discoverProductForm(id);
        var priceFields = fields.filter(function (field) { return PRICE_FIELDS.indexOf(field) >= 0; });
        var infoFields = fields.filter(function (field) { return INFO_FIELDS.indexOf(field) >= 0; });
        // 가격과 상품 정보는 따로 저장합니다. 한쪽이 실패해도 다른 쪽에서 반영된 칸은 '반영됨'으로 남기고, 실패한 칸만 사유와 함께 알립니다.
        var markFailed = function (list, error) {
          var reason = describeError(error);
          list.forEach(function (field) {
            if (result.applied.indexOf(field) < 0 && !result.skipped.some(function (entry) { return entry.field === field; })) result.skipped.push({ field: field, reason: reason });
          });
        };
        if (priceFields.length) {
          try { await applyPricing(id, detail, item, priceFields, result, context); } catch (error) { if (error && error.status === 401) throw error; markFailed(priceFields, error); }
        }
        if (infoFields.length) {
          try { await applyInfo(id, detail, item, infoFields, result, context); } catch (error) { if (error && error.status === 401) throw error; markFailed(infoFields, error); }
        }
        var checks = {};
        // 카테고리는 상품명 저장(…/info, 지금 카테고리를 함께 보냄) 뒤에 상품 수정(PUT products/:id)으로 보냅니다.
        if (fields.indexOf("category") >= 0) {
          try { await applyCategory(id, detail, item, result, context, checks); } catch (error) { if (error && error.status === 401) throw error; markFailed(["category"], error); }
        }
        if (fields.indexOf("image") >= 0) {
          try { await applyImage(id, detail, item, result, code, checks); } catch (error) { if (error && error.status === 401) throw error; markFailed(["image"], error); }
        }
        if (fields.indexOf("shippingPolicy") >= 0) {
          try { await applyShipping(id, detail, item, result); } catch (error) { if (error && error.status === 401) throw error; markFailed(["shippingPolicy"], error); }
        }
        var extraFields = fields.filter(function (field) { return EXTRA_FIELDS.indexOf(field) >= 0; });
        if (extraFields.length) {
          try { await applyExtras(id, detail, item, extraFields, result); } catch (error) { if (error && error.status === 401) throw error; markFailed(extraFields, error); }
        }
        // 상세를 읽은 뒤 이 상품에 저장 요청을 하나도 보내지 않았으면(모든 칸이 이미 같음) 방금 읽은 상세를 그대로 써서 발주오라 요청을 줄입니다.
        var untouched = writesAtDetail !== null && (state.writesById[id] || 0) === writesAtDetail;
        var after = normalizeProduct(untouched && isObject(detail) ? detail : await getDetail(id), context);
        if (after) {
          verifyApplied(result, item, after, checks);
          result.snapshot = after;
          result.code = after.code || result.code;
        }
        // 수강생 단가(황금농부 그룹 공급가)·카테고리를 저장하지 못했으면 다음 고칠 때 쓸 수 있게 발주오라 저장 코드를 찾아 둡니다.
        if (result.skipped.some(function (entry) { return entry.field === "groupPrice"; })) await discoverProductForm(id);
        else if (item.action === "update" && result.skipped.some(function (entry) { return entry.field === "category"; })) await discoverProductForm(id, ["categoryIds", "categories"]);
        result.ok = result.applied.length > 0 || item.action === "create";
        if (!result.ok && !result.error) result.error = result.skipped.map(function (entry) { return entry.reason; }).join(" / ") || "바뀐 칸이 없습니다.";
      } catch (error) {
        result.error = describeError(error);
      }
      return result;
    }

    async function runPush(plan, report, code) {
      var bundleCount = Array.isArray(plan.bundleItems) ? plan.bundleItems.length : 0;
      var current = { done: 0, total: plan.items.length + bundleCount, label: "" };
      watchThrottle(report, current);
      report.progress(0, plan.items.length, "발주오라 매출처 그룹을 확인하는 중…");
      var group = plan.groupId ? { id: plan.groupId, name: plan.groupKeyword } : null;
      if (plan.items.some(function (item) { return item.fields.indexOf("groupPrice") >= 0; }) && !group) group = await findGroup(plan.groupKeyword);
      // createdIds·createdImages·createdCategoryIds(1.16.0): 같은 작업에서 새로 등록한 상품(DB센터 id → 발주오라 id·첫 이미지·카테고리) — 묶음상품에 씀
      var context = { group: group, groupKeyword: plan.groupKeyword, existingCodes: null, supplierTemplates: null, createdCategories: {}, preserveCategoryIds: null, createdIds: {}, createdImages: {}, createdCategoryIds: {} };
      var categoriesNow = null;
      // 1) DB센터 → 발주오라 상품 카테고리 맞추기(추가·이름 바꾸기)를 상품보다 먼저 합니다.
      if (isObject(plan.categoryTree) && Array.isArray(plan.categoryTree.ops) && plan.categoryTree.ops.length > 0) {
        report.progress(0, plan.items.length, "발주오라 상품 카테고리를 맞추는 중…");
        var treeResult = await applyCategoryTree(plan.categoryTree);
        context.createdCategories = Object.assign({}, treeResult.created);
        categoriesNow = treeResult.flat;
        var treeLine = "카테고리 맞추기: 반영 " + treeResult.applied.length + "건" + (treeResult.skipped.length ? " · 못 한 것 " + treeResult.skipped.length + "건" : "");
        report.log((treeResult.error || treeResult.skipped.length ? "✕ " : "✓ ") + treeLine + (treeResult.error ? " — " + treeResult.error : ""), Boolean(treeResult.error || treeResult.skipped.length));
        treeResult.skipped.slice(0, 5).forEach(function (entry) { report.log("  · " + entry.name + ": " + entry.reason, true); });
        await sendResults(report, { final: false, items: [], categoryTree: { applied: treeResult.applied, skipped: treeResult.skipped, created: treeResult.created, categories: treeResult.categories, error: treeResult.error } });
      }
      // 2) 상품 카테고리를 보낼 때 상품에 붙은 브랜드별 아래 카테고리는 지우지 않게 지금 발주오라 트리에서 찾아 둡니다.
      if (plan.items.some(function (item) { return item.fields.indexOf("category") >= 0; })) {
        if (!categoriesNow) categoriesNow = await loadCategories();
        context.preserveCategoryIds = excludedTreeIds(categoriesNow || [], plan.categoryExclude || ["브랜드별"]);
        // 지금 카테고리가 연결 카테고리의 아래 카테고리인지 보고(보내지 않음), 오류 문구에 카테고리 이름을 쓰려고 트리를 둡니다.
        context.categoryFlat = categoriesNow || [];
      }
      if (plan.items.some(function (item) { return item.action === "create"; })) {
        report.progress(0, plan.items.length, "같은 상품코드·같은 매입처 상품이 발주오라에 있는지 확인하는 중…");
        var listed = await listAllProducts();
        context.existingCodes = {};
        // 상품명 → 그 이름의 발주오라 상품(발주오라는 같은 이름 상품을 새로 받지 않음, 1.9.2)
        context.existingNames = {};
        // 매입처(이름) → 그 매입처의 발주오라 상품 id: 신규 등록 때 같은 매입처 상품을 복사합니다(묶음 상품 제외).
        context.supplierTemplates = {};
        listed.forEach(function (record) {
          if (!isObject(record)) return;
          var found = firstString(record, CODE_KEYS);
          if (found) context.existingCodes[found.value.toUpperCase()] = record.id;
          var nameKey = productNameKey(record.name);
          if (nameKey && !context.existingNames[nameKey]) context.existingNames[nameKey] = { id: typeof record.id === "string" ? record.id : null, code: found ? found.value : null };
          if (typeof record.id !== "string" || record.targetType === "bundle" || record.type === "bundle" || record.productType === "bundle") return;
          var key = supplierNameKey(defaultSupplierName(record));
          if (key && !context.supplierTemplates[key]) context.supplierTemplates[key] = record.id;
        });
      }
      var summary = { ok: 0, failed: 0 };
      var order = {};
      plan.items.forEach(function (entry, position) { order[entry.productId] = position; });
      var queue = createResultQueue(report, order);
      var concurrency = Math.max(1, Math.min(PUSH_CONCURRENCY, plan.items.length));
      var nextIndex = 0;
      var finished = 0;
      // 상품 3개를 함께 처리합니다(각 상품 안의 요청 순서는 그대로, 모든 요청은 같은 간격·429 쉬기를 함께 지킴).
      // DB센터에 결과를 보내지 못하면(취소·만료 등) 새 상품은 더 시작하지 않습니다.
      async function worker() {
        while (nextIndex < plan.items.length && !queue.error) {
          var index = nextIndex;
          nextIndex += 1;
          var item = plan.items[index];
          current.done = finished;
          current.label = (index + 1) + " / " + plan.items.length + " " + item.name;
          report.progress(finished, plan.items.length, (item.action === "create" ? "신규 등록 " : "수정 ") + (index + 1) + " / " + plan.items.length + " · " + item.name);
          var result;
          try {
            result = await pushItem(item, plan, context, code);
          } catch (error) {
            result = { productId: item.productId, action: item.action, ok: false, baljuoraId: item.baljuoraId, code: item.code, applied: [], skipped: [], snapshot: null, error: describeError(error) };
          }
          finished += 1;
          if (result.ok) summary.ok += 1; else summary.failed += 1;
          if (result.ok && item.action === "create" && typeof result.baljuoraId === "string") {
            context.createdIds[item.productId] = result.baljuoraId;
            var createdSnapshot = result.snapshot;
            if (createdSnapshot && Array.isArray(createdSnapshot.imageUrls) && createdSnapshot.imageUrls[0]) context.createdImages[item.productId] = createdSnapshot.imageUrls[0];
            if (createdSnapshot && Array.isArray(createdSnapshot.categoryIds) && createdSnapshot.categoryIds.length > 0) context.createdCategoryIds[item.productId] = createdSnapshot.categoryIds;
          }
          report.log((result.ok ? "✓ " : "✕ ") + item.name + (result.ok ? "" : " — " + result.error), !result.ok);
          queue.add(result);
        }
      }
      var workers = [];
      for (var slot = 0; slot < concurrency; slot += 1) workers.push(worker());
      await Promise.all(workers);
      // 묶음상품(1.16.0): 상품을 다 보낸 뒤(같은 작업에서 새로 등록한 상품도 묶을 수 있게)
      if (bundleCount > 0 && !queue.error) {
        current.done = plan.items.length;
        var bundled = await runBundles(plan, report, context, code, current);
        summary.bundlesOk = bundled.ok;
        summary.bundlesFailed = bundled.failed;
      }
      await queue.finish({ diagnostics: diagnostics({ group: group, items: plan.items.length, ok: summary.ok, failed: summary.failed, concurrency: concurrency, bundles: bundleCount, bundlesOk: summary.bundlesOk || 0, bundlesFailed: summary.bundlesFailed || 0 }) });
      var bundleText = bundleCount > 0 ? " · 묶음상품 성공 " + (summary.bundlesOk || 0) + "개 · 실패 " + (summary.bundlesFailed || 0) + "개" : "";
      report.progress(current.total, current.total, "완료: " + (plan.items.length > 0 || bundleCount === 0 ? "성공 " + summary.ok + "개 · 실패 " + summary.failed + "개" : "") + bundleText);
      return summary;
    }

    // ─── 묶음상품(1.16.0) ───────────────────────────────────────────────────────
    function bundlePath(id, suffix) {
      return BUNDLE_PATH + "/" + encodeURIComponent(id) + (suffix || "");
    }

    // 묶음 상세(묶음에 든 상품까지): with-relations 주소가 없으면(404·400) 기본 상세로
    async function getBundle(id) {
      var detail;
      try {
        detail = unwrap(await api("GET", bundlePath(id, "/with-relations")));
      } catch (error) {
        if (error.status !== 404 && error.status !== 400) throw error;
        detail = unwrap(await api("GET", bundlePath(id)));
      }
      if (!state.structure.bundleDetail && isObject(detail)) state.structure.bundleDetail = structureOf(detail);
      return bundleRecordOf(detail) || detail;
    }

    // 발주오라 묶음상품 읽기(비교): 목록 → 목록에 상품이 없거나 모자란 묶음은 상세(with-relations)로.
    // step.relations "changed"면 예전에 읽은 묶음(step.known, 같은 updatedAt)은 상세를 다시 읽지 않고 서버가 예전 상품 목록을 씀(cached).
    async function readBundles(step, report) {
      var out = { bundles: [], complete: false, error: null, reads: 0 };
      try {
        report.progress(0, 0, "발주오라 묶음상품 목록을 읽는 중…");
        var raw = await listAll(BUNDLE_PATH, {}, { limit: 100, onStructure: function (shape) { state.structure.bundleList = shape; } });
        var list = raw.map(function (record) { return normalizeBundle(bundleRecordOf(record) || record); }).filter(Boolean);
        var known = step && isObject(step.known) ? step.known : {};
        var all = !step || step.relations !== "changed";
        var listed = function (bundle) { return bundle.productIds !== undefined && (typeof bundle.productCount !== "number" || bundle.productCount === bundle.productIds.length); };
        var targets = list.filter(function (bundle) {
          if (listed(bundle)) return false;
          if (all || !(bundle.id in known)) return true;
          return Boolean(bundle.updatedAt && known[bundle.id] && known[bundle.id] !== bundle.updatedAt);
        });
        var done = 0;
        var details = await mapLimit(targets, 4, async function (bundle) {
          try {
            return normalizeBundle(await getBundle(bundle.id));
          } catch (error) {
            if (error.status !== 404) state.errors.push({ path: "GET merchant/bundle-products/:id/with-relations", status: error.status || 0, messages: messagesOf(error).slice(0, 3) });
            return null;
          } finally {
            done += 1;
            if (done % 20 === 0 || done === targets.length) report.progress(done, targets.length, "발주오라 묶음상품 " + done + " / " + targets.length + "개 읽음");
          }
        });
        var byId = {};
        targets.forEach(function (bundle, index) { if (details[index]) byId[bundle.id] = details[index]; });
        out.reads = targets.length;
        out.bundles = list.map(function (bundle) {
          var detail = byId[bundle.id];
          if (detail) return Object.assign({}, bundle, detail, { productIds: detail.productIds !== undefined ? detail.productIds : bundle.productIds });
          if (listed(bundle)) return bundle;
          var copy = Object.assign({}, bundle);
          delete copy.productIds;
          copy.cached = true;
          return copy;
        });
        out.complete = true;
      } catch (error) {
        out.error = describeError(error);
        state.errors.push({ path: "GET " + BUNDLE_PATH, status: error.status || 0, messages: messagesOf(error).slice(0, 3) });
      }
      return out;
    }

    // 발주오라 묶음 등록 본문 모양 알아내기(작업마다 한 번): 읽은 묶음 상세 + 일부러 거절되는 확인 요청
    async function learnBundleShape(sampleId) {
      if (state.bundleShape) return state.bundleShape;
      var read = null;
      if (sampleId) {
        try {
          read = bundleReadShape(await getBundle(sampleId));
        } catch (error) {
          state.errors.push({ path: "GET merchant/bundle-products/:id (sample)", status: error.status || 0, messages: messagesOf(error).slice(0, 3) });
        }
      }
      var probeBody = bundleProbeBody();
      var probe = null;
      try {
        var accepted = unwrap(await api("POST", BUNDLE_PATH, probeBody));
        // 확인 요청을 받아들였다면(예상 밖) 만들어진 것을 바로 지웁니다.
        var stray = isObject(accepted) ? (typeof accepted.id === "string" ? accepted.id : isObject(accepted.bundleProduct) ? accepted.bundleProduct.id : null) : null;
        if (typeof stray === "string") {
          try { await api("DELETE", bundlePath(stray)); } catch (error) { state.errors.push({ path: "DELETE merchant/bundle-products/:id (확인 요청)", status: error.status || 0, messages: messagesOf(error).slice(0, 3) }); }
        }
        probe = { accepted: true };
      } catch (error) {
        if (error.status === 400 || error.status === 422) probe = analyzeBundleProbe(messagesOf(error));
        else state.errors.push({ path: "POST merchant/bundle-products (확인 요청)", status: error.status || 0, messages: messagesOf(error).slice(0, 3) });
      }
      var shape = decideBundleShape(probe, read, Object.keys(probeBody));
      state.bundleShape = shape;
      state.structure.bundleShape = { source: shape.source, nameKey: shape.nameKey, products: shape.products, category: shape.category, image: shape.image, required: shape.required, mentioned: shape.mentioned, read: read, probeMessages: probe && probe.messages ? probe.messages.slice(0, 30) : undefined };
      return shape;
    }

    // 이름이 같은 발주오라 묶음(새로 등록 직전 확인 — 비교 뒤 발주오라에서 직접 만든 묶음이 있으면 또 만들지 않음)
    async function bundleNamesNow(force) {
      if (state.bundleNames && !force) return state.bundleNames;
      var names = {};
      var raw = await listAll(BUNDLE_PATH, {}, { limit: 100 });
      raw.forEach(function (record) {
        var bundle = normalizeBundle(bundleRecordOf(record) || record);
        if (bundle && bundle.name && !names[bundleNameKey(bundle.name)]) names[bundleNameKey(bundle.name)] = { id: bundle.id, name: bundle.name };
      });
      state.bundleNames = names;
      return names;
    }

    // 묶음 저장: 받지 않는 칸은 빼고 다시(이름·상품 칸은 빼지 않음), 줄 안의 상품 id 칸 이름이 다르면(productId ↔ id) 바꿔 한 번 더
    async function sendBundle(method, path, body, protectedKeys) {
      for (var attempt = 0; attempt < 6; attempt += 1) {
        try {
          return await api(method, path, body);
        } catch (error) {
          if (error.status !== 400) throw error;
          var messages = messagesOf(error);
          var nested = nestedForbidden(messages).filter(function (entry) { return Array.isArray(body[entry.parent]) && body[entry.parent].some(function (row) { return isObject(row) && entry.key in row; }); });
          var idEntry = nested.find(function (entry) { return entry.key === "productId" || entry.key === "id"; });
          if (idEntry && !state.bundleIdSwapped) {
            state.bundleIdSwapped = true;
            var other = idEntry.key === "productId" ? "id" : "productId";
            body[idEntry.parent] = body[idEntry.parent].map(function (row) { var copy = Object.assign({}, row); copy[other] = copy[idEntry.key]; delete copy[idEntry.key]; return copy; });
            if (state.bundleShape && state.bundleShape.products) state.bundleShape.products.idKey = other;
            continue;
          }
          var extraNested = nested.filter(function (entry) { return entry.key !== "productId" && entry.key !== "id"; });
          if (extraNested.length > 0) {
            extraNested.forEach(function (entry) {
              body[entry.parent].forEach(function (row) { if (isObject(row)) delete row[entry.key]; });
              var products = state.bundleShape && state.bundleShape.products;
              if (products && products.exposedKey === entry.key) products.exposedKey = null;
              if (products && products.orderKey === entry.key) products.orderKey = null;
            });
            continue;
          }
          var forbidden = forbiddenProperties(messages).filter(function (name) { return name in body; });
          if (forbidden.some(function (name) { return protectedKeys.indexOf(name) >= 0; })) {
            state.errors.push({ path: method + " " + path.replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, ":id"), status: 400, messages: messages.slice(0, 8), sentKeys: Object.keys(body) });
            throw SyncError("발주오라가 묶음상품의 " + forbidden.join(", ") + " 칸을 받지 않았어요. 발주오라 묶음상품 화면이 바뀐 것 같아요 — DB센터에 알려 주세요.");
          }
          if (forbidden.length > 0) {
            forbidden.forEach(function (name) {
              delete body[name];
              if (state.bundleShape && state.bundleShape.category && state.bundleShape.category.key === name) state.bundleShape.category = null;
              if (state.bundleShape && state.bundleShape.image && state.bundleShape.image.key === name) state.bundleShape.image = null;
            });
            continue;
          }
          state.errors.push({ path: method + " " + path.replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, ":id"), status: 400, messages: messages.slice(0, 8), sentKeys: Object.keys(body) });
          throw error;
        }
      }
      throw SyncError("발주오라가 같은 오류를 계속 돌려줘 멈췄습니다(" + path + ").");
    }

    // 발주오라 묶음상품 등록 화면이 저장하는 코드를 찾아 기술 정보로 남깁니다(묶음 저장이 어긋났을 때 한 번 — 다음에 고칠 때 씀, 화면 코드만).
    async function discoverBundleForm(sampleId) {
      if (state.bundleDiscovery || !env.consoleOrigin || !env.pagePath) return;
      var out = state.bundleDiscovery = { pages: [], chunks: [], snippets: [] };
      try {
        var slug = String(env.pagePath).split("/").filter(Boolean)[0] || "";
        if (!slug) return;
        var candidates = ["/products/bundle/register", "/products/bundle/create", "/products/bundle/new", "/products/bundle"].concat(sampleId ? ["/products/bundle/detail/" + encodeURIComponent(sampleId)] : []);
        var found = [];
        for (var index = 0; index < candidates.length && found.length === 0; index += 1) {
          var shown = sampleId ? candidates[index].replace(encodeURIComponent(sampleId), ":id") : candidates[index];
          try {
            var response = await env.fetch(new URL("/" + slug + candidates[index], env.consoleOrigin).toString(), { headers: { RSC: "1" }, credentials: "include" });
            var text = await response.text();
            var chunks = chunkPathsOf(text);
            out.pages.push({ path: shown, status: response.status, chunks: chunks.length });
            found = chunks.filter(function (chunk) { return /bundle/i.test(chunk); });
          } catch (error) {
            out.pages.push({ path: shown, error: describeError(error) });
          }
        }
        out.chunks = found.slice(0, 8);
        var budget = 30000;
        for (var chunkIndex = 0; chunkIndex < out.chunks.length && chunkIndex < 4 && budget > 0; chunkIndex += 1) {
          try {
            var file = await env.fetch(new URL("/_next/" + out.chunks[chunkIndex], env.consoleOrigin).toString());
            if (!file.ok) continue;
            var code = await file.text();
            var pieces = codeSnippets(code, ["bundle-products", "BundleProducts", "isExposed", "mutateAsync", "onSubmit", "categoryIds", "imageUrl"], 700, 3);
            for (var pieceIndex = 0; pieceIndex < pieces.length && budget > 0; pieceIndex += 1) {
              budget -= pieces[pieceIndex].text.length;
              out.snippets.push({ chunk: out.chunks[chunkIndex].split("/").slice(-1)[0], anchor: pieces[pieceIndex].anchor, at: pieces[pieceIndex].at, text: pieces[pieceIndex].text });
            }
          } catch (error) {
            out.snippets.push({ chunk: out.chunks[chunkIndex], error: describeError(error) });
          }
        }
      } catch (error) {
        out.error = describeError(error);
      }
    }

    // 묶음 하나 보내기(새로 등록 · 고치기) → 다시 읽어 확인. context.createdIds = 같은 작업에서 새로 등록한 상품(DB센터 id → 발주오라 id)
    async function pushBundle(item, plan, context, code) {
      var result = { groupId: item.groupId, ok: false, action: item.action, baljuoraId: item.baljuoraId || null, snapshot: null, sentIds: [], applied: [], note: null, error: null };
      var createdId = null;
      try {
        var ids = [];
        var missing = [];
        (item.products || []).forEach(function (entry) {
          var id = entry.baljuoraId || (context.createdIds && context.createdIds[entry.productId]) || null;
          if (id) {
            if (ids.indexOf(id) < 0) ids.push(id);
          } else {
            missing.push(entry.name || entry.productId);
          }
        });
        if (missing.length > 0) throw SyncError("묶음에 든 상품 " + missing.length + "개가 아직 발주오라에 없어 보내지 않았어요(" + missing.slice(0, 3).join(", ") + "). 상품이 등록되면 다음 동기화 때 함께 묶어요.");
        if (ids.length === 0) throw SyncError("묶을 상품이 없어요.");
        result.sentIds = ids;
        var shape = await learnBundleShape(plan.bundleSample || item.baljuoraId || null);
        // 같은 작업에서 등록한 상품의 카테고리(categoryFromProduct)가 먼저, 없으면 서버가 정한 카테고리
        var fromProduct = item.categoryFromProduct && context.createdCategoryIds ? context.createdCategoryIds[item.categoryFromProduct] || null : null;
        var categoryIds = Array.isArray(fromProduct) && fromProduct.length > 0 ? fromProduct : Array.isArray(item.categoryIds) && item.categoryIds.length > 0 ? item.categoryIds : null;
        var image = null;
        if (item.image && typeof item.image.value === "string") image = item.image.value;
        else if (item.image && item.image.fromProduct) image = (context.createdImages && context.createdImages[item.image.fromProduct]) || null;
        else if (item.image && item.image.upload) {
          try {
            image = await uploadImageFrom(env.doogoOrigin + "/api/baljuora/runner/" + encodeURIComponent(code) + "/bundle-image/" + encodeURIComponent(item.groupId), "bundle-" + String(item.groupId).slice(0, 8));
          } catch (error) {
            result.note = "묶음 이미지를 올리지 못했어요: " + describeError(error);
          }
        }
        var body = buildBundleBody(shape, item, ids, categoryIds, image);
        var nameKey = shape.nameKey || "name";
        var productKey = shape.products ? shape.products.key : "products";
        var id = item.baljuoraId;
        if (item.action === "create") {
          var names = await bundleNamesNow(false);
          var same = names[bundleNameKey(item.name)];
          if (same) throw SyncError("발주오라에 이름이 같은 묶음상품 '" + same.name + "'이 이미 있어 새로 만들지 않았어요. DB센터 옵션 묶음 관리에서 '발주오라 묶음 읽고 비교'를 다시 하면 그 묶음과 짝지어져요.");
          var made = unwrap(await sendBundle("POST", BUNDLE_PATH, body, [nameKey, productKey]));
          if (!state.structure.bundleCreate) state.structure.bundleCreate = structureOf(made);
          id = isObject(made) ? (typeof made.id === "string" ? made.id : isObject(made.bundleProduct) && typeof made.bundleProduct.id === "string" ? made.bundleProduct.id : null) : null;
          if (!id) {
            var again = await bundleNamesNow(true);
            id = again[bundleNameKey(item.name)] ? again[bundleNameKey(item.name)].id : null;
          }
          if (!id) throw SyncError("발주오라가 새 묶음상품 id를 돌려주지 않았어요. 발주오라 묶음상품 리스트에서 등록됐는지 확인해 주세요.");
          createdId = id;
          result.baljuoraId = id;
          names[bundleNameKey(item.name)] = { id: id, name: item.name };
        } else {
          if (!id) throw SyncError("연결된 발주오라 묶음상품이 없어요.");
          await sendBundle("PATCH", bundlePath(id), body, [nameKey, productKey]);
        }
        var after = normalizeBundle(await getBundle(id));
        result.snapshot = after;
        var problems = [];
        if (nameKey in body && (!after || bundleNameKey(after.name) !== bundleNameKey(item.name))) problems.push("이름");
        if (productKey in body) {
          if (!after || after.productIds === undefined) problems.push("상품(다시 읽지 못함)");
          else if (!sameIdSet(after.productIds, ids)) problems.push("상품 구성(보낸 " + ids.length + "개 · 저장된 " + after.productIds.length + "개)");
        }
        if (problems.length > 0) {
          var tail = "";
          if (createdId) {
            try {
              await api("DELETE", bundlePath(createdId));
              result.baljuoraId = null;
              result.snapshot = null;
              tail = " 방금 만든 묶음은 지웠어요.";
            } catch {
              tail = " 방금 만든 묶음을 지우지 못했어요 — 발주오라 묶음상품 리스트에서 직접 지워 주세요.";
            }
          }
          await discoverBundleForm(plan.bundleSample || id);
          throw SyncError("발주오라 묶음상품에 " + problems.join(" · ") + "이 그대로 저장되지 않았어요." + tail);
        }
        if (nameKey in body) result.applied.push("name");
        if (productKey in body) result.applied.push("products");
        // 카테고리·이미지는 다시 읽은 값이 다르면 실패가 아니라 알림으로(이름·상품 구성은 맞게 저장됨)
        var softMisses = [];
        if (shape.category && shape.category.key in body) {
          var sentCategories = shape.category.array ? body[shape.category.key] : [body[shape.category.key]];
          if (after && Array.isArray(after.categoryIds) && !sameIdSet(after.categoryIds, sentCategories)) softMisses.push("카테고리");
          else result.applied.push("category");
        }
        if (shape.image && shape.image.key in body) {
          // 올린 파일 값과 다시 읽은 주소는 모양이 다를 수 있어(저장소 주소로 바꿔 줌) 이미지가 하나도 없을 때만 알림
          if (after && !after.imageUrl) softMisses.push("이미지");
          else result.applied.push("image");
        }
        if (softMisses.length > 0) result.note = (result.note ? result.note + " · " : "") + "발주오라 묶음상품에 " + softMisses.join("·") + "가 그대로 저장되지 않았어요 — 발주오라 묶음상품 화면에서 확인해 주세요.";
        result.ok = true;
      } catch (error) {
        result.error = describeError(error);
      }
      return result;
    }

    // 상품을 다 보낸 뒤 묶음상품을 하나씩 보냅니다(결과는 10개씩 DB센터로).
    async function runBundles(plan, report, context, code, current) {
      var list = Array.isArray(plan.bundleItems) ? plan.bundleItems : [];
      var tally = { ok: 0, failed: 0 };
      var pending = [];
      var flush = async function () {
        if (pending.length === 0) return;
        var batch = pending.splice(0, pending.length);
        await sendResults(report, { final: false, items: [], bundleResults: batch });
      };
      for (var index = 0; index < list.length; index += 1) {
        var item = list[index];
        current.label = "묶음상품 " + (index + 1) + " / " + list.length + " " + item.name;
        report.progress(current.done, current.total, (item.action === "create" ? "묶음상품 새로 등록 " : "묶음상품 고치기 ") + (index + 1) + " / " + list.length + " · " + item.name);
        var result;
        try {
          result = await pushBundle(item, plan, context, code);
        } catch (error) {
          if (error && error.status === 401) throw error;
          result = { groupId: item.groupId, ok: false, action: item.action, baljuoraId: item.baljuoraId || null, snapshot: null, sentIds: [], applied: [], note: null, error: describeError(error) };
        }
        current.done += 1;
        if (result.ok) tally.ok += 1; else tally.failed += 1;
        report.log((result.ok ? "✓ 묶음상품 " : "✕ 묶음상품 ") + item.name + (result.ok ? (result.note ? " — " + result.note : "") : " — " + result.error), !result.ok);
        pending.push(result);
        if (pending.length >= 10) await flush();
      }
      await flush();
      return tally;
    }

    // DB센터로 결과 보내기: 일시 오류(연결 끊김·DB센터 5xx·429)는 1·3·8초 뒤 다시 보냅니다(상품 결과·연결·판매 줄은 같은 것을 두 번 받아도 한 번으로 저장).
    // 마지막 결과를 다시 보냈는데 '이미 끝난 작업'(409)이면 앞서 보낸 것이 저장된 것이라 그대로 끝냅니다. 취소·만료(409)·없는 작업(404)은 바로 멈춥니다.
    async function sendResults(report, body) {
      for (var attempt = 0; ; attempt += 1) {
        try {
          state.stats.resultPosts += 1;
          return await report.results(body);
        } catch (error) {
          var status = error && typeof error.status === "number" ? error.status : 0;
          if (attempt > 0 && body && body.final && status === 409) return null;
          var transient = status === 0 || status === 408 || status === 429 || status >= 500;
          if (!transient || attempt >= RESULT_RETRY_WAITS_MS.length) throw error;
          state.stats.resultRetries += 1;
          await sleep(RESULT_RETRY_WAITS_MS[attempt]);
        }
      }
    }

    // 상품 결과를 모았다가(20개 또는 4초마다) 한 번에 하나씩 DB센터로 보냅니다. 보내는 동안에도 발주오라 쪽 상품 처리는 계속하고,
    // 마지막에 남은 결과와 진단 정보를 함께 보냅니다(order: 상품 id → 작업 순서, 같은 묶음 안에서 작업 순서대로).
    function createResultQueue(report, order) {
      var queue = { pending: [], chain: Promise.resolve(), busy: false, error: null, lastAt: clock() };
      function take() {
        var items = queue.pending.splice(0, queue.pending.length);
        if (order) items.sort(function (a, b) { return (order[a.productId] || 0) - (order[b.productId] || 0); });
        return items;
      }
      queue.add = function (result) {
        queue.pending.push(result);
        if (!queue.busy && !queue.error && (queue.pending.length >= RESULT_BATCH_SIZE || clock() - queue.lastAt >= RESULT_FLUSH_MS)) queue.send();
      };
      queue.send = function () {
        var items = take();
        if (items.length === 0) return;
        queue.busy = true;
        queue.lastAt = clock();
        queue.chain = queue.chain.then(function () {
          return sendResults(report, { final: false, items: items });
        }).then(function () {
          queue.busy = false;
          queue.lastAt = clock();
        }, function (error) {
          queue.busy = false;
          queue.error = error;
        });
      };
      queue.finish = async function (body) {
        await queue.chain;
        if (queue.error) throw queue.error;
        return sendResults(report, Object.assign({ final: true, items: take() }, body));
      };
      return queue;
    }

    function diagnostics(extra) {
      var discovery = state.discovery || state.categoryDiscovery || state.bundleDiscovery ? Object.assign({}, state.discovery || {}, state.categoryDiscovery ? { categoryPage: state.categoryDiscovery } : {}, state.bundleDiscovery ? { bundlePage: state.bundleDiscovery } : {}) : undefined;
      // throttled: 429(요청이 너무 많음)로 쉰 횟수, gapMs: 마지막 요청 간격 — 서버 로그로 발주오라 요청 제한을 확인합니다.
      // stats(1.9.2): 발주오라 요청 수·저장 요청 수·평균/최대 응답 시간·429로 함께 쉰 시간·동시 처리 수·DB센터 결과 보내기 횟수, 요청 제한 머리글 이름(값 없음)
      var stats = {
        requests: state.stats.requests,
        writes: state.writes,
        avgMs: state.stats.requests > 0 ? Math.round(state.stats.totalMs / state.stats.requests) : 0,
        maxMs: Math.round(state.stats.maxMs),
        pausedSeconds: Math.round(state.stats.pausedMs / 1000),
        floorMs: state.floorMs,
        concurrency: extra && typeof extra.concurrency === "number" ? extra.concurrency : 1,
        resultPosts: state.stats.resultPosts,
        resultRetries: state.stats.resultRetries,
        rateHeaders: Object.keys(state.stats.rateHeaders).slice(0, 8)
      };
      return { version: VERSION, at: new Date().toISOString(), structure: state.structure, endpoints: state.endpoints, errors: state.errors.slice(0, 30), extra: extra || {}, discovery: discovery, throttled: state.throttled, gapMs: state.gapMs, stats: stats };
    }

    return { api: api, refreshToken: refreshToken, runCompare: runCompare, runPush: runPush, runSales: runSales, listAll: listAll, pushItem: pushItem, readBundles: readBundles, pushBundle: pushBundle, learnBundleShape: learnBundleShape, diagnostics: diagnostics, state: state };
  }

  // ─── 화면(발주오라 창 오른쪽 아래 작은 패널) ─────────────────────────────────

  // 1.12.0: 이 창에 남는 동기화 버튼(아래 installResident)이 켜져 있으면 패널이 보이는 동안 버튼을 숨기고,
  // 패널을 접거나 닫으면 버튼을 다시 보여 줍니다(작업 중이면 버튼에 진행률).
  var activeResident = null;

  // ─── 결과 칸(1.22.0, 2026-12-05 관리자 요청 "성공은 파란색, 실패는 빨간색 '실패', 성공 몇 건 실패 몇 건") ──────────
  // DB센터가 만든 결과(report: {title, ok, failed, groups[{label, rows[{tone, text, count}]}], failures[{name, error}], moreFailures, note})를
  // 그대로 그립니다. 글자는 모두 textContent(받은 글자를 HTML로 해석하지 않음).
  var REPORT_BLUE = "#175cd3";
  var REPORT_RED = "#b42318";
  function reportNumber(value) {
    var number = Math.max(0, Math.round(Number(value) || 0));
    try { return number.toLocaleString("ko-KR"); } catch { return String(number); }
  }
  function reportElement(doc, tag, css, text) {
    var element = doc.createElement(tag);
    if (css) element.style.cssText = css;
    if (text !== undefined && text !== null) element.textContent = String(text);
    return element;
  }
  function reportPill(doc, text, tone) {
    var css = tone === "ok" ? "background:#eff4ff;color:" + REPORT_BLUE + ";border:1px solid #b2ccff"
      : tone === "fail" ? "background:#fef3f2;color:" + REPORT_RED + ";border:1px solid #fda29b"
        : "background:#f4f5f3;color:#5c605b;border:1px solid #dfe3dc";
    return reportElement(doc, "span", "display:inline-flex;align-items:center;min-height:26px;padding:0 10px;border-radius:999px;font-weight:800;font-size:13px;white-space:nowrap;" + css, text);
  }
  function reportLine(doc, tone, text) {
    var ok = tone !== "fail";
    var line = reportElement(doc, "div", "display:flex;align-items:flex-start;gap:6px;padding:6px 8px;border-radius:8px;font-size:12.5px;line-height:1.45;word-break:keep-all;overflow-wrap:anywhere;" + (ok ? "background:#f5f8ff;color:" + REPORT_BLUE : "background:#fff5f4;color:" + REPORT_RED));
    line.setAttribute("data-tone", ok ? "ok" : "fail");
    line.appendChild(ok
      ? reportElement(doc, "span", "flex:0 0 auto;font-weight:900", "✓")
      : reportElement(doc, "span", "flex:0 0 auto;padding:0 6px;border-radius:6px;background:" + REPORT_RED + ";color:#fff;font-weight:800;font-size:11.5px;line-height:18px", "실패"));
    line.appendChild(reportElement(doc, "span", "flex:1 1 auto;min-width:0", text));
    return line;
  }
  function renderReport(doc, box, data) {
    if (!box) return;
    box.textContent = "";
    if (!data || !Array.isArray(data.groups)) {
      box.style.display = "none";
      return;
    }
    box.style.display = "flex";
    var head = reportElement(doc, "div", "display:flex;flex-wrap:wrap;align-items:center;gap:6px");
    head.appendChild(reportElement(doc, "strong", "font-size:14px;margin-right:2px", data.title || "동기화 결과"));
    head.appendChild(reportPill(doc, "성공 " + reportNumber(data.ok) + "건", "ok"));
    head.appendChild(reportPill(doc, "실패 " + reportNumber(data.failed) + "건", Number(data.failed) > 0 ? "fail" : "none"));
    box.appendChild(head);
    data.groups.forEach(function (group) {
      if (!group || !Array.isArray(group.rows) || group.rows.length === 0) return;
      var section = reportElement(doc, "div", "display:flex;flex-direction:column;gap:4px");
      section.setAttribute("data-group", "");
      section.appendChild(reportElement(doc, "b", "font-size:12px;color:#454745", group.label || ""));
      group.rows.forEach(function (row) {
        if (row && row.text) section.appendChild(reportLine(doc, row.tone, row.text));
      });
      box.appendChild(section);
    });
    var failures = Array.isArray(data.failures) ? data.failures : [];
    if (failures.length > 0) {
      var list = reportElement(doc, "div", "display:flex;flex-direction:column;gap:4px");
      list.setAttribute("data-failures", "");
      list.appendChild(reportElement(doc, "b", "font-size:12px;color:" + REPORT_RED, "실패한 것과 까닭"));
      failures.forEach(function (failure) {
        if (!failure) return;
        list.appendChild(reportLine(doc, "fail", String(failure.name || "") + " — " + String(failure.error || "실패")));
      });
      if (Number(data.moreFailures) > 0) list.appendChild(reportElement(doc, "small", "color:" + REPORT_RED + ";font-size:12px", "외 " + reportNumber(data.moreFailures) + "건은 DB센터 운영 홈·발주오라 동기화 화면에서 볼 수 있어요."));
      box.appendChild(list);
    }
    if (data.note) box.appendChild(reportElement(doc, "small", "color:#6b6e6a;font-size:12px;line-height:1.5", data.note));
  }

  function renderKeep(doc, box, keepState, keeper) {
    if (!box) return;
    box.textContent = "";
    if (!keepState || !keepState.running) {
      box.style.display = "none";
      return;
    }
    box.style.display = "flex";
    var on = keepState.playing;
    var off = !keepState.wanted;
    box.style.background = on ? "#eef8e6" : off ? "#f4f5f3" : "#fff8e6";
    box.style.color = on ? "#1f4d00" : off ? "#454745" : "#6a4b00";
    box.setAttribute("data-state", on ? "on" : off ? "off" : "blocked");
    var label = on
      ? "다른 창을 봐도 계속돼요. 알림창에 '두고푸드 동기화 중'이 보여요(소리는 나지 않아요)." + (keepState.apple ? " 아이폰은 다른 앱으로 가면 잠시 멈출 수 있어요." : "")
      : off ? "백그라운드 유지가 꺼져 있어요. 다른 창을 보면 휴대폰이 이 창을 멈출 수 있어요."
        : "다른 창을 봐도 계속되게 하려면 아래를 한 번 눌러 주세요(이 창을 한 번도 누르지 않으면 브라우저가 막아요).";
    box.appendChild(reportElement(doc, "span", "flex:1 1 200px;min-width:0", label));
    var button = doc.createElement("button");
    button.type = "button";
    button.setAttribute("data-keep-action", on ? "off" : "on");
    button.textContent = on ? "끄기" : off ? "켜기" : "다른 창 봐도 계속하기";
    button.style.cssText = on
      ? "flex:0 0 auto;border:1px solid #c5d9b5;background:#fff;color:#1f4d00;border-radius:8px;padding:4px 10px;font-size:12.5px;font-weight:700;cursor:pointer"
      : "flex:0 0 auto;border:0;background:#163300;color:#9fe870;border-radius:8px;padding:6px 12px;font-size:13px;font-weight:800;cursor:pointer";
    button.addEventListener("click", function () {
      if (!keeper) return;
      if (on) keeper.turnOff(false);
      else void keeper.turnOn();
    });
    box.appendChild(button);
  }

  function createPanel(doc, options) {
    var settings = options || {};
    var old = doc.getElementById("doogo-sync-panel");
    if (old) old.remove();
    // 작업 패널은 '접기'(오른쪽 아래 동기화 버튼으로 줄어들고 작업은 계속), 고르기·정산 패널은 '닫기'(그만두기)
    var minimizable = Boolean(settings.minimize && activeResident);
    var closeLabel = minimizable ? "접기" : "닫기";
    var panel = doc.createElement("section");
    panel.id = "doogo-sync-panel";
    panel.setAttribute("role", "status");
    panel.style.cssText = "box-sizing:border-box;position:fixed;right:18px;bottom:18px;z-index:2147483647;width:min(420px,calc(100vw - 36px));max-height:70vh;display:flex;flex-direction:column;gap:10px;padding:16px 16px 14px;border:2px solid #163300;border-radius:16px;background:#fff;color:#0e0f0c;box-shadow:0 18px 50px rgba(0,0,0,.25);font:14px/1.5 -apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Malgun Gothic',sans-serif;";
    // 1.21.0: 작업 패널 머리에 '동기화 취소'(누르면 확인 뒤 이 창의 요청을 끊고 DB센터에 취소를 알림)
    var cancelButton = typeof settings.onCancel === "function" ? '<button type="button" data-cancel aria-label="동기화 취소" style="border:1px solid #f1c6c2;background:#fff7f6;color:#b42318;border-radius:8px;padding:4px 10px;font-size:13px;font-weight:800;cursor:pointer;white-space:nowrap">동기화 취소</button>' : "";
    panel.innerHTML = '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px"><strong data-title style="font-size:15px"></strong><span style="display:inline-flex;flex:0 0 auto;gap:6px">' + cancelButton + '<button type="button" data-close aria-label="' + closeLabel + '" style="border:0;background:#f1f3ef;border-radius:8px;padding:4px 10px;font-size:13px;cursor:pointer">' + closeLabel + '</button></span></div><p data-status style="margin:0;font-weight:700"></p><div style="height:8px;border-radius:99px;background:#e8ebe6;overflow:hidden"><div data-bar style="height:100%;width:0;background:#9fe870;transition:width .3s"></div></div><div data-result style="display:none;flex-direction:column;gap:8px;overflow:auto;max-height:40vh;padding:2px 2px 4px"></div><ol data-log style="margin:0;padding:0 0 0 18px;overflow:auto;max-height:36vh;font-size:12.5px;color:#454745"></ol><div data-actions style="display:none;flex-wrap:wrap;gap:8px"></div><div data-keep style="display:none;align-items:center;gap:8px;flex-wrap:wrap;padding:7px 9px;border-radius:10px;font-size:12.5px;line-height:1.45"></div><small data-note style="color:#6b6e6a"></small>';
    // 주문 동기화(발주오라 → DB센터)·상품 동기화(DB센터 → 발주오라)·전체 동기화가 같은 패널이라 방향 없는 이름(방향은 결과 칸의 묶음 이름에, 1.22.0)
    panel.querySelector("[data-title]").textContent = settings.title || "두고푸드 DB센터 ↔ 발주오라 동기화";
    panel.querySelector("[data-note]").textContent = settings.note || (minimizable
      ? "이 창(탭)을 닫지만 않으면 다른 창을 봐도 계속돼요. '접기'를 누르면 오른쪽 아래 동기화 버튼으로 줄어들고 작업은 계속돼요. 결과는 DB센터 화면에도 그대로 보입니다."
      : "이 창을 닫지 말고 끝날 때까지 기다려 주세요. 결과는 DB센터 동기화 화면에도 그대로 보입니다.");
    doc.body.appendChild(panel);
    var pending = null;
    function changed() { if (activeResident) activeResident.panelChanged(api); }
    var api = {
      closed: false,
      hidden: false,
      percent: null,
      statusText: "",
      element: panel,
      // 1.21.0: '동기화 취소' 단추 보이기·숨기기(작업이 끝나면 숨김)
      cancellable: function (on) {
        var button = panel.querySelector("[data-cancel]");
        if (button) button.style.display = on ? "" : "none";
      },
      // 1.21.0: 패널 아래 안내 글(취소로 끝나면 "작업은 계속돼요" 대신 바꿈)
      note: function (text) {
        panel.querySelector("[data-note]").textContent = String(text || "");
      },
      // 1.22.0: 다른 창을 봐도 계속(백그라운드 유지) 표시 — 켜짐 · 한 번 눌러야 켜짐 · 꺼짐(켜기)
      keep: function (keepState, keeper) {
        renderKeep(doc, panel.querySelector("[data-keep]"), keepState, keeper);
      },
      // 1.22.0: 끝난 뒤 결과 칸(DB센터가 만든 결과 — 성공 N건 · 실패 N건, 파란 줄 = 성공, 빨간 '실패' 줄 = 하지 못한 것과 까닭)
      failedCount: 0,
      okCount: 0,
      report: function (data) {
        var box = panel.querySelector("[data-result]");
        renderReport(doc, box, data);
        var shown = Boolean(data && Array.isArray(data.groups));
        api.failedCount = shown ? Math.max(0, Number(data.failed) || 0) : 0;
        api.okCount = shown ? Math.max(0, Number(data.ok) || 0) : 0;
        // 결과가 보이면 진행 기록은 작게(스크롤로 볼 수 있음)
        panel.querySelector("[data-log]").style.maxHeight = shown ? "14vh" : "36vh";
        changed();
      },
      status: function (text) {
        api.statusText = String(text || "");
        panel.querySelector("[data-status]").textContent = text;
        changed();
      },
      progress: function (done, total) {
        var percent = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 8;
        api.percent = total > 0 ? percent : null;
        panel.querySelector("[data-bar]").style.width = percent + "%";
        changed();
      },
      log: function (text, isError) {
        var line = doc.createElement("li");
        line.textContent = text;
        if (isError) line.style.color = "#c2343f";
        var log = panel.querySelector("[data-log]");
        log.appendChild(line);
        while (log.children.length > 60) log.removeChild(log.firstChild);
        log.scrollTop = log.scrollHeight;
      },
      // 버튼을 보여 주고 누른 버튼의 key를 돌려줍니다(패널을 닫으면 null).
      ask: function (buttons) {
        if (api.hidden) api.show();
        var box = panel.querySelector("[data-actions]");
        box.innerHTML = "";
        box.style.display = "flex";
        return new Promise(function (resolve) {
          pending = resolve;
          buttons.forEach(function (button) {
            var element = doc.createElement("button");
            element.type = "button";
            element.textContent = button.label;
            element.setAttribute("data-action", button.key);
            element.style.cssText = button.primary
              ? "flex:1 1 auto;min-height:40px;border:0;border-radius:10px;padding:8px 14px;background:#163300;color:#9fe870;font-weight:800;font-size:14px;cursor:pointer"
              : "flex:0 0 auto;min-height:40px;border:1px solid #d5dbd1;border-radius:10px;padding:8px 14px;background:#fff;color:#0e0f0c;font-weight:700;font-size:14px;cursor:pointer";
            element.addEventListener("click", function () {
              box.innerHTML = "";
              box.style.display = "none";
              pending = null;
              resolve(button.key);
            });
            box.appendChild(element);
          });
        });
      },
      // 1.12.0: 접은 패널 다시 보기 · 접기(작업은 계속) · 닫기(그만두기 — 묻는 중이면 null)
      show: function () {
        if (api.closed) return;
        if (!panel.parentNode) doc.body.appendChild(panel);
        panel.style.display = "flex";
        api.hidden = false;
        if (activeResident) activeResident.panelShown(api);
      },
      hide: function () {
        if (api.closed) return;
        panel.style.display = "none";
        api.hidden = true;
        if (activeResident) activeResident.panelHidden(api);
      },
      close: function () {
        if (api.closed) return;
        api.closed = true;
        panel.remove();
        if (pending) { var resolve = pending; pending = null; resolve(null); }
        if (activeResident) activeResident.panelHidden(api);
      }
    };
    panel.querySelector("[data-close]").addEventListener("click", function () {
      if (minimizable && !pending) api.hide();
      else api.close();
    });
    var cancelElement = panel.querySelector("[data-cancel]");
    if (cancelElement) cancelElement.addEventListener("click", function () { settings.onCancel(api); });
    if (activeResident) activeResident.panelShown(api);
    return api;
  }

  // ─── 이 창에 남는 동기화 버튼(1.12.0) ────────────────────────────────────────
  // 2026-11-27 관리자 요청 "휴대폰(삼성 인터넷)에서는 책갈피를 누르기 어렵다 — DB센터가 연 발주오라 창 오른쪽 아래에 동기화 아이콘이 있으면".
  // DB센터(다른 사이트)는 브라우저 보안 때문에 발주오라 창 안에서 아무것도 실행할 수 없어, 책갈피(또는 확장 프로그램)를 그 창에서 처음 한 번은
  // 눌러야 합니다. 한 번 누른 창에는 이 파일이 남아:
  //  ① 오른쪽 아래 '동기화' 버튼 — 작업 중이면 진행률(누르면 진행 패널), 쉬는 중이면 할 일 고르기(마지막 작업 결과 · 작업 코드로 동기화)
  //  ② DB센터가 같은 창(창 이름 doogo-baljuora)에 주소 뒤 #doogo-sync=코드만 바꿔 보내면(# 뒤만 바뀌면 창이 새로 열리지 않음) 바로 시작
  //     (작업 중이면 끝난 뒤 이어서)
  //  ③ 이 창을 연 DB센터 창에 "켜져 있음 · 지금 주소 경로 · 상태"만 알립니다(postMessage, DB센터 주소로만 — 값·토큰 없음).
  //     DB센터는 그 경로로 코드를 보내 발주오라 화면을 옮겨 다닌 뒤에도 창이 새로 열리지 않게 합니다.
  // 책갈피를 다시 누르면 새로 받은 파일이 예전 버튼을 치우고 다시 켭니다(작업 중이면 진행 패널만 다시 보여 줌).
  var RESIDENT_KEY = "__doogoSyncResident";
  var FAB_ID = "doogo-sync-fab";
  var RUNNER_MESSAGE = "doogo-runner";
  var CANCEL_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M18 6 6 18M6 6l12 12"/></svg>';
  var FAB_ICON = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M21 12a9 9 0 0 1-15.5 6.2L3 16"/><path d="M3 21v-5h5"/><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5"/></svg>';
  var FAB_CSS = "#doogo-sync-fab{all:initial;box-sizing:border-box;position:fixed;right:16px;bottom:calc(16px + env(safe-area-inset-bottom, 0px));z-index:2147483646;display:inline-flex;align-items:center;gap:8px;min-height:52px;padding:0 18px 0 15px;border:2px solid #9fe870;border-radius:999px;background:#163300;color:#9fe870;font:800 15px/1.2 -apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Malgun Gothic',sans-serif;letter-spacing:-.01em;box-shadow:0 10px 28px rgba(0,0,0,.28);cursor:pointer;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent;touch-action:manipulation}"
    + "#doogo-sync-fab[hidden]{display:none}"
    + "#doogo-sync-fab svg{flex:0 0 auto;display:block}"
    + "#doogo-sync-fab span{all:unset;white-space:nowrap}"
    + "#doogo-sync-fab[data-state=running] svg{animation:doogo-sync-spin 1.1s linear infinite}"
    + "#doogo-sync-fab[data-state=done]{background:#9fe870;color:#163300;border-color:#163300}"
    + "#doogo-sync-fab[data-state=error],#doogo-sync-fab[data-state=partial]{background:#fff;color:#c2343f;border-color:#c2343f}"
    + "#doogo-sync-fab[data-state=login]{background:#fff8e6;color:#6a4b00;border-color:#e0a100}"
    + "#doogo-sync-fab[data-state=cancelled]{background:#f4f5f3;color:#454745;border-color:#9aa19a}"
    // 1.21.0: 동기화 버튼 바로 위 '동기화 취소'(작업 중·로그인 기다리는 중에만)
    + "#doogo-sync-fab-cancel{all:initial;box-sizing:border-box;position:fixed;right:16px;bottom:calc(78px + env(safe-area-inset-bottom, 0px));z-index:2147483646;display:inline-flex;align-items:center;gap:6px;min-height:42px;padding:0 15px 0 12px;border:2px solid #c2343f;border-radius:999px;background:#fff;color:#c2343f;font:800 14px/1.2 -apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Malgun Gothic',sans-serif;box-shadow:0 8px 22px rgba(0,0,0,.22);cursor:pointer;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent;touch-action:manipulation}"
    + "#doogo-sync-fab-cancel[hidden]{display:none}"
    + "#doogo-sync-fab-cancel[disabled]{opacity:.6;cursor:default}"
    + "#doogo-sync-fab-cancel svg{flex:0 0 auto;display:block}"
    + "#doogo-sync-fab-cancel span{all:unset;white-space:nowrap}"
    + "#doogo-sync-fab-cancel:focus-visible{outline:3px solid #2a78d6;outline-offset:3px}"
    + "#doogo-sync-fab:focus-visible{outline:3px solid #2a78d6;outline-offset:3px}"
    + "@keyframes doogo-sync-spin{to{transform:rotate(360deg)}}"
    + "@media (prefers-reduced-motion:reduce){#doogo-sync-fab[data-state=running] svg{animation:none}}";

  function codeKey(code) {
    return String(code || "").toUpperCase().replace(/[^0-9A-Z]/g, "");
  }

  function noopResident() {
    return { active: false, panelShown: function () {}, panelHidden: function () {}, panelChanged: function () {}, jobStarted: function () {}, jobEnded: function () {}, flushQueue: function () {}, showPanel: function () { return false; }, check: function () {}, dispose: function () {} };
  }

  function installResident(win, doogoOrigin) {
    var doc = win.document;
    var previous = win[RESIDENT_KEY];
    if (previous && typeof previous.dispose === "function") {
      try { previous.dispose(); } catch { /* 예전 버전 버튼 */ }
    }
    if (!doc || !doc.body || typeof doc.createElement !== "function" || typeof win.addEventListener !== "function") {
      activeResident = null;
      return noopResident();
    }
    var style = doc.getElementById(FAB_ID + "-style");
    if (!style) {
      style = doc.createElement("style");
      style.id = FAB_ID + "-style";
      (doc.head || doc.body).appendChild(style);
    }
    style.textContent = FAB_CSS;
    var stale = doc.getElementById(FAB_ID);
    if (stale) stale.remove();
    var staleCancel = doc.getElementById(FAB_ID + "-cancel");
    if (staleCancel) staleCancel.remove();
    var fab = doc.createElement("button");
    fab.type = "button";
    fab.id = FAB_ID;
    fab.innerHTML = FAB_ICON + "<span data-fab-text>동기화</span>";
    doc.body.appendChild(fab);
    // 1.21.0: 동기화 버튼 바로 위 '동기화 취소'(작업 중·로그인 기다리는 중·다음 작업이 기다릴 때만 보임)
    var cancelFab = doc.createElement("button");
    cancelFab.type = "button";
    cancelFab.id = FAB_ID + "-cancel";
    cancelFab.innerHTML = CANCEL_ICON + "<span>동기화 취소</span>";
    cancelFab.setAttribute("aria-label", "두고푸드 동기화 취소");
    cancelFab.title = "두고푸드 동기화 취소 · 지금까지 바뀐 것은 그대로 두고 남은 일은 하지 않아요";
    cancelFab.hidden = true;
    doc.body.appendChild(cancelFab);

    var state = { disposed: false, job: "idle", panel: null, queued: null, started: {}, lastResult: "", lastPath: null, ticks: 0, doneTimer: 0, lift: 0, loginCode: null, loginPath: null, loginTries: 0, cancelling: false };
    var resident = null;

    function panelVisible() {
      var panel = state.panel;
      return Boolean(panel && !panel.closed && !panel.hidden && panel.element && panel.element.parentNode);
    }

    function render() {
      if (state.disposed) return;
      fab.hidden = panelVisible();
      fab.setAttribute("data-state", state.job);
      var percent = state.panel && typeof state.panel.percent === "number" ? state.panel.percent : null;
      var text = state.job === "running" ? (percent === null ? "동기화 중" : "동기화 " + percent + "%")
        : state.job === "done" ? "동기화 완료"
          // 1.22.0: 끝났지만 실패한 것이 있으면 "실패 N건 확인"(누르면 결과 칸)
          : state.job === "partial" ? "실패 " + (state.failed || 0) + "건 확인"
          : state.job === "error" ? "동기화 확인"
            : state.job === "login" ? "로그인하면 시작"
              : state.job === "cancelled" ? "동기화 취소됨"
                : "동기화";
      fab.querySelector("[data-fab-text]").textContent = text;
      var label = "두고푸드 " + text + (state.job === "running" ? " · 눌러서 진행 보기" : state.job === "login" ? " · 발주오라에 로그인하면 기다리는 작업이 시작돼요(누르면 다시 확인)" : " · 눌러서 할 일 고르기");
      fab.setAttribute("aria-label", label);
      fab.title = label;
      // 1.21.0: '동기화 취소'는 작업 중·로그인 기다리는 중·다음 작업이 기다릴 때만(진행 패널이 보이면 패널의 '동기화 취소'를 씀)
      var cancellable = state.job === "running" || state.job === "login" || Boolean(state.queued);
      cancelFab.hidden = fab.hidden || !cancellable;
      cancelFab.disabled = state.cancelling;
    }

    // DB센터 창(이 창을 연 창)에만 "켜져 있음 · 지금 경로 · 상태"를 알립니다. DB센터 주소가 아니면 브라우저가 버립니다.
    function whereNow() {
      try { return { path: String(win.location.pathname || ""), search: String(win.location.search || "") }; } catch { return { path: "", search: "" }; }
    }

    function beat(kind) {
      if (state.disposed && kind !== "gone") return;
      var where = whereNow();
      state.lastPath = where.path + where.search;
      var opener = null;
      try { opener = win.opener; } catch { opener = null; }
      if (!opener || !doogoOrigin) return;
      try {
        opener.postMessage({ type: RUNNER_MESSAGE, version: VERSION, state: kind || state.job, path: where.path, search: where.search, at: Date.now() }, doogoOrigin);
      } catch { /* DB센터 창이 닫혔거나 다른 사이트로 바뀜 */ }
    }

    function startCode(code, options) {
      if (state.disposed) return;
      void runSyncJob(win, doogoOrigin, code, options);
    }

    // 1.12.2: 로그인 전이라 기다리는 작업 — 화면이 바뀌면(로그인 화면 → 대시보드)·30초마다·버튼을 누르면 다시 확인합니다(30분 = 작업 코드 만료까지).
    function retryLogin(force) {
      if (state.disposed || state.job !== "login" || !state.loginCode || win.__doogoSyncRunning || win.__doogoSyncChoosing) return;
      if (!force && state.loginTries >= 60) return;
      state.loginTries += 1;
      state.loginPath = whereNow().path;
      // 1.20.0: 다시 확인할 때는 DB센터에 '받음'을 다시 보내지 않습니다('로그인 필요'가 그대로 보이게).
      startCode(state.loginCode, { loginRetry: true });
    }

    // 주소 뒤 #doogo-sync=코드(DB센터가 같은 창으로 보낸 새 작업)를 봅니다.
    function checkLocation() {
      if (state.disposed) return;
      var hash = "";
      try { hash = String(win.location.hash || ""); } catch { hash = ""; }
      if (/doogo-sync=/.test(hash)) {
        var code = codeFromLocation(win);
        if (!code || state.started[codeKey(code)]) return;
        if (win.__doogoSyncChoosing && state.panel && !state.panel.closed) {
          // 할 일 고르기 패널이 열려 있으면 닫고 DB센터에서 온 작업을 시작합니다(고르기가 끝난 다음 차례에).
          state.panel.close();
          setTimeout(function () { startCode(code); }, 0);
          return;
        }
        if (win.__doogoSyncRunning) {
          if (state.queued !== code) {
            state.queued = code;
            if (state.panel && !state.panel.closed) state.panel.log("DB센터에서 새 작업이 왔어요. 지금 작업이 끝나면 이어서 시작해요.");
            // 1.20.0: DB센터에 '이 창이 앞 작업을 마치는 중'을 알립니다(운영 홈이 끝없이 '기다리는 중'으로만 보이지 않게).
            void sendHello(win, doogoOrigin, code, "queued");
          }
          return;
        }
        startCode(code);
      }
    }

    // 1.20.0: 앞 작업이 3분 넘게 아무 요청도 하지 않으면(요청마다 시간 제한이 있어 정상이면 길어도 2분) 멈춘 것으로 보고 끝낸 뒤,
    // DB센터에서 온 기다리는 작업을 시작합니다(예전에는 앞 작업이 멈추면 새 작업이 영영 시작되지 않아 DB센터가 계속 돌기만 했음).
    function releaseStuck() {
      if (state.disposed || !state.queued || !win.__doogoSyncRunning) return false;
      var activity = win.__doogoSyncActivity;
      if (typeof activity !== "number" || Date.now() - activity < STUCK_AFTER_MS) return false;
      win.__doogoSyncRunning = false;
      win.__doogoSyncRunId = 0;
      if (state.panel && !state.panel.closed) state.panel.log("앞 작업이 3분 넘게 멈춰 있어 끝내고, DB센터에서 온 새 작업을 시작해요.", true);
      resident.flushQueue();
      return true;
    }

    // 발주오라 화면 오른쪽 아래에 고정된 다른 버튼(상담 버튼·아래 메뉴 등)이 있으면 그 위로 올려 가리지 않게 합니다.
    function placeFab() {
      if (state.disposed || fab.hidden) return;
      try {
        var width = win.innerWidth || 0;
        var height = win.innerHeight || 0;
        if (!width || !height || typeof doc.elementsFromPoint !== "function" || typeof win.getComputedStyle !== "function") return;
        var lift = 0;
        var hits = doc.elementsFromPoint(width - 44, height - 44) || [];
        for (var index = 0; index < hits.length && !lift; index += 1) {
          for (var node = hits[index]; node && node !== doc.body && node !== doc.documentElement; node = node.parentElement) {
            if (node === fab || node.id === "doogo-sync-panel") break;
            if (win.getComputedStyle(node).position === "fixed") {
              var rect = node.getBoundingClientRect();
              if (rect.height > 0 && rect.height < height * 0.4) lift = Math.round(height - rect.top) + 12;
              break;
            }
          }
        }
        if (lift !== state.lift) {
          state.lift = lift;
          fab.style.bottom = lift ? lift + "px" : "";
          cancelFab.style.bottom = lift ? lift + 62 + "px" : "";
        }
      } catch { /* 자리를 못 재면 기본 자리 */ }
    }

    function tick() {
      if (state.disposed) return;
      state.ticks += 1;
      var where = whereNow();
      if (where.path + where.search !== state.lastPath || state.ticks % 30 === 0) beat();
      if (state.ticks % 5 === 0) placeFab();
      var hash = "";
      try { hash = String(win.location.hash || ""); } catch { hash = ""; }
      if (/doogo-sync=/.test(hash)) checkLocation();
      else if (state.job === "login" && (where.path !== state.loginPath || state.ticks % 15 === 0)) retryLogin(false);
      if (state.queued && !releaseStuck() && state.ticks % HELLO_REPEAT_TICKS === 0) {
        var queuedCode = state.queued;
        void sendHello(win, doogoOrigin, queuedCode, "queued").then(function (answer) {
          // 1.21.0: DB센터에서 기다리던 다음 작업을 취소했으면(또는 없어짐) 줄에서 뺍니다(앞 작업이 끝난 뒤 취소된 작업을 시작하지 않게).
          if (state.disposed || state.queued !== queuedCode || !answer || !(answer.gone || answer.status === "cancelled")) return;
          state.queued = null;
          if (state.panel && !state.panel.closed) state.panel.log("DB센터에서 기다리던 다음 작업을 취소했어요.");
          render();
        });
      }
    }

    async function openMenu() {
      if (state.job === "done" || state.job === "error" || state.job === "partial" || state.job === "cancelled") { state.job = "idle"; render(); }
      win.__doogoSyncChoosing = true;
      var picked;
      try { picked = await chooseMode(win, { fromFab: true, last: state.lastResult }); } finally { win.__doogoSyncChoosing = false; }
      if (state.disposed || !picked || picked.mode !== "sync") return;
      var code = readCode(win);
      if (code) startCode(code);
    }

    var onLocation = function () { checkLocation(); };
    // 휴대폰에서 이 창(탭)으로 돌아오면 바로 확인합니다: 새 작업 · 멈춘 앞 작업 · 로그인 기다리던 작업(그사이 로그인했을 수 있음).
    var onVisible = function () { if (!doc.hidden) { checkLocation(); releaseStuck(); if (state.job === "login") retryLogin(false); beat(); placeFab(); } };
    var onShow = function () { checkLocation(); beat(); };
    var onHide = function () { beat("gone"); };
    var onResize = function () { placeFab(); };
    fab.addEventListener("click", function () {
      if (state.disposed) return;
      if (win.__doogoSyncRunning || win.__doogoSyncChoosing) {
        if (state.panel && !state.panel.closed) state.panel.show();
        return;
      }
      if (state.job === "login" && state.loginCode) { retryLogin(true); return; }
      // 1.22.0: '실패 N건 확인'을 누르면 끝난 작업의 결과 칸을 다시 보여 줍니다(한 번 — 다음에 누르면 할 일 고르기).
      if (state.job === "partial" && state.panel && !state.panel.closed) {
        state.job = "idle";
        state.panel.show();
        render();
        return;
      }
      void openMenu();
    });
    cancelFab.addEventListener("click", function () {
      if (state.disposed || state.cancelling) return;
      void cancelSync(win, doogoOrigin);
    });
    win.addEventListener("hashchange", onLocation);
    win.addEventListener("focus", onLocation);
    win.addEventListener("pageshow", onShow);
    win.addEventListener("pagehide", onHide);
    win.addEventListener("resize", onResize);
    if (typeof doc.addEventListener === "function") doc.addEventListener("visibilitychange", onVisible);
    var timer = typeof win.setInterval === "function" ? win.setInterval(tick, 2000) : 0;

    resident = {
      active: true,
      version: VERSION,
      element: fab,
      panelShown: function (panel) {
        if (state.disposed) return;
        state.panel = panel;
        render();
      },
      panelHidden: function (panel) {
        if (state.disposed) return;
        if (panel === state.panel) render();
        placeFab();
      },
      panelChanged: function (panel) {
        if (!state.disposed && panel === state.panel && panel.hidden) render();
      },
      jobStarted: function (code) {
        if (state.disposed) return;
        state.started[codeKey(code)] = true;
        if (state.doneTimer) { clearTimeout(state.doneTimer); state.doneTimer = 0; }
        state.job = "running";
        render();
        beat("running");
      },
      jobEnded: function (outcome, panel, code) {
        if (state.disposed) return;
        if (outcome === "login") {
          // 1.12.2: 발주오라 로그인 전 — 작업은 DB센터에서 그대로 기다리고, 로그인하면 이 창에서 저절로 시작합니다.
          if (code && state.loginCode !== code) state.loginTries = 0;
          state.job = "login";
          state.loginCode = code || state.loginCode;
          state.loginPath = whereNow().path;
          if (code) delete state.started[codeKey(code)];
          state.lastResult = (panel && panel.statusText) || "";
          render();
          beat("ready");
          return;
        }
        if (outcome === "cancelled") {
          // 1.21.0: 이 창·DB센터에서 취소 — 오류(빨강)가 아니라 '동기화 취소됨'(2분 뒤 '동기화'), 기다리던 작업도 지움
          resident.cancelled(panel, (panel && panel.statusText) || "동기화를 취소했어요.");
          return;
        }
        state.loginCode = null;
        state.loginTries = 0;
        state.failed = outcome === "done" && panel ? Math.max(0, Number(panel.failedCount) || 0) : 0;
        state.job = outcome === "done" ? (state.failed > 0 ? "partial" : "done") : "error";
        state.lastResult = (panel && panel.statusText) || "";
        render();
        beat(state.job);
        // '동기화 완료'는 2분 뒤 다시 '동기화'로(오류는 확인할 때까지 남김)
        if (state.job === "done") state.doneTimer = setTimeout(function () { if (state.job === "done") { state.job = "idle"; render(); } }, 120000);
        resident.flushQueue();
      },
      // 작업 중에 DB센터에서 온 다음 작업 코드를 이어서 시작합니다.
      flushQueue: function () {
        if (state.disposed || !state.queued) return;
        var next = state.queued;
        state.queued = null;
        setTimeout(function () {
          if (state.disposed) return;
          if (win.__doogoSyncRunning) state.queued = next;
          else startCode(next);
        }, 400);
      },
      showPanel: function () {
        if (state.panel && !state.panel.closed) { state.panel.show(); return true; }
        return false;
      },
      // 1.21.0 동기화 취소: 지금 패널 · 기다리던 작업(앞 작업 뒤·로그인)을 지움(busy = 취소를 DB센터에 알리는 중) · 끝난 뒤 '동기화 취소됨'
      panel: function () { return state.panel; },
      clearPending: function (busy) {
        if (state.disposed) return;
        state.queued = null;
        state.loginCode = null;
        state.loginTries = 0;
        state.cancelling = Boolean(busy);
        render();
      },
      cancelled: function (panel, text) {
        if (state.disposed) return;
        state.cancelling = false;
        state.queued = null;
        state.loginCode = null;
        state.loginTries = 0;
        state.job = "cancelled";
        state.lastResult = text || "동기화를 취소했어요.";
        if (state.doneTimer) clearTimeout(state.doneTimer);
        // DB센터에는 '켜져 있음'(다음 작업을 받을 수 있음)으로 알립니다.
        render();
        beat("ready");
        state.doneTimer = setTimeout(function () { if (state.job === "cancelled") { state.job = "idle"; render(); } }, 120000);
      },
      check: checkLocation,
      tick: tick,
      state: function () { return { job: state.job, queued: state.queued, lastResult: state.lastResult, lastPath: state.lastPath, lift: state.lift, loginCode: state.loginCode, loginTries: state.loginTries }; },
      dispose: function () {
        if (state.disposed) return;
        state.disposed = true;
        if (timer && typeof win.clearInterval === "function") win.clearInterval(timer);
        if (state.doneTimer) clearTimeout(state.doneTimer);
        win.removeEventListener("hashchange", onLocation);
        win.removeEventListener("focus", onLocation);
        win.removeEventListener("pageshow", onShow);
        win.removeEventListener("pagehide", onHide);
        win.removeEventListener("resize", onResize);
        if (typeof doc.removeEventListener === "function") doc.removeEventListener("visibilitychange", onVisible);
        if (fab.parentNode) fab.remove();
        if (cancelFab.parentNode) cancelFab.remove();
        if (activeResident === resident) activeResident = null;
        if (win[RESIDENT_KEY] === resident) win[RESIDENT_KEY] = null;
      }
    };
    win[RESIDENT_KEY] = resident;
    activeResident = resident;
    render();
    placeFab();
    beat("ready");
    return resident;
  }

  // 1.12.2: 발주오라 로그인 전이라 기다리는 작업 코드를 이 탭에 30분(작업 코드 만료) 기억합니다.
  // 로그인한 뒤 발주오라가 페이지를 새로 열어도(새로 고침) 자동 동기화 스크립트·책갈피가 그 작업을 이어서 시작해요.
  var LOGIN_WAIT_KEY = "doogo-sync-login-wait";
  function rememberLoginWait(win, code) {
    try { win.sessionStorage.setItem(LOGIN_WAIT_KEY, JSON.stringify({ code: code, at: Date.now() })); } catch { /* 저장이 막힌 브라우저 */ }
  }
  function clearLoginWait(win) {
    try { win.sessionStorage.removeItem(LOGIN_WAIT_KEY); } catch { /* 무시 */ }
  }
  function loginWaitCode(win) {
    var saved = null;
    try { saved = JSON.parse(win.sessionStorage.getItem(LOGIN_WAIT_KEY) || "null"); } catch { saved = null; }
    if (!saved || typeof saved.code !== "string" || !/^[0-9A-Za-z-]{10,16}$/.test(saved.code) || typeof saved.at !== "number") return null;
    if (Date.now() - saved.at > 30 * 60 * 1000 || saved.at > Date.now() + 60000) { clearLoginWait(win); return null; }
    return saved.code;
  }

  function codeFromLocation(win) {
    var match = /doogo-sync=([0-9A-Za-z-]{10,16})/.exec(win.location.hash || "") || /doogo-sync=([0-9A-Za-z-]{10,16})/.exec(win.location.search || "");
    if (!match) return null;
    try { win.sessionStorage.setItem("doogo-sync-code", match[1]); } catch { /* 저장이 막힌 브라우저 */ }
    // 1.12.0: 발주오라 화면(SPA)의 history.state는 그대로 두고 주소의 코드만 지웁니다.
    try { win.history.replaceState(win.history.state === undefined ? null : win.history.state, "", win.location.pathname + win.location.search.replace(/[?&]doogo-sync=[^&]*/, "")); } catch { /* 무시 */ }
    return match[1];
  }

  function readCode(win) {
    var code = codeFromLocation(win);
    if (code) return code;
    var stored = null;
    try { stored = win.sessionStorage.getItem("doogo-sync-code"); } catch { stored = null; }
    // 발주오라가 로그인 화면 등으로 주소를 바꾸면 #doogo-sync=코드가 사라져 여기서 물어봅니다.
    // 코드는 DB센터 화면의 '작업 코드' 칸에 있고, 그 화면을 새로 열어 안 보이면 '작업 코드 다시 받기'로 새 코드를 받습니다.
    var typed = win.prompt("DB센터 '발주오라 동기화'(또는 판매 현황) 화면의 '작업 코드' 10글자를 넣어 주세요. 예: ABCDE-FGH23\n코드가 안 보이면 그 화면에서 '작업 코드 다시 받기'를 누르세요.", stored || "");
    return typed ? typed.trim() : null;
  }

  // 책갈피를 눌렀는데 작업 코드가 없을 때(또는 쉬는 중에 오른쪽 아래 버튼을 누를 때) 보여 주는 패널.
  // 1.18.0: 입금·정산 반영 도우미를 없애 '작업 코드로 동기화' 하나만 남았지만, 패널이 열려 있는 동안 DB센터가 이 창으로 작업을 보내면
  // 패널을 닫고 바로 시작하므로(installResident checkLocation) 코드 입력창을 먼저 띄우지 않고 이 패널부터 보여 줍니다.
  async function chooseMode(win, options) {
    var settings = options || {};
    var panel = createPanel(win.document, {
      title: "두고푸드 책갈피",
      note: settings.fromFab
        ? "DB센터에서 '주문 동기화'·'상품 동기화'(또는 발주오라 동기화 화면의 '동기화')를 누르면 이 창에서 바로 시작돼요. 이 창을 닫지 않으면 책갈피를 다시 누르지 않아도 돼요."
        : "DB센터에서 동기화를 누르면 이 창에서 바로 시작돼요. 작업이 이 창으로 오지 않았다면 DB센터 화면의 작업 코드로 시작해 주세요."
    });
    panel.status("무엇을 할까요?");
    if (settings.last) panel.log("마지막 작업 · " + settings.last);
    panel.log("작업 코드로 동기화: DB센터 화면의 작업 코드 10글자로 시작(작업이 이 창으로 오지 않았을 때)");
    var mode = await panel.ask([{ key: "sync", label: "작업 코드로 동기화", primary: true }]);
    if (mode) panel.close();
    return { mode: mode, panel: panel };
  }

  // 책갈피 시험(1.12.1, 2026-11-28 관리자 신고 "삼성 인터넷에서는 발주오라 창에 동기화 버튼이 안 생긴다"):
  // 휴대폰은 북마크 목록에서 누르면 실행되지 않거나(삼성 인터넷·크롬은 주소창에서 별(★) 붙은 줄을 눌러야 함) 주소가 잘못 저장되는 일이 있어,
  // 북마크를 만든 뒤 DB센터 화면에서 먼저 눌러 보게 합니다. DB센터 화면이 이 이벤트를 받으면 "책갈피가 잘 작동해요"를 보여 줍니다.
  function bookmarkletTest(win, doogoOrigin) {
    var origin = "";
    try { origin = String(win.location.origin || ""); } catch { origin = ""; }
    if (!doogoOrigin || origin !== doogoOrigin) return false;
    var handled = false;
    try {
      if (typeof win.CustomEvent === "function" && typeof win.dispatchEvent === "function") {
        handled = !win.dispatchEvent(new win.CustomEvent("doogo-bookmarklet-test", { cancelable: true, detail: { version: VERSION } }));
      }
    } catch { handled = false; }
    if (!handled) win.alert("책갈피가 잘 실행돼요. 이제 DB센터 버튼으로 열린 발주오라 관리자 창(console.baljuora.com)에서 똑같이 실행해 주세요.");
    return true;
  }

  // 자동 동기화 스크립트(doogo-sync.user.js)가 이 파일을 불러온 <script>에 붙여 준 값(1.12.2): data-doogo-autoload="1" · data-doogo-code
  function scriptHandoff(win) {
    var script = null;
    try { script = win.document && win.document.currentScript; } catch { script = null; }
    var read = function (name) { try { return script && typeof script.getAttribute === "function" ? String(script.getAttribute(name) || "") : ""; } catch { return ""; } };
    var origin = "";
    try { origin = new URL(script && script.src).origin; } catch { origin = ""; }
    var code = read("data-doogo-code").trim();
    return { origin: origin, autoload: read("data-doogo-autoload") === "1", code: /^[0-9A-Za-z-]{10,16}$/.test(code) ? code : "" };
  }

  async function main(win) {
    var handoff = scriptHandoff(win);
    var doogoOrigin = win.__doogoSyncOrigin || handoff.origin;
    var autoload = Boolean(win.__doogoSyncAutoload) || handoff.autoload;
    if (!/console\.baljuora\.com$/.test(win.location.hostname) && !win.__doogoSyncAllowAnyHost) {
      // 1.12.1: DB센터 화면에서 누르면 '책갈피 시험'(휴대폰에서 북마크를 만든 뒤 잘 실행되는지 DB센터가 알려 줌)
      if (bookmarkletTest(win, doogoOrigin)) return;
      win.alert("발주오라 관리자 화면(console.baljuora.com)에서 책갈피를 눌러 주세요.");
      return;
    }
    // 이 창에서 이미 작업 중이면(책갈피를 또 누름) 진행 패널만 다시 보여 줍니다.
    // 1.20.0: 그 작업이 3분 넘게 아무 요청도 하지 않았으면(멈춤) 끝낸 것으로 보고 새로 시작합니다.
    if (win.__doogoSyncRunning) {
      var activity = win.__doogoSyncActivity;
      if (typeof activity === "number" && Date.now() - activity >= STUCK_AFTER_MS) {
        win.__doogoSyncRunning = false;
        win.__doogoSyncRunId = 0;
      } else {
        var current = win[RESIDENT_KEY];
        if (current && typeof current.showPanel === "function") current.showPanel();
        return;
      }
    }
    // 1.12.0: 이 창 오른쪽 아래에 동기화 버튼을 켜 둡니다(예전 버튼은 새 버전으로). 다음 작업은 DB센터가 이 창으로 보내면 바로 시작돼요.
    installResident(win, doogoOrigin);
    // 작업 코드가 주소에 있으면 동기화, 없으면 할 일 고르기(작업 코드 넣기)
    // (자동 동기화 스크립트가 넘긴 코드: 발주오라가 로그인 화면 등으로 주소를 바꿔 주소에서 코드가 사라졌어도 시작)
    var code = codeFromLocation(win) || handoff.code || null;
    if (code && handoff.code === code) {
      try { win.sessionStorage.setItem("doogo-sync-code", code); } catch { /* 저장이 막힌 브라우저 */ }
    }
    if (!code) {
      // 확장 프로그램·사용자 스크립트가 발주오라 창을 열 때마다 불러온 경우(autoload): 버튼만 켜 둡니다.
      // 로그인을 기다리던 작업이 있으면(로그인 뒤 페이지가 새로 열림) 그 작업을 이어서 시작합니다.
      if (autoload) {
        var waitingAuto = loginWaitCode(win);
        if (waitingAuto) return runSyncJob(win, doogoOrigin, waitingAuto);
        return;
      }
      var waitingCode = loginWaitCode(win);
      if (waitingCode) return runSyncJob(win, doogoOrigin, waitingCode);
      win.__doogoSyncChoosing = true;
      var picked;
      try { picked = await chooseMode(win); } finally { win.__doogoSyncChoosing = false; }
      if (picked.mode !== "sync") return;
      code = readCode(win);
      if (!code) return;
    }
    return runSyncJob(win, doogoOrigin, code);
  }

  // ─── 동기화 취소(1.21.0) ─────────────────────────────────────────────────────
  // 2026-12-05 관리자 요청 "발주오라에서 책갈피가 돌면 오른쪽 아래에 뜨는 데서도 쉽게 동기화 취소":
  // 오른쪽 아래 '동기화 취소'·진행 패널 '동기화 취소' → 확인 → 이 창의 요청을 바로 끊고(새 요청도 보내지 않음) DB센터에 취소를 알립니다
  // (지금 작업 · 이어 가는 작업 · 로그인 기다리던 작업 · 앞 작업 뒤에 기다리던 작업). 지금까지 바뀐 것은 되돌리지 않습니다(남은 일만 하지 않음).
  // 이 실행 멈추기: 실행 번호를 바꿔(guardFetch가 새 요청을 막음) 진행 중인 요청을 끊습니다. by = runner(이 창) · doogo(DB센터에서 취소).
  function stopRun(win, current, by) {
    if (!current || current.cancelled) return;
    current.cancelled = by;
    if (win.__doogoSyncRunId === current.runId) {
      win.__doogoSyncRunId = 0;
      win.__doogoSyncRunning = false;
    }
    current.controllers.forEach(function (controller) { try { controller.abort(); } catch { /* 무시 */ } });
    current.controllers.clear();
  }

  // DB센터에 취소 알리기(작업 코드로만 — 다른 작업은 건드리지 못함). 돌려받는 것: { ok, data | message }
  function postCancel(win, doogoOrigin, code) {
    var request = guardFetch(win, win.fetch.bind(win), { timeoutFor: function () { return TIMEOUT_MS.doogoSmall; }, label: "DB센터 응답", track: false });
    return request(doogoOrigin + "/api/baljuora/runner/" + encodeURIComponent(code) + "/cancel", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
      .then(function (response) {
        return response.json().catch(function () { return null; }).then(function (json) {
          if (!response.ok || !json || json.ok === false) return { ok: false, status: response.status, message: (json && json.error && json.error.message) || "DB센터 응답 오류(" + response.status + ")" };
          return { ok: true, status: response.status, data: json.data || {} };
        });
      })
      .catch(function (error) { return { ok: false, status: 0, message: describeError(error) }; });
  }

  // 1.21.0: 취소로 끝난 작업 패널 아래 안내(예전 "끝날 때까지 이 창을 닫지 마세요 … 작업은 계속돼요" 대신)
  var CANCELLED_NOTE = "취소한 작업은 다시 이어지지 않아요. 이 창을 열어 두면 다음 동기화는 DB센터 버튼만 눌러도 바로 시작돼요.";

  function cancelAnswerText(answers) {
    var done = answers.filter(function (answer) { return answer.ok; });
    if (answers.length && !done.length) return "이 창의 동기화는 멈췄지만 DB센터에 알리지 못했어요(" + answers[0].message + "). DB센터 운영 홈에서 '동기화 취소'를 한 번 더 눌러 주세요.";
    var first = done.length ? done[0].data || {} : {};
    if (done.length && first.cancelled === false && first.message) return "동기화를 멈췄어요. " + first.message;
    return "동기화를 취소했어요. 지금까지 바뀐 것은 그대로 두고 남은 일은 하지 않아요. DB센터 운영 홈에도 '취소했어요'로 보여요.";
  }

  async function cancelSync(win, doogoOrigin, options) {
    var settings = options || {};
    var resident = activeResident;
    var info = resident && typeof resident.state === "function" ? resident.state() : {};
    var current = win.__doogoSyncCurrent && win.__doogoSyncRunning && win.__doogoSyncRunId === win.__doogoSyncCurrent.runId ? win.__doogoSyncCurrent : null;
    var codes = [];
    [current && current.code, info.loginCode, info.queued].forEach(function (code) {
      if (code && !codes.some(function (seen) { return codeKey(seen) === codeKey(code); })) codes.push(code);
    });
    if (!codes.length) return { cancelled: false, codes: codes };
    if (!settings.skipConfirm && typeof win.confirm === "function" && !win.confirm("동기화를 취소할까요?\n지금까지 바뀐 것은 그대로 두고, 남은 일은 하지 않아요.")) return { cancelled: false, asked: true, codes: codes };
    var panel = (current && current.panel) || (resident && typeof resident.panel === "function" ? resident.panel() : null);
    // 1) 이 창: 기다리던 작업(앞 작업 뒤·로그인)을 지우고 지금 작업의 요청을 바로 끊음
    if (resident && typeof resident.clearPending === "function") resident.clearPending(true);
    clearLoginWait(win);
    if (current) stopRun(win, current, "runner");
    if (panel && !panel.closed) {
      panel.cancellable(false);
      panel.status("동기화를 취소하는 중… DB센터에 알리는 중이에요.");
    }
    // 2) DB센터에 알림(작업 코드마다)
    var answers = [];
    for (var index = 0; index < codes.length; index += 1) answers.push(await postCancel(win, doogoOrigin, codes[index]));
    var text = cancelAnswerText(answers);
    if (panel && !panel.closed) {
      var unreported = answers.length > 0 && answers.every(function (answer) { return !answer.ok; });
      var stoppedOnly = answers.some(function (answer) { return answer.ok && answer.data && answer.data.cancelled === false; });
      panel.status(text);
      // 기록 줄은 짧게(위 굵은 글과 같은 문장을 두 번 쓰지 않음) — DB센터에 못 알렸으면 그 안내를 빨간 줄로
      panel.log(unreported ? text : stoppedOnly ? "이 창의 동기화를 멈췄어요." : "이 창에서 동기화를 취소했어요.", unreported);
      panel.note(CANCELLED_NOTE);
    }
    // 3) 버튼 '동기화 취소됨'(지금 작업이 끝날 때도 같은 상태로)
    if (resident && typeof resident.cancelled === "function") resident.cancelled(panel, text);
    return { cancelled: true, codes: codes, answers: answers };
  }

  // 작업 코드 하나를 실행합니다(책갈피를 누를 때 · 1.12.0부터는 이 창에 남은 버튼이 DB센터에서 온 코드를 받을 때도).
  // ─── 다른 창을 봐도 동기화 계속(1.22.0, 2026-12-05 관리자 요청 "인터넷 창을 다른 걸 보고 있어도 동기화가 계속 작동") ─────────
  // 브라우저는 뒤에 있는 탭을 아끼려고 PC에서는 타이머를 1초(오래되면 1분)에 한 번만 깨우고, 휴대폰에서는 탭의 스크립트를 아예 멈춥니다.
  //  ① 요청 사이 기다림을 Worker 타이머로(뒤 탭에서도 제때) — 화면 타이머도 함께 걸어 빠른 쪽으로(Worker를 못 쓰면 예전처럼 화면 타이머)
  //  ② 동기화하는 동안 '들리지 않는 소리'(20Hz · -48dBFS — 사람 귀·휴대폰 스피커로는 들리지 않음)를 반복 재생해 브라우저가 이 탭을
  //     '소리 나는 탭'으로 보고 멈추지 않게 하고, 알림창(휴대폰)·미디어 표시에 '두고푸드 동기화 37%'를 보여 줍니다(미디어 세션).
  //     패널에서 끌 수 있고(이 브라우저에 기억), 재생이 막히면(이 창을 한 번도 누르지 않음) 패널 버튼이나 화면 아무 곳을 한 번 누르면 켜집니다.
  //  ③ 동기화하는 동안 Web Lock(doogo-sync-active)을 쥡니다(크롬은 잠금을 쥔 탭을 얼리지 않음).
  // 아이폰은 다른 앱으로 넘어가면 멈출 수 있어요(돌아오면 이어서 함). 발주오라 아이디·비밀번호·토큰과는 관계없습니다.
  var KEEPALIVE_KEY = "doogo-sync-keepalive";
  var KEEPALIVE_TONE = { rate: 8000, seconds: 1, hz: 20, amplitude: 0.004 };
  var TIMER_WORKER_SOURCE = "var t={};onmessage=function(e){var d=e.data||{};if(d.c==='s'){t[d.i]=setTimeout(function(){delete t[d.i];postMessage(d.i);},d.ms);}else if(d.c==='x'){clearTimeout(t[d.i]);delete t[d.i];}};";

  function keepAliveWanted(win) {
    try { return win.localStorage.getItem(KEEPALIVE_KEY) !== "off"; } catch { return true; }
  }

  function setKeepAliveWanted(win, on) {
    try {
      if (on) win.localStorage.removeItem(KEEPALIVE_KEY);
      else win.localStorage.setItem(KEEPALIVE_KEY, "off");
    } catch { /* 저장이 막혀도 이번 동기화에는 그대로 */ }
  }

  // 1초짜리 WAV(8kHz · 16비트 · 모노): 20Hz 사인파 20번 = 이어 붙여도 끊김 없음
  function keepAliveWav() {
    var samples = KEEPALIVE_TONE.rate * KEEPALIVE_TONE.seconds;
    var buffer = new ArrayBuffer(44 + samples * 2);
    var view = new DataView(buffer);
    function text(offset, value) { for (var index = 0; index < value.length; index += 1) view.setUint8(offset + index, value.charCodeAt(index)); }
    text(0, "RIFF");
    view.setUint32(4, 36 + samples * 2, true);
    text(8, "WAVE");
    text(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, KEEPALIVE_TONE.rate, true);
    view.setUint32(28, KEEPALIVE_TONE.rate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    text(36, "data");
    view.setUint32(40, samples * 2, true);
    for (var sample = 0; sample < samples; sample += 1) {
      view.setInt16(44 + sample * 2, Math.round(Math.sin((2 * Math.PI * KEEPALIVE_TONE.hz * sample) / KEEPALIVE_TONE.rate) * KEEPALIVE_TONE.amplitude * 32767), true);
    }
    return buffer;
  }

  function isAppleMobile(win) {
    var agent = String((win.navigator && win.navigator.userAgent) || "");
    return /iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && win.navigator && win.navigator.maxTouchPoints > 1);
  }

  function createBackgroundKeeper(win, doogoOrigin) {
    var hooks = scope.__DOOGO_SYNC_TEST__ || null;
    var worker = null;
    var nextId = 1;
    var waiting = {};
    var audio = null;
    var running = false;
    var playing = false;
    var blocked = false;
    var retryArmed = false;
    var releaseLock = null;
    var panel = null;
    var lastMetaAt = 0;
    var lastText = "";
    var ended = false;

    function ensureWorker() {
      if (ended) return false;
      if (worker !== null) return worker;
      worker = false;
      try {
        if (typeof win.Worker !== "function" || typeof win.Blob !== "function" || !win.URL || typeof win.URL.createObjectURL !== "function") return worker;
        var created = new win.Worker(win.URL.createObjectURL(new win.Blob([TIMER_WORKER_SOURCE], { type: "text/javascript" })));
        created.onmessage = function (event) {
          var done = waiting[event.data];
          delete waiting[event.data];
          if (done) done();
        };
        created.onerror = function () { worker = false; };
        worker = created;
      } catch { worker = false; }
      return worker;
    }

    // ① 뒤 탭에서도 제때 깨는 기다림(테스트는 가짜 시계)
    function sleep(ms) {
      if (hooks && hooks.sleep) return hooks.sleep(ms);
      return new Promise(function (resolve) {
        var id = nextId;
        nextId += 1;
        var finished = false;
        var timer = null;
        var active = ensureWorker();
        function done() {
          if (finished) return;
          finished = true;
          delete waiting[id];
          if (timer !== null) win.clearTimeout(timer);
          if (active) { try { active.postMessage({ c: "x", i: id }); } catch { /* 무시 */ } }
          resolve();
        }
        if (active) {
          waiting[id] = done;
          try { active.postMessage({ c: "s", i: id, ms: ms }); } catch { delete waiting[id]; }
        }
        timer = win.setTimeout(done, ms);
      });
    }

    function state() {
      return { running: running, playing: playing, blocked: blocked && !playing, wanted: keepAliveWanted(win), apple: isAppleMobile(win) };
    }

    function changed() {
      if (panel && !panel.closed && typeof panel.keep === "function") panel.keep(state(), api);
    }

    function session() {
      return win.navigator && win.navigator.mediaSession ? win.navigator.mediaSession : null;
    }

    function setSession(text) {
      var media = session();
      if (!media) return;
      try {
        if (typeof win.MediaMetadata === "function") {
          media.metadata = new win.MediaMetadata({
            title: "두고푸드 동기화 중" + (panel && typeof panel.percent === "number" ? " " + panel.percent + "%" : ""),
            artist: text || "DB센터 ↔ 발주오라",
            album: "두고푸드 DB센터",
            artwork: doogoOrigin ? [{ src: doogoOrigin + "/icon-192.png", sizes: "192x192", type: "image/png" }, { src: doogoOrigin + "/icon-512.png", sizes: "512x512", type: "image/png" }] : []
          });
        }
        media.playbackState = "playing";
      } catch { /* 미디어 표시를 못 해도 동기화는 그대로 */ }
    }

    function clearSession() {
      var media = session();
      if (!media) return;
      try {
        media.metadata = null;
        media.playbackState = "none";
        ["play", "pause", "stop"].forEach(function (action) { try { media.setActionHandler(action, null); } catch { /* 무시 */ } });
      } catch { /* 무시 */ }
    }

    function ensureAudio() {
      if (audio) return audio;
      var element = win.document.createElement("audio");
      element.src = win.URL.createObjectURL(new win.Blob([keepAliveWav()], { type: "audio/wav" }));
      element.loop = true;
      element.preload = "auto";
      element.setAttribute("playsinline", "");
      element.setAttribute("aria-hidden", "true");
      element.addEventListener("pause", function () {
        // 알림창의 일시정지·브라우저가 멈춤 → 꺼진 것으로 보여 줌(다시 켜기 버튼)
        if (!running || !playing) return;
        playing = false;
        changed();
      });
      audio = element;
      return element;
    }

    function startAudio() {
      if (!running || !keepAliveWanted(win)) return Promise.resolve(false);
      var element;
      try { element = ensureAudio(); } catch { blocked = true; changed(); return Promise.resolve(false); }
      var played;
      try { played = element.play(); } catch (error) { played = Promise.reject(error); }
      return Promise.resolve(played).then(function () {
        if (!running) { try { element.pause(); } catch { /* 무시 */ } return false; }
        playing = true;
        blocked = false;
        setSession(lastText);
        var media = session();
        if (media) {
          try { media.setActionHandler("pause", function () { api.turnOff(true); }); } catch { /* 무시 */ }
          try { media.setActionHandler("stop", function () { api.turnOff(true); }); } catch { /* 무시 */ }
          try { media.setActionHandler("play", function () { api.turnOn(); }); } catch { /* 무시 */ }
        }
        changed();
        return true;
      }, function () {
        // 이 창을 아직 한 번도 누르지 않아 소리를 켤 수 없음(브라우저 규칙) → 패널 버튼 또는 화면 아무 곳을 한 번 누르면 켬
        blocked = true;
        armRetry();
        changed();
        return false;
      });
    }

    function armRetry() {
      if (retryArmed || !win.document || typeof win.document.addEventListener !== "function") return;
      retryArmed = true;
      var kinds = ["pointerdown", "keydown", "touchend"];
      var handler = function () {
        retryArmed = false;
        kinds.forEach(function (kind) { win.document.removeEventListener(kind, handler, true); });
        if (running && !playing && keepAliveWanted(win)) void startAudio();
      };
      kinds.forEach(function (kind) { win.document.addEventListener(kind, handler, true); });
    }

    function holdLock() {
      var locks = win.navigator && win.navigator.locks;
      if (!locks || typeof locks.request !== "function" || releaseLock) return;
      try {
        locks.request("doogo-sync-active", function () {
          return new Promise(function (resolve) { releaseLock = resolve; });
        }).catch(function () { /* 잠금을 못 쥐어도 동기화는 그대로 */ });
      } catch { /* 무시 */ }
    }

    function onVisible() {
      // 돌아오면(휴대폰) 브라우저가 멈춘 소리를 다시 켬
      if (running && !playing && keepAliveWanted(win) && win.document.visibilityState === "visible") void startAudio();
    }

    var api = {
      sleep: sleep,
      attach: function (target) {
        panel = target;
        changed();
      },
      start: function () {
        if (running) return Promise.resolve(playing);
        running = true;
        holdLock();
        if (win.document && typeof win.document.addEventListener === "function") win.document.addEventListener("visibilitychange", onVisible);
        changed();
        return startAudio();
      },
      progress: function (text) {
        lastText = String(text || "").slice(0, 80);
        var now = Date.now();
        if (!playing || now - lastMetaAt < 4000) return;
        lastMetaAt = now;
        setSession(lastText);
      },
      // 패널 '켜기'(사람이 누름 — 소리를 켤 수 있음)
      turnOn: function () {
        setKeepAliveWanted(win, true);
        return startAudio();
      },
      // 패널 '끄기'(이 브라우저에 기억) · 알림창 일시정지(이번 동기화만)
      turnOff: function (onlyNow) {
        if (!onlyNow) setKeepAliveWanted(win, false);
        playing = false;
        if (audio) { try { audio.pause(); } catch { /* 무시 */ } }
        clearSession();
        changed();
      },
      state: state,
      stop: function () {
        ended = true;
        if (!running) return;
        running = false;
        playing = false;
        blocked = false;
        if (audio) {
          try { audio.pause(); } catch { /* 무시 */ }
          try { win.URL.revokeObjectURL(audio.src); } catch { /* 무시 */ }
          audio = null;
        }
        clearSession();
        if (releaseLock) { releaseLock(); releaseLock = null; }
        if (win.document && typeof win.document.removeEventListener === "function") win.document.removeEventListener("visibilitychange", onVisible);
        if (worker) { try { worker.terminate(); } catch { /* 무시 */ } }
        worker = null;
        waiting = {};
        changed();
      }
    };
    return api;
  }

  async function runSyncJob(win, doogoOrigin, code, options) {
    var opts = options || {};
    if (!doogoOrigin) {
      win.alert("DB센터 주소를 알 수 없습니다. DB센터 동기화 화면에서 책갈피를 다시 만들어 주세요.");
      return;
    }
    // 1.20.0: 이 실행의 번호. 멈춘 작업으로 보고 끝냈으면(새 작업이 이 번호를 바꿈) 그 뒤 요청은 보내지 않고, 끝날 때 새 작업의 '작업 중' 표시를 지우지 않습니다.
    var runId = (win.__doogoSyncRunSeq = (Number(win.__doogoSyncRunSeq) || 0) + 1);
    var stopped = function () { return win.__doogoSyncRunId !== runId; };
    win.__doogoSyncRunning = true;
    win.__doogoSyncRunId = runId;
    markActivity(win);
    var resident = activeResident;
    var panel = createPanel(win.document, { minimize: true, onCancel: function () { void cancelSync(win, doogoOrigin); } });
    // 1.21.0: 동기화 취소가 이 실행을 찾고(지금 작업 코드 — 이어 가면 바뀜) 진행 중인 요청을 끊을 수 있게
    var current = { runId: runId, code: code, panel: panel, controllers: new Set(), cancelled: null };
    win.__doogoSyncCurrent = current;
    // 1.22.0: 다른 창을 봐도 계속(뒤 탭 타이머 · 백그라운드 유지 소리 · Web Lock) — 작업을 받으면 켜고 끝나면 끔
    var keeper = createBackgroundKeeper(win, doogoOrigin);
    keeper.attach(panel);
    if (resident) resident.jobStarted(code);
    var outcome = "error";
    panel.status("DB센터에서 작업을 받는 중…");
    var lastProgressAt = 0;
    // DB센터에 '이 창이 작업을 받았어요'(로그인 확인 중)를 먼저 알립니다(작업을 차지하지 않음 — 로그인 전이면 작업은 DB센터에서 그대로 기다림).
    // 로그인을 30초마다 다시 확인할 때(loginRetry)는 '로그인 필요'를 덮지 않게 보내지 않습니다.
    var helloSeen = opts.loginRetry ? Promise.resolve(null) : sendHello(win, doogoOrigin, code, "seen");
    var doogoFetch = guardFetch(win, win.fetch.bind(win), {
      label: "DB센터 응답",
      stopped: stopped,
      registry: current.controllers,
      timeoutFor: function (url) {
        var match = /\/runner\/[^/?#]+(\/[a-z-]+)?/.exec(url);
        return doogoTimeoutFor(match && match[1] ? match[1] : "");
      }
    });
    async function postJson(path, body) {
      // 작업을 받을 때(GET)는 책갈피 버전을 함께 보냅니다(운영 기록 'runner start').
      var url = doogoOrigin + "/api/baljuora/runner/" + encodeURIComponent(code) + path + (body === undefined && path === "" ? "?v=" + encodeURIComponent(VERSION) : "");
      var response = await doogoFetch(url, { method: body === undefined ? "GET" : "POST", headers: body === undefined ? undefined : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      var json = await response.json().catch(function () { return null; });
      if (!response.ok || !json || json.ok === false) {
        // 응답 번호를 붙여 일시 오류(5xx)는 다시 보내고, 취소·만료(409)·없는 작업(404)은 바로 멈춥니다(결과 보내기).
        var failure = SyncError((json && json.error && json.error.message) || "DB센터 응답 오류(" + response.status + ")");
        failure.status = response.status;
        throw failure;
      }
      return json.data;
    }
    var report = {
      progress: function (done, total, message) {
        panel.status(message);
        panel.progress(done, total);
        keeper.progress(message);
        var now = Date.now();
        if (now - lastProgressAt > 1500) {
          lastProgressAt = now;
          postJson("/progress", { done: done, total: total, message: message }).catch(function (error) {
            // 진행 표시는 실패해도 계속 — 단 DB센터에서 취소한 작업(409)이면 바로 멈춤(1.21.0, 다음 결과를 보낼 때까지 읽지 않게)
            if (error && error.status === 409 && /취소/.test(error.message || "")) stopRun(win, current, "doogo");
          });
        }
      },
      log: function (text, isError) { panel.log(text, isError); },
      // 1.22.0: 마지막 결과의 응답에 DB센터가 만든 결과 칸(report)이 오면 기억했다가 끝에 그립니다.
      results: function (body) {
        return postJson("/results", body).then(function (data) {
          if (body && body.final && data && data.report) finalReport = data.report;
          return data;
        });
      }
    };
    var finalReport = null;
    // 끝난 뒤 결과 칸: DB센터가 만든 결과가 있으면 "완료 · 성공 N건 · 실패 N건" + 파란·빨간 줄, 없으면(예전 서버) fallback 문구 그대로
    function showReport(data, fallback) {
      if (data && Array.isArray(data.groups)) {
        panel.report(data);
        var failed = Math.max(0, Number(data.failed) || 0);
        panel.status("완료 · 성공 " + reportNumber(data.ok) + "건 · 실패 " + reportNumber(failed) + "건" + (failed > 0 ? " — 빨간 '실패' 줄을 확인해 주세요." : ""));
      } else if (fallback) {
        panel.status(fallback);
      }
      panel.progress(1, 1);
    }
    // DB센터 일시 오류(연결 끊김·5xx)면 1·3초 뒤 두 번 더 묻습니다(운영 홈 상품 동기화의 이어 가기).
    async function postJsonRetry(path, body) {
      var waits = [1000, 3000];
      for (var attempt = 0; ; attempt += 1) {
        try {
          return await postJson(path, body);
        } catch (error) {
          var transient = !error || !error.status || error.status >= 500;
          if (!transient || attempt >= waits.length) throw error;
          await keeper.sleep(waits[attempt]);
        }
      }
    }
    var runner = null;
    try {
      var loadedScripts = [];
      try { loadedScripts = Array.prototype.map.call(win.document.scripts, function (script) { return script.src; }).filter(Boolean); } catch { /* 무시 */ }
      // resourceEntries(1.11.0): 대시보드 화면이 이미 부른 발주오라 주소(쿼리 포함)를 같은 조건으로 다시 부르려고 읽습니다(값·토큰 없음).
      var resourceEntries = function () { try { return win.performance && win.performance.getEntriesByType ? win.performance.getEntriesByType("resource") : []; } catch { return []; } };
      // 1.20.0: 이 창의 모든 요청(발주오라 API·화면 코드·DB센터 이미지·저장소 올리기)에 시간 제한을 둡니다(guardFetch).
      var pageFetch = guardFetch(win, win.fetch.bind(win), {
        timeoutFor: baljuoraTimeoutFor,
        label: function (url) { return String(url).indexOf(doogoOrigin) === 0 ? "DB센터 응답" : "발주오라 응답"; },
        stopped: stopped,
        registry: current.controllers
      });
      var runnerEnv = { sleep: keeper.sleep, fetch: pageFetch, locks: win.navigator && win.navigator.locks, consoleOrigin: win.location.origin, pagePath: win.location.pathname, loadedScripts: loadedScripts, apiBase: win.__doogoSyncApiBase || API_BASE, doogoOrigin: doogoOrigin, convertImage: makeImageConverter(win), resourceEntries: resourceEntries };
      runner = createRunner(runnerEnv);
      // 1.12.2: 작업을 받기 전에 발주오라 로그인부터 확인합니다. 로그인 전이면 작업을 쓰지 않고(DB센터에서 그대로 기다림) 이 창에서 기다렸다가
      // 로그인하면 저절로 시작합니다(예전에는 작업을 받은 뒤 로그인 오류로 작업이 끝나 DB센터에서 다시 눌러야 했음).
      panel.status("발주오라 로그인 확인 중…");
      try {
        runner.state.token = await runner.refreshToken();
      } catch (loginError) {
        // 1.20.0: DB센터에 '로그인 필요'를 알립니다(운영 홈이 "발주오라 창에서 로그인하면 바로 시작돼요"로 안내). DB센터가 더는 이 작업을
        // 기다리지 않으면(취소·다른 창에서 시작·끝남·만료) 로그인을 기다리지 않고 그만둡니다.
        await helloSeen;
        var answer = await sendHello(win, doogoOrigin, code, "login");
        var stopText = answer && (answer.gone || (answer.status && answer.status !== "waiting")) ? helloStopText(answer) : "";
        if (stopText) {
          clearLoginWait(win);
          // 1.21.0: DB센터에서 취소한 작업이면 오류가 아니라 '동기화 취소됨'으로 끝냅니다(아래 finally).
          if (answer && answer.status === "cancelled") current.cancelled = "doogo";
          panel.status(stopText);
          panel.log(describeError(loginError));
          return;
        }
        outcome = "login";
        rememberLoginWait(win, code);
        panel.status("발주오라에 로그인되어 있지 않아요. 이 창에서 로그인하면 기다리는 작업이 저절로 시작돼요.");
        panel.log(describeError(loginError) + " (작업은 DB센터에서 그대로 기다려요)");
        return;
      }
      // 작업을 받기 직전에 기다리는 표시를 지웁니다(작업 중에 페이지가 새로 열려도 같은 작업을 두 번 시작하지 않게).
      clearLoginWait(win);
      var job = await postJson("");
      // 작업을 받았으면 백그라운드 유지를 켭니다(소리를 못 켜면 패널에 '다른 창 봐도 계속하기' 버튼).
      void keeper.start();
      var jobLabel = job.type === "compare"
        ? (job.plan.ops === "full" ? "전체 동기화(발주오라 ↔ DB센터: 주문·매출처·매입처·상품·카테고리·배송 정책·묶음상품)" : job.plan.ops === "products" ? "상품 동기화(발주오라 상품 읽기 → DB센터 변경 보내기)" : "발주오라 상품 불러오기(비교)" + (job.plan.bundles ? " + 묶음상품" : "") + (job.plan.sales ? " + 판매·매출처" : ""))
        : job.type === "sales"
          ? (job.plan.ops === "orders" ? (job.plan.then === "products" ? "전체 동기화 ① " : "") + "주문 동기화(주문·매출처·매입처 " + job.plan.start + " ~ " + job.plan.end + ")" + (job.plan.then === "products" ? " → ② 상품 동기화" : "") : "판매·매출처 불러오기(" + job.plan.start + " ~ " + job.plan.end + ")")
          : job.plan.bundlesOnly ? "발주오라 묶음상품 " + (job.plan.bundleItems || []).length + "개 보내기" : "DB센터 변경 " + job.plan.items.length + "개 보내기" + ((job.plan.bundleItems || []).length ? " + 묶음상품 " + job.plan.bundleItems.length + "개" : "");
      panel.log("작업을 받았습니다: " + jobLabel);
      // 다음 작업으로 이어 갈 때(같은 창 · 같은 로그인): 작업마다 진단을 따로 모으도록 새 runner를 만들고 로그인 정보만 넘깁니다.
      var nextRunner = function () {
        var fresh = createRunner(runnerEnv);
        fresh.state.token = runner.state.token;
        runner = fresh;
        return fresh;
      };
      // 운영 홈 상품 동기화(1.10.0): 방금 읽은 발주오라 값으로 DB센터가 보낼 것을 정하면 같은 창에서 바로 보냅니다(책갈피를 다시 누르지 않음).
      // 전체 동기화(1.15.0, fullSync): DB센터가 먼저 발주오라 변경을 반영하고(그동안 /next가 wait — 0.8초 뒤 다시 물음), 다 반영하면 보낼 것을 줍니다.
      var runProductSync = async function (compared, fullSync) {
        if (fullSync) {
          // 1.22.0: 기록 줄은 끝난 일만(예전 "…반영하는 중…"이 끝난 뒤에도 마지막 줄로 남던 것) — 진행은 위 상태 줄에
          panel.log("✓ 발주오라 상품 " + compared.received + "개" + (compared.sales ? " · 주문 " + compared.sales.lines + "줄 · 매출처 " + compared.sales.buyers + "곳" + (compared.sales.suppliers ? " · 매입처 " + compared.sales.suppliers + "곳" : "") : "") + "을 읽었습니다.");
          panel.status("DB센터에 발주오라 변경을 반영하는 중… 창을 닫지 말아 주세요.");
        } else {
          panel.log("발주오라 상품 " + compared.received + "개를 읽었습니다. DB센터에서 보낼 변경을 정하는 중…");
          panel.status("DB센터에서 보낼 변경을 정하는 중…");
        }
        var next = await postJsonRetry("/next", {});
        var waitStarted = Date.now();
        var lastWaitLog = "";
        while (next && next.wait && !next.next) {
          if (Date.now() - waitStarted > 45 * 60000) throw SyncError("DB센터 반영이 45분 넘게 끝나지 않아 여기서 멈췄어요. DB센터 운영 홈의 '이어서 맞추기'로 이어서 할 수 있어요.");
          panel.status((next.message || "DB센터에 발주오라 변경을 반영하는 중…") + " 창을 닫지 말아 주세요.");
          if (next.total > 0) panel.progress(next.done, next.total);
          if (next.step && next.step !== lastWaitLog) {
            lastWaitLog = next.step;
            // 1.22.0: 단계 이름만(예: "· DB센터 반영: 발주오라에서 바뀐 상품 반영 60개") — 끝난 뒤 결과 칸에 건수가 나옴
            panel.log("· DB센터 반영: " + (next.stepLabel || next.message || "반영 중") + (next.total > 0 ? " " + next.total + "개" : ""));
          }
          await keeper.sleep(800);
          next = await postJsonRetry("/next", {});
        }
        if (!next || !next.next) {
          if (fullSync) panel.log("✓ DB센터 반영을 마쳤습니다. 발주오라로 보낼 변경은 없어요.");
          showReport(next && next.report, "완료: " + ((next && next.message) || "보낼 변경이 없어요.") + " DB센터 운영 홈에서 확인하세요.");
          return;
        }
        code = next.next.code;
        current.code = code;
        var pushJob = await postJson("");
        panel.log((fullSync ? "DB센터 반영을 마쳤습니다. 이어서 보내기: DB센터 변경 " : "이어서 보내기: DB센터 변경 ") + pushJob.plan.items.length + "개" + (pushJob.plan.categoryTree ? " + 카테고리 맞추기" : "") + ((pushJob.plan.bundleItems || []).length ? " + 묶음상품 " + pushJob.plan.bundleItems.length + "개" : ""));
        finalReport = null;
        var chained = await nextRunner().runPush(pushJob.plan, report, code);
        showReport(finalReport, "완료: 성공 " + chained.ok + "개 · 실패 " + chained.failed + "개" + ((pushJob.plan.bundleItems || []).length ? " · 묶음상품 " + (chained.bundlesOk || 0) + "개" : "") + ". DB센터 운영 홈에서 결과를 확인하세요.");
      };
      if (job.type === "compare") {
        var compared = await runner.runCompare(job.plan, report);
        if (job.plan.ops === "products" || job.plan.ops === "full") {
          await runProductSync(compared, job.plan.ops === "full");
        } else {
          showReport(finalReport, "완료: 발주오라 상품 " + compared.received + "개" + (compared.bundles !== null && compared.bundles !== undefined ? " · 묶음상품 " + compared.bundles + "개" : "") + (compared.sales ? " · 판매 " + compared.sales.lines + "줄 · 매출처 " + compared.sales.buyers + "곳" : "") + "을 읽었습니다. DB센터 화면에서 확인하세요.");
        }
      } else if (job.type === "sales") {
        var sold = await runner.runSales(job.plan, report, { final: true });
        var soldText = "판매 " + sold.lines + "줄 · 매출처 " + sold.buyers + "곳" + (job.plan.suppliers ? " · 매입처 " + sold.suppliers + "곳" : "") + "을 읽었습니다" + (sold.complete ? "." : "(주문은 일부만).");
        if (job.plan.then === "products") {
          // 운영 홈 전체 동기화(1.14.1, 2026-11-30): 주문을 다 읽으면 같은 창에서 상품 동기화(발주오라 상품 읽기 → DB센터 변경 보내기)로 이어 갑니다.
          panel.log("① 주문 동기화 완료: " + soldText + " 이어서 ② 상품 동기화를 시작해요.");
          panel.status("주문 동기화 완료 · 상품 동기화를 준비하는 중…");
          var nextSync = null;
          var nextError = "";
          try {
            nextSync = await postJsonRetry("/next", {});
          } catch (error) {
            nextError = describeError(error);
          }
          if (!nextSync || !nextSync.next) {
            panel.status("주문 동기화는 끝났지만 상품 동기화로 이어 가지 못했어요" + (nextError ? "(" + nextError + ")" : "") + ". DB센터 운영 홈에서 '이어서 상품 동기화'를 눌러 주세요.");
            panel.log("상품 동기화로 이어 가지 못했습니다" + (nextError ? ": " + nextError : ""), true);
            panel.progress(1, 1);
          } else {
            code = nextSync.next.code;
            current.code = code;
            var compareJob = await postJson("");
            panel.log("② 상품 동기화: 발주오라 상품을 읽는 중…");
            var comparedAll = await nextRunner().runCompare(compareJob.plan, report);
            await runProductSync(comparedAll);
          }
        } else {
          showReport(finalReport, "완료: " + soldText + (job.plan.ops === "orders" ? " DB센터 운영 홈에서 확인하세요." : " DB센터 판매 현황에서 확인하세요."));
        }
      } else {
        var pushed = await runner.runPush(job.plan, report, code);
        showReport(finalReport, "완료: " + (job.plan.bundlesOnly ? "묶음상품 성공 " + (pushed.bundlesOk || 0) + "개 · 실패 " + (pushed.bundlesFailed || 0) + "개" : "성공 " + pushed.ok + "개 · 실패 " + pushed.failed + "개" + ((job.plan.bundleItems || []).length ? " · 묶음상품 " + (pushed.bundlesOk || 0) + "개" : "")) + ". DB센터 화면에서 결과를 확인하세요.");
      }
      try { win.sessionStorage.removeItem("doogo-sync-code"); } catch { /* 무시 */ }
      outcome = "done";
    } catch (error) {
      // 1.21.0: DB센터에서 취소한 작업(결과·이어 가기가 409 "…취소…")은 오류가 아니라 취소로 끝냅니다(이 창에서 누른 취소는 이미 표시됨).
      if (!current.cancelled && error && error.status === 409 && /취소/.test(error.message || "")) stopRun(win, current, "doogo");
      if (!current.cancelled) {
        var message = describeError(error);
        panel.status("중단: " + message);
        panel.log(message, true);
        try {
          await postJson("/results", { final: true, error: message, diagnostics: runner ? runner.diagnostics({ fatal: true }) : { version: VERSION, fatal: true } });
        } catch { /* 작업이 이미 끝났거나 만료 */ }
      }
    } finally {
      keeper.stop();
      if (win.__doogoSyncCurrent === current) win.__doogoSyncCurrent = null;
      if (outcome !== "login") panel.cancellable(false);
      if (current.cancelled) {
        // 1.21.0: 취소한 실행 — 다른 작업이 이미 이 창에서 시작했으면 그 작업의 버튼 상태는 건드리지 않습니다.
        outcome = "cancelled";
        if (win.__doogoSyncRunId === runId) {
          win.__doogoSyncRunning = false;
          win.__doogoSyncRunId = 0;
        }
        if (current.cancelled === "doogo" && !panel.closed) {
          panel.status("DB센터에서 동기화를 취소했어요. 지금까지 바뀐 것은 그대로 두고 남은 일은 하지 않았어요.");
          panel.log("DB센터에서 취소한 작업이라 여기서 멈췄어요.");
        }
        if (!panel.closed) panel.note(CANCELLED_NOTE);
        if (!win.__doogoSyncRunning && resident) resident.jobEnded("cancelled", panel, code);
      } else if (!stopped()) {
        win.__doogoSyncRunning = false;
        win.__doogoSyncRunId = 0;
        if (resident) resident.jobEnded(outcome, panel, code);
      } else if (panel && !panel.closed) {
        panel.status("멈춘 작업으로 보고 끝냈어요. 새 작업이 이어서 시작했어요.");
      }
    }
  }

  var internals = {
    VERSION: VERSION,
    TIMEOUT_MS: TIMEOUT_MS,
    STUCK_AFTER_MS: STUCK_AFTER_MS,
    guardFetch: guardFetch,
    sendHello: sendHello,
    helloStopText: helloStopText,
    cancelSync: cancelSync,
    cancelAnswerText: cancelAnswerText,
    baljuoraTimeoutFor: baljuoraTimeoutFor,
    toNumber: toNumber,
    unwrap: unwrap,
    pickArray: pickArray,
    pageMeta: pageMeta,
    extractImages: extractImages,
    extractCategoryIds: extractCategoryIds,
    extractGroupPrice: extractGroupPrice,
    normalizeProduct: normalizeProduct,
    mergeSnapshots: mergeSnapshots,
    flattenCategories: flattenCategories,
    structureOf: structureOf,
    messagesOf: messagesOf,
    forbiddenProperties: forbiddenProperties,
    missingProperties: missingProperties,
    koreanFieldsOf: koreanFieldsOf,
    writable: writable,
    buildSellerProductPrices: buildSellerProductPrices,
    normalizeShippingPolicy: normalizeShippingPolicy,
    fitsProductImage: fitsProductImage,
    plainName: plainName,
    treeRootsOf: treeRootsOf,
    treeShapeProblem: treeShapeProblem,
    excludedTreeIds: excludedTreeIds,
    planTreeSave: planTreeSave,
    treeSaveBody: treeSaveBody,
    verifyTreeSave: verifyTreeSave,
    makeImageConverter: makeImageConverter,
    PRODUCT_IMAGE: PRODUCT_IMAGE,
    extractPurchaseCost: extractPurchaseCost,
    buildProductSuppliers: buildProductSuppliers,
    normalizeOrderItem: normalizeOrderItem,
    normalizeSeller: normalizeSeller,
    normalizeSupplier: normalizeSupplier,
    sellerNeedsDetail: sellerNeedsDetail,
    chunkPathsOf: chunkPathsOf,
    codeSnippets: codeSnippets,
    buildCreateBody: buildCreateBody,
    supplierNameKey: supplierNameKey,
    productNameKey: productNameKey,
    duplicateNameMessage: duplicateNameMessage,
    defaultSupplierName: defaultSupplierName,
    extractExtra: extractExtra,
    extraBodyFor: extraBodyFor,
    sameExtraValue: sameExtraValue,
    verifyApplied: verifyApplied,
    categoryCovers: categoryCovers,
    categoryLabel: categoryLabel,
    createRunner: createRunner,
    readCode: readCode,
    codeFromLocation: codeFromLocation,
    loginWaitCode: loginWaitCode,
    createPanel: createPanel,
    renderReport: renderReport,
    createBackgroundKeeper: createBackgroundKeeper,
    keepAliveWav: keepAliveWav,
    KEEPALIVE_KEY: KEEPALIVE_KEY,
    installResident: installResident,
    bookmarkletTest: bookmarkletTest,
    scriptHandoff: scriptHandoff,
    runSyncJob: runSyncJob,
    chooseMode: chooseMode,
    codeKey: codeKey,
    bundleNameKey: bundleNameKey,
    bundleRelationOf: bundleRelationOf,
    normalizeBundle: normalizeBundle,
    bundleReadShape: bundleReadShape,
    bundleProbeBody: bundleProbeBody,
    analyzeBundleProbe: analyzeBundleProbe,
    decideBundleShape: decideBundleShape,
    buildBundleBody: buildBundleBody,
    main: main
  };

  var scope = typeof window !== "undefined" ? window : globalThis;
  if (scope.__DOOGO_SYNC_TEST__) {
    scope.__DOOGO_SYNC_TEST__.internals = internals;
    return;
  }
  main(scope);
})();
