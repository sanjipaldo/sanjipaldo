// 발주오라 관리자 창 열기 링크 · 창에 남는 동기화 버튼 안내 · 휴대폰 책갈피 만들기(2026-11-27 관리자 요청
// "휴대폰(삼성 인터넷)에서는 책갈피를 누르기 어렵다 — 발주오라 창 오른쪽 아래에 동기화 아이콘이 있으면", 책갈피 1.12.0).
// DB센터는 브라우저 보안 때문에 발주오라 창 안에서 책갈피를 대신 누를 수 없어, 그 창에서 처음 한 번은 직접 눌러야 합니다.
// 한 번 누른 창에는 오른쪽 아래 '동기화' 버튼이 남고, DB센터 버튼을 누르면 같은 창에서 바로 시작합니다(lib/baljuora-window.ts).
// 2026-11-28 관리자 신고 "삼성 인터넷에서는 동기화 버튼이 안 생긴다": 삼성 인터넷·안드로이드 크롬은 북마크 목록에서 누르면 실행되지 않고
// 주소창에 북마크 이름을 쳐서 별(★)이 붙은 줄을 눌러야 실행돼서, 안내를 그 순서로 바꾸고 ① DB센터 화면에서 먼저 시험해 보기
// ② 휴대폰에서 발주오라 창을 열기 직전에 '발주오라 창에서 할 일'을 보여 주는 창(책갈피가 켜진 창이 없을 때)을 더했습니다.
// 2026-11-29 관리자 신고 "삼성 인터넷에서는 책갈피를 넣어도 아무 반응이 없다": 휴대폰은 파이어폭스 + 자동 동기화 스크립트
// (public/doogo-sync.user.js)로 확실하게 — '파이어폭스(자동)' 안내 탭, 안내 창의 '파이어폭스에서 열기', 설치된 브라우저는 안내 없이 바로.
import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Bookmark, CheckCircle2, ChevronDown, Copy, ExternalLink, RefreshCw, Smartphone, X, Zap } from "lucide-react";
import { toast } from "sonner";
import { BALJUORA_CONSOLE_ORIGIN } from "@repo/shared/baljuora-sync";
import { detectInstallPlatform, isStandaloneDisplay } from "@/lib/app-install";
import {
  BALJUORA_WINDOW_NAME,
  FIREFOX_STORE_URL,
  USERSCRIPT_PATH,
  VIOLENTMONKEY_URL,
  baljuoraRunner,
  bookmarkletHref,
  firefoxIntentUrl,
  markBaljuoraOpened,
  openBaljuoraWindow,
  openGuideHidden,
  openInFirefoxPreferred,
  setOpenGuideHidden,
  setOpenInFirefox,
  setSyncSetupHidden,
  useBaljuoraRunner,
  useBookmarkletCheck,
  useOpenInFirefox,
  userscriptVersion,
  useSyncDeviceReady,
  useUserscriptVersion
} from "@/lib/baljuora-window";
import { AdminSheetModal } from "./admin-sheet-modal";
import { Icon3D } from "@/components/icon3d/Icon3D";
import "./baljuora-window.css";

const BOOKMARK_NAME = "두고동기화";

function checkedAtText(at: number) {
  return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(at));
}

export type BaljuoraOpenMode = "direct" | "guide" | "firefox";

// 발주오라 창을 어떻게 열지: 책갈피가 켜진 창이 있거나 이 브라우저에 자동 동기화 스크립트가 있으면 바로,
// 휴대폰이면 '파이어폭스로 자동 동기화'를 켠 안드로이드는 '파이어폭스에서 열기', 그 밖에는 '발주오라 창에서 할 일'(바로 열기를 고르면 바로).
export function baljuoraOpenMode(): BaljuoraOpenMode {
  const platform = detectInstallPlatform();
  if (!platform.mobile || baljuoraRunner() || userscriptVersion()) return "direct";
  if (platform.os === "android" && platform.browser !== "firefox" && openInFirefoxPreferred()) return "firefox";
  return openGuideHidden() ? "direct" : "guide";
}

export function needsBaljuoraOpenGuide() {
  return baljuoraOpenMode() !== "direct";
}

// 발주오라 창 열기: 필요하면 안내 창을 먼저 띄우고 그 창의 버튼으로 엽니다. open()은 바로 열었으면 true.
export function useBaljuoraOpener() {
  const [pending, setPending] = useState<{ url: string; mode: BaljuoraOpenMode } | null>(null);
  const open = useCallback((url: string) => {
    const mode = baljuoraOpenMode();
    if (mode !== "direct") {
      setPending({ url, mode });
      return false;
    }
    openBaljuoraWindow(url);
    return true;
  }, []);
  const close = useCallback(() => setPending(null), []);
  const sheet = pending ? <BaljuoraOpenSheet url={pending.url} mode={pending.mode} onClose={close} /> : null;
  return { open, sheet };
}

// 파이어폭스에서 여는 링크: 진짜 링크(<a>)를 눌러야 휴대폰이 파이어폭스를 엽니다. 안내 창은 링크가 열린 다음에 닫습니다.
function FirefoxOpenLink({ url, className, children, onOpened }: { url: string; className?: string; children: ReactNode; onOpened?: () => void }) {
  return (
    <a className={className} href={firefoxIntentUrl(url)} onClick={() => { markBaljuoraOpened(); if (onOpened) window.setTimeout(onOpened, 0); }}>{children}</a>
  );
}

// 휴대폰에서 발주오라 창을 열기 직전에 보여 주는 안내 창(창이 열리면 바로 그 창으로 넘어가 DB센터 안내를 볼 수 없어서)
export function BaljuoraOpenSheet({ url, mode = "guide", onClose }: { url: string; mode?: BaljuoraOpenMode; onClose: () => void }) {
  const [view, setView] = useState<BaljuoraOpenMode>(mode === "firefox" ? "firefox" : "guide");
  if (view === "firefox") return <FirefoxOpenSheet url={url} onClose={onClose} onUseThisBrowser={() => setView("guide")} />;
  return <GuideOpenSheet url={url} onClose={onClose} />;
}

// '이 휴대폰은 파이어폭스로 자동 동기화'를 켠 경우: 파이어폭스(자동 동기화 스크립트 설치됨)에서 발주오라 창을 엽니다.
function FirefoxOpenSheet({ url, onClose, onUseThisBrowser }: { url: string; onClose: () => void; onUseThisBrowser: () => void }) {
  return (
    <AdminSheetModal
      kicker="파이어폭스 자동 동기화"
      title="파이어폭스에서 발주오라 창을 열어요"
      description="파이어폭스에 설치한 두고푸드 자동 동기화가 그 창에서 작업을 바로 시작해요."
      onClose={onClose}
      className="bjw-open-dialog"
      footer={(
        <div className="bjw-open-foot">
          <button type="button" className="bjw-open-alt" onClick={onUseThisBrowser}>이 브라우저에서 열기(책갈피)</button>
          <FirefoxOpenLink url={url} className="primary-action bjw-open-go" onOpened={onClose}><Zap size={16} aria-hidden="true" /> 파이어폭스에서 열기</FirefoxOpenLink>
        </div>
      )}
    >
      <ol className="bjw-open-steps">
        <li><b>파이어폭스에서 열기</b>를 누르면 파이어폭스가 열리고 발주오라 창에서 동기화가 저절로 시작돼요. 로그인 화면이 나오면 로그인해 주세요(로그인하면 이어서 시작).</li>
        <li>오른쪽 아래 버튼이 <b>동기화 완료</b>가 되면 이 화면으로 돌아와 결과를 확인하세요. DB센터는 끝난 것을 저절로 알아채요.</li>
      </ol>
      <p className="bjw-open-check">
        <span>파이어폭스가 열리지 않으면 <Link to="/admin/sync#bookmarklet-mobile" onClick={onClose}>파이어폭스 설치 방법 ›</Link> · <button type="button" className="bjw-link-button" onClick={() => { setOpenInFirefox(false); onUseThisBrowser(); }}>파이어폭스 자동 동기화 끄기</button></span>
      </p>
    </AdminSheetModal>
  );
}

function GuideOpenSheet({ url, onClose }: { url: string; onClose: () => void }) {
  const check = useBookmarkletCheck();
  const [skipNext, setSkipNext] = useState(false);
  const platform = detectInstallPlatform();
  const ios = platform.os === "ios";
  const android = platform.os === "android";
  // 삼성 인터넷은 책갈피를 실행하지 않는 일이 많아 파이어폭스 칸을 맨 위에, 다른 안드로이드 브라우저는 아래에 둡니다.
  const samsung = platform.browser === "samsung";
  const open = () => {
    if (skipNext) setOpenGuideHidden(true);
    openBaljuoraWindow(url);
    onClose();
  };
  const firefoxBox = android ? (
    <div className={`bjw-open-firefox${samsung ? " is-first" : ""}`}>
      <p><Zap size={16} aria-hidden="true" /><span><b>{samsung ? "삼성 인터넷은 책갈피가 실행되지 않을 수 있어요." : "책갈피가 실행되지 않으면"}</b> {samsung ? "파이어폭스 자동 동기화를 쓰면 확실해요(북마크 목록에서 누르면 실행되지 않아요)." : "(북마크 목록에서 누르면 실행되지 않아요) 파이어폭스 자동 동기화를 쓰세요."} 처음 한 번 설치하면 그다음부터는 버튼만 누르면 돼요.</span></p>
      <div>
        <FirefoxOpenLink url={url} className="bjw-firefox-button" onOpened={onClose}><Zap size={15} aria-hidden="true" /> 파이어폭스에서 열기</FirefoxOpenLink>
        <Link to="/admin/sync#bookmarklet-mobile" onClick={onClose}>처음 설치 방법 ›</Link>
      </div>
    </div>
  ) : null;
  return (
    <AdminSheetModal
      kicker="발주오라 창에서 할 일"
      title="열리는 발주오라 창에서 책갈피를 한 번 실행해 주세요"
      description="한 번 실행하면 그 창 오른쪽 아래에 '동기화' 버튼이 생기고 바로 시작돼요."
      onClose={onClose}
      className="bjw-open-dialog"
      footer={(
        <div className="bjw-open-foot">
          <label className="bjw-open-skip"><input type="checkbox" checked={skipNext} onChange={(event) => setSkipNext(event.target.checked)} /> 다음부터 이 안내 없이 바로 열기</label>
          <button type="button" className="primary-action bjw-open-go" onClick={open}><ExternalLink size={16} aria-hidden="true" /> 발주오라 창 열기</button>
        </div>
      )}
    >
      {samsung && firefoxBox}
      <ol className="bjw-open-steps">
        <li><b>발주오라 창 열기</b>를 누르면 발주오라 관리자 창이 열려요. 로그인 화면이 나오면 먼저 로그인해 주세요.</li>
        {ios
          ? <li>그 창에서 북마크(책 모양) › <b>{BOOKMARK_NAME}</b>를 누르세요.</li>
          : <li>그 창 <b>주소창</b>을 눌러 <b>{BOOKMARK_NAME}</b>를 입력하고, 아래 목록에서 <b>별(★)이 붙은 {BOOKMARK_NAME}</b> 줄을 누르세요. 키보드의 '이동'이나 검색어를 누르면 검색으로 넘어가요(북마크 목록에서 누르면 실행되지 않아요).</li>}
        <li>오른쪽 아래에 <b>동기화</b> 버튼이 생기고 바로 시작해요. 그 창을 닫지 않으면 다음부터는 이 과정 없이 DB센터 버튼만 누르면 돼요.</li>
      </ol>
      {check
        ? <p className="bjw-open-check is-ok"><CheckCircle2 size={16} aria-hidden="true" /><span>이 기기에서 책갈피가 잘 작동하는 걸 확인했어요({checkedAtText(check.at)})</span></p>
        : <p className="bjw-open-check"><span>아직 이 기기에서 책갈피를 확인하지 않았어요. 북마크가 없으면 먼저 <Link to="/admin/sync#bookmarklet-mobile" onClick={onClose}>책갈피 만들기 ›</Link> (만든 작업은 그대로 기다려요)</span></p>}
      {!samsung && firefoxBox}
    </AdminSheetModal>
  );
}

// '발주오라 관리자 창 다시 열기' 같은 링크: 새 탭 대신 같은 이름의 창으로(책갈피가 켜진 창이면 그 창에서 바로 시작)
export function BaljuoraWindowLink({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  const opener = useBaljuoraOpener();
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    opener.open(href);
  };
  return (
    <>
      <a className={className} href={href} target={BALJUORA_WINDOW_NAME} onClick={onClick}>{children}</a>
      {opener.sheet}
    </>
  );
}

// 작업을 기다리는 칸 아래 한 줄: 책갈피가 켜진 발주오라 창이 있으면 "그 창에서 바로 시작", 없으면 처음 한 번 할 일(휴대폰은 주소창 순서)
export function BaljuoraRunnerHint() {
  const runner = useBaljuoraRunner();
  const userscript = useUserscriptVersion();
  const firefox = useOpenInFirefox();
  const platform = detectInstallPlatform();
  if (userscript && !runner) {
    return (
      <p className="bjw-hint is-on" role="note">
        <Zap size={15} aria-hidden="true" />
        <span>이 브라우저에는 <b>자동 동기화</b>가 설치돼 있어요. 발주오라 창이 열리면 동기화가 저절로 시작돼요(로그인 화면이면 로그인한 뒤 시작). 창을 닫았다면 <b>발주오라 관리자 창 다시 열기</b>를 눌러 주세요.</span>
      </p>
    );
  }
  if (!runner && firefox && platform.os === "android" && platform.browser !== "firefox") {
    return (
      <p className="bjw-hint is-on" role="note">
        <Zap size={15} aria-hidden="true" />
        <span><b>파이어폭스 자동 동기화</b>가 켜져 있어요. <b>발주오라 관리자 창 다시 열기</b> › <b>파이어폭스에서 열기</b>를 누르면 파이어폭스 발주오라 창에서 저절로 시작돼요.</span>
      </p>
    );
  }
  if (runner) {
    return (
      <p className="bjw-hint is-on" role="note">
        <RefreshCw size={15} aria-hidden="true" />
        <span>발주오라 창 오른쪽 아래 <b>동기화</b> 버튼이 켜져 있어요. 그 창이 작업을 받아 바로 시작해요(휴대폰은 그 창으로 가면 시작) — 책갈피를 다시 누르지 않아도 돼요. 창이 새로 열렸다면 책갈피를 한 번 실행해 주세요.</span>
      </p>
    );
  }
  if (platform.mobile) {
    return (
      <p className="bjw-hint" role="note">
        <RefreshCw size={15} aria-hidden="true" />
        <span>
          {platform.os === "ios"
            ? <>발주오라 창에서 북마크(책 모양) › <b>{BOOKMARK_NAME}</b>를 누르면 시작돼요.</>
            : <>발주오라 창 <b>주소창</b>에 <b>{BOOKMARK_NAME}</b>를 입력하고 <b>별(★)이 붙은 줄</b>을 누르면 시작돼요(북마크 목록에서 누르면 실행되지 않아요).</>}
          {" "}한 번 실행하면 그 창 오른쪽 아래에 <b>동기화</b> 버튼이 생겨 다음부터는 DB센터 버튼만 누르면 돼요. <Link to="/admin/sync#bookmarklet-mobile">책갈피 만들기 ›</Link>
          {platform.os === "android" && <> · 책갈피가 안 되면 <Link to="/admin/sync#bookmarklet-mobile">파이어폭스 자동 동기화 ›</Link></>}
        </span>
      </p>
    );
  }
  return (
    <p className="bjw-hint" role="note">
      <RefreshCw size={15} aria-hidden="true" />
      <span>처음 한 번만 책갈피를 누르면 그 발주오라 창 오른쪽 아래에 <b>동기화</b> 버튼이 생겨요. 그 창을 닫지 않으면 다음부터는 DB센터 버튼만 눌러도 그 창에서 바로 시작돼요.</span>
    </p>
  );
}

type GuideTab = "samsung" | "chrome" | "ios";
const GUIDE_TABS: Array<{ id: GuideTab; label: string }> = [
  { id: "samsung", label: "삼성 인터넷" },
  { id: "chrome", label: "크롬" },
  { id: "ios", label: "아이폰" }
];

function defaultGuideTab(): GuideTab {
  const platform = detectInstallPlatform();
  if (platform.os === "ios") return "ios";
  if (platform.os === "android" && platform.browser !== "samsung") return "chrome";
  return "samsung";
}

const COPY_STEP = <>위 <b>책갈피 주소 복사</b>를 누릅니다.</>;
const ADDRESS_BAR_RUN = <>주소창을 눌러 <b>{BOOKMARK_NAME}</b>를 입력하고, 아래 목록에서 <b>별(★)이 붙은 {BOOKMARK_NAME}</b> 줄을 누릅니다</>;
const GUIDE_STEPS: Record<GuideTab, ReactNode[]> = {
  samsung: [
    COPY_STEP,
    <>주소창의 <b>☆</b>(별) 또는 메뉴(≡) › <b>현재 페이지 추가</b> › <b>북마크</b>로 지금 페이지를 북마크합니다.</>,
    <>아래 메뉴의 <b>북마크</b>에서 방금 만든 북마크를 길게 눌러 <b>편집</b> → 이름은 <b>{BOOKMARK_NAME}</b>, 주소(URL)는 모두 지우고 복사한 주소를 붙여 넣어 저장합니다.</>,
    <><b>이 화면에서 먼저 시험</b>: {ADDRESS_BAR_RUN}. "책갈피가 잘 작동해요"가 뜨면 성공이에요. 키보드의 '이동'이나 검색어를 누르면 검색으로 넘어가고, <b>북마크 목록에서 누르면 실행되지 않아요</b>.</>,
    <>DB센터 버튼으로 열린 발주오라 창에서도 똑같이 {ADDRESS_BAR_RUN}.</>
  ],
  chrome: [
    COPY_STEP,
    <>⋮ › <b>☆</b>(별)을 눌러 지금 페이지를 북마크하고, 아래에 뜨는 <b>수정</b>(또는 ⋮ › 북마크 › 그 북마크의 ⋮ › 수정)을 누릅니다.</>,
    <>이름은 <b>{BOOKMARK_NAME}</b>, URL은 모두 지우고 복사한 주소를 붙여 넣습니다.</>,
    <><b>이 화면에서 먼저 시험</b>: {ADDRESS_BAR_RUN}. "책갈피가 잘 작동해요"가 뜨면 성공이에요. 크롬은 <b>북마크 메뉴에서 누르면 실행되지 않고 주소창에서 골라야</b> 실행돼요.</>,
    <>DB센터 버튼으로 열린 발주오라 창에서도 똑같이 {ADDRESS_BAR_RUN}.</>
  ],
  ios: [
    COPY_STEP,
    <>공유(□↑) › <b>북마크 추가</b> › 저장합니다.</>,
    <>북마크(책 모양) › <b>편집</b> › 방금 만든 북마크 → 이름은 <b>{BOOKMARK_NAME}</b>, 주소는 모두 지우고 복사한 주소를 붙여 넣습니다.</>,
    <><b>이 화면에서 먼저 시험</b>: 북마크(책 모양) › <b>{BOOKMARK_NAME}</b>를 누릅니다. "책갈피가 잘 작동해요"가 뜨면 성공이에요.</>,
    <>DB센터 버튼으로 열린 발주오라 창에서도 북마크(책 모양) › <b>{BOOKMARK_NAME}</b>를 누릅니다.</>
  ]
};

// 파이어폭스 자동 동기화 설치(안드로이드 추천, 2026-11-29): 파이어폭스 → Violentmonkey → 두고푸드 자동 동기화 → 발주오라 로그인 → (삼성 인터넷이면) 파이어폭스로 열기 켜기
function FirefoxAutoSetup({ origin, consoleHome }: { origin: string; consoleHome: string }) {
  const platform = detectInstallPlatform();
  const userscript = useUserscriptVersion();
  const preferred = useOpenInFirefox();
  const inFirefox = platform.browser === "firefox";
  const android = platform.os === "android";
  const scriptUrl = `${origin}${USERSCRIPT_PATH}`;
  // 안드로이드의 다른 브라우저(삼성 인터넷·크롬)에서는 파이어폭스로 바로 열고, 파이어폭스·PC에서는 그대로 엽니다.
  const viaFirefox = (url: string) => (android && !inFirefox ? firefoxIntentUrl(url) : url);
  const openLabel = android && !inFirefox ? "파이어폭스에서 열기" : "열기";
  return (
    <section className="bjw-auto" id="firefox-auto" aria-labelledby="bjw-auto-title">
      <div className="bjw-auto-head">
        <span className="bjw-auto-icon" aria-hidden="true"><Zap size={18} /></span>
        <div>
          <h3 id="bjw-auto-title">파이어폭스 자동 동기화 <small>안드로이드 추천</small></h3>
          <p>삼성 인터넷은 북마크 목록에서 누른 책갈피를 실행하지 않아요. 파이어폭스에 <b>두고푸드 자동 동기화</b>를 한 번 설치하면 발주오라 창이 열릴 때마다 동기화가 저절로 시작돼요(책갈피·주소창 입력 없음).</p>
        </div>
      </div>
      {userscript && <p className="bjw-auto-ok"><CheckCircle2 size={16} aria-hidden="true" /> 이 브라우저에 자동 동기화가 설치돼 있어요(버전 {userscript}). 주문 동기화·상품 동기화를 누르면 발주오라 창에서 바로 시작돼요.</p>}
      <ol className="bjw-auto-steps">
        <li>
          <span><b>파이어폭스</b>를 설치합니다.</span>
          <a className="bjw-firefox-button" href={FIREFOX_STORE_URL} target="_blank" rel="noreferrer">Play 스토어에서 받기</a>
        </li>
        <li>
          <span>파이어폭스에서 <b>Violentmonkey</b>(무료 부가 기능)를 <b>파이어폭스에 추가</b> → <b>추가</b>합니다.</span>
          <a className="bjw-firefox-button" href={viaFirefox(VIOLENTMONKEY_URL)}>{openLabel}</a>
        </li>
        <li>
          <span>파이어폭스에서 <b>두고푸드 자동 동기화</b>를 열어 Violentmonkey 화면의 <b>설치</b>를 누릅니다.</span>
          <a className="bjw-firefox-button" href={viaFirefox(scriptUrl)}>{openLabel}</a>
          <small>설치 화면이 안 나오면 Violentmonkey 메뉴 › + › 'URL에서 설치'에 <code>{scriptUrl}</code></small>
        </li>
        <li>
          <span>파이어폭스에서 <b>발주오라에 로그인</b>합니다. 오른쪽 아래에 <b>동기화</b> 버튼이 보이면 설치 끝이에요.</span>
          <a className="bjw-firefox-button" href={viaFirefox(consoleHome)}>{openLabel}</a>
        </li>
        <li>
          {android && !inFirefox ? (
            <>
              <label className="bjw-auto-toggle">
                <input type="checkbox" checked={preferred} onChange={(event) => { setOpenInFirefox(event.target.checked); toast.success(event.target.checked ? "이제 발주오라 창을 열 때 '파이어폭스에서 열기'로 시작해요." : "파이어폭스 자동 동기화를 껐어요."); }} />
                <span><b>이 휴대폰은 파이어폭스로 자동 동기화</b></span>
              </label>
              <small>켜 두면 이 브라우저(DB센터)에서 <b>주문 동기화</b>·<b>상품 동기화</b>를 누를 때 <b>파이어폭스에서 열기</b> 한 번으로 시작돼요. DB센터도 파이어폭스로 열면 버튼 한 번이면 돼요.</small>
            </>
          ) : (
            <span>이제 이 브라우저에서 DB센터 <b>주문 동기화</b>·<b>상품 동기화</b>를 누르면 발주오라 창에서 저절로 시작돼요.</span>
          )}
        </li>
      </ol>
      <p className="bjw-auto-note">발주오라 아이디·비밀번호·로그인 정보는 읽거나 보내지 않아요(로그인은 직접). PC 크롬·엣지도 Tampermonkey나 Violentmonkey에 같은 주소로 설치하면 책갈피 없이 동기화 버튼이 늘 켜져요. 발주오라에 로그아웃돼 있었다면 그 창에서 로그인하면 기다리던 작업이 저절로 시작돼요.</p>
    </section>
  );
}

// 휴대폰에서 동기화하기: ① 파이어폭스 자동 동기화(안드로이드 추천) ② 책갈피(북마크를 하나 만들고 주소를 책갈피 주소로 바꾼 뒤, 이 화면에서 먼저 시험하고 발주오라 창에서 실행)
export function MobileBookmarkletGuide({ origin, open, consoleHome = `${BALJUORA_CONSOLE_ORIGIN}/` }: { origin: string; open: boolean; consoleHome?: string }) {
  const [tab, setTab] = useState<GuideTab>(defaultGuideTab);
  const ios = detectInstallPlatform().os === "ios";
  const [copied, setCopied] = useState(false);
  const [showRaw, setShowRaw] = useState(false);
  const check = useBookmarkletCheck();
  const ref = useRef<HTMLDetailsElement>(null);
  const href = bookmarkletHref(origin);
  // 운영 홈의 '책갈피 만들기' 링크(/admin/sync#bookmarklet-mobile)로 오면 펼쳐서 보여 줍니다.
  useEffect(() => {
    if (window.location.hash !== "#bookmarklet-mobile" || !ref.current) return;
    ref.current.open = true;
    ref.current.scrollIntoView?.({ block: "start" });
  }, []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(href);
      setCopied(true);
      toast.success("책갈피 주소를 복사했어요. 북마크 주소(URL) 칸에 붙여 넣으세요.");
    } catch {
      setShowRaw(true);
      toast.error("자동으로 복사하지 못했어요. 아래 주소 칸을 길게 눌러 모두 선택한 뒤 복사해 주세요.");
    }
  };
  return (
    <details className="bjw-mobile" id="bookmarklet-mobile" ref={ref} open={open}>
      <summary>
        <Smartphone size={17} aria-hidden="true" />
        <span>휴대폰에서 동기화하기</span>
        <small>{ios ? "아이폰 책갈피" : "파이어폭스 자동 · 책갈피"}</small>
      </summary>
      <div className="bjw-mobile-body">
        {!ios && <FirefoxAutoSetup origin={origin} consoleHome={consoleHome} />}
        <h3 className="bjw-mobile-sub">책갈피로 쓰기 <small>삼성 인터넷 · 크롬 · 아이폰</small></h3>
        {check && <p className="bjw-mobile-check" role="status"><CheckCircle2 size={16} aria-hidden="true" /> 이 기기에서 책갈피가 잘 작동해요({checkedAtText(check.at)} 확인)</p>}
        <div className="bjw-mobile-copy">
          <button type="button" className="primary-action" onClick={() => void copy()}><Copy size={15} aria-hidden="true" /> {copied ? "복사했어요" : "책갈피 주소 복사"}</button>
          <small>북마크를 하나 만들고 그 주소(URL)를 이 주소로 바꾸면 책갈피가 돼요. 이름은 <b>{BOOKMARK_NAME}</b>로 해 두면 찾기 쉬워요. 예전에 복사한 주소로 만든 북마크는 지우고 새로 만들어 주세요(삼성 인터넷은 띄어쓰기가 있는 주소를 저장하지 않아요).</small>
        </div>
        {showRaw && <textarea className="bjw-mobile-raw" readOnly value={href} aria-label="책갈피 주소" onFocus={(event) => event.currentTarget.select()} />}
        <div className="bjw-mobile-tabs" role="tablist" aria-label="브라우저 고르기">
          {GUIDE_TABS.map((item) => (
            <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} className={tab === item.id ? "is-active" : ""} onClick={() => setTab(item.id)}>{item.label}</button>
          ))}
        </div>
        <ol className="bjw-mobile-steps" role="tabpanel" aria-label={`${GUIDE_TABS.find((item) => item.id === tab)?.label} 순서`}>
          {GUIDE_STEPS[tab].map((step, index) => <li key={`${tab}-${index}`}>{step}</li>)}
        </ol>
        <p className="bjw-mobile-after">한 번 실행되면 그 발주오라 창 오른쪽 아래에 <b>동기화</b> 버튼이 생겨요. 그 창(탭)을 닫지 않으면 다음부터는 DB센터의 <b>주문 동기화</b>·<b>상품 동기화</b>만 누르면 그 창에서 바로 시작돼요.</p>
        <p className="bjw-mobile-note">홈 화면의 두고푸드 앱으로 열면 발주오라 창이 앱 안의 작은 창으로 열려 북마크를 쓸 수 없어요. 그 창 메뉴의 <b>브라우저에서 열기</b>를 누르거나 삼성 인터넷·크롬에서 DB센터를 열어 주세요.</p>
      </div>
    </details>
  );
}

// 운영 홈 '이 기기에서 동기화 준비' 칸(2026-11-29 관리자 요청 "메인 홈에서도 책갈피를 복사하고 코드를 넣을 수 있게 — 그 휴대폰에
// 동기화가 완벽하게 되어 있으면 그 칸은 안 보이게"): 책갈피 주소(코드) 칸 + 복사 + 북마크에 넣는 순서(휴대폰은 브라우저별, PC는 끌어다 놓기).
// 이 기기가 준비됐으면(useSyncDeviceReady: 자동 동기화 스크립트·파이어폭스 켬·발주오라 창 알림·책갈피 시험 성공·숨기기) 그리지 않습니다.
export function HomeSyncSetupCard({ origin }: { origin: string }) {
  const ready = useSyncDeviceReady();
  const platform = detectInstallPlatform();
  const mobile = platform.mobile;
  const [tab, setTab] = useState<GuideTab>(defaultGuideTab);
  const [stepsOpen, setStepsOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const dragRef = useRef<HTMLAnchorElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const href = bookmarkletHref(origin);
  // React는 javascript: 주소를 막아서 끌어다 놓는 버튼의 주소는 직접 넣습니다(동기화 화면 BookmarkletLink와 같음).
  useEffect(() => {
    dragRef.current?.setAttribute("href", href);
  }, [href, ready, mobile]);
  if (ready) return null;
  const standalone = typeof window !== "undefined" && isStandaloneDisplay(window);
  const place = !mobile ? "컴퓨터" : platform.os === "ios" ? "아이폰" : "휴대폰";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(href);
      setCopied(true);
      setStepsOpen(true);
      toast.success(mobile ? "책갈피 주소를 복사했어요. 아래 순서대로 북마크 주소(URL)에 붙여 넣으세요." : "책갈피 주소를 복사했어요. 북마크를 하나 만들고 주소(URL)에 붙여 넣으세요.");
    } catch {
      setStepsOpen(true);
      codeRef.current?.focus();
      codeRef.current?.select();
      toast.error("자동으로 복사하지 못했어요. 주소 칸을 길게 눌러 모두 선택한 뒤 복사해 주세요.");
    }
  };
  const hide = () => {
    setSyncSetupHidden(true);
    toast.success("이 기기에서는 이 칸을 숨겼어요. 책갈피 안내는 발주오라 동기화 화면에 늘 있어요.");
  };
  return (
    <section className="bjw-home" aria-labelledby="bjw-home-title">
      <div className="bjw-home-head">
        {/* 3D 그림(2026-12-03 관리자 요청 "메인 홈 동기화 칸도 3D로"): 휴대폰 📱 · 컴퓨터 🔖 */}
        <Icon3D name={mobile ? "mobile-phone" : "bookmark"} tone="green" className="bjw-home-icon" />
        <div className="bjw-home-title">
          <h2 id="bjw-home-title">이 {place}에서 동기화 준비</h2>
          <p>
            {mobile
              ? <>책갈피를 한 번 만들어 두면 발주오라 창에서 바로 동기화돼요. 아래 <b>책갈피 주소 복사</b> → 북마크 주소(URL)에 붙여 넣기.</>
              : <>아래 <b>두고푸드 동기화</b>를 즐겨찾기(북마크) 막대로 끌어다 놓거나, 주소를 복사해 북마크 주소(URL)에 붙여 넣으세요.</>}
          </p>
        </div>
        <button type="button" className="bjw-home-hide" onClick={hide} aria-label="이 기기에서 이 칸 숨기기"><X size={15} aria-hidden="true" /><span>숨기기</span></button>
      </div>
      <div className="bjw-home-code">
        <input ref={codeRef} readOnly value={href} aria-label="책갈피 주소(코드)" spellCheck={false} onFocus={(event) => event.currentTarget.select()} />
        <button type="button" className="primary-action" onClick={() => void copy()}><Copy size={15} aria-hidden="true" /> {copied ? "복사했어요" : "책갈피 주소 복사"}</button>
      </div>
      {!mobile && (
        <div className="bjw-home-drag">
          <a ref={dragRef} className="bjw-home-drag-link" draggable onClick={(event) => { event.preventDefault(); toast.info("이 버튼은 누르는 게 아니라 즐겨찾기(북마크) 막대로 끌어다 놓는 버튼이에요."); }}>
            <Bookmark size={15} aria-hidden="true" /> 두고푸드 동기화
          </a>
          <small>← 즐겨찾기 막대로 끌어다 놓기 · 막대가 안 보이면 Ctrl+Shift+B(맥은 ⌘+Shift+B)</small>
        </div>
      )}
      {mobile && (
        <button type="button" className="bjw-home-toggle" aria-expanded={stepsOpen} onClick={() => setStepsOpen((value) => !value)}>
          북마크에 넣는 방법 <ChevronDown size={16} aria-hidden="true" />
        </button>
      )}
      {mobile && stepsOpen && (
        <div className="bjw-home-steps">
          <div className="bjw-mobile-tabs" role="tablist" aria-label="브라우저 고르기">
            {GUIDE_TABS.map((item) => (
              <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} className={tab === item.id ? "is-active" : ""} onClick={() => setTab(item.id)}>{item.label}</button>
            ))}
          </div>
          <ol className="bjw-mobile-steps" role="tabpanel" aria-label={`${GUIDE_TABS.find((item) => item.id === tab)?.label} 순서`}>
            {GUIDE_STEPS[tab].map((step, index) => <li key={`${tab}-${index}`}>{step}</li>)}
          </ol>
        </div>
      )}
      {standalone && <p className="bjw-home-note">두고푸드 앱(홈 화면 아이콘)으로 열면 발주오라 창이 앱 안의 작은 창이라 북마크를 쓸 수 없어요. 삼성 인터넷·크롬에서 DB센터를 열어 주세요.</p>}
      <div className="bjw-home-foot">
        {platform.os === "android" && platform.browser !== "firefox" && (
          <Link className="bjw-home-firefox" to="/admin/sync#bookmarklet-mobile"><Zap size={14} aria-hidden="true" /> 책갈피가 안 되면 파이어폭스 자동 동기화 ›</Link>
        )}
        <small>이 기기에서 책갈피가 한 번 실행되면(책갈피 시험 성공 · 발주오라 창에서 동기화 시작) 이 칸은 저절로 사라져요.</small>
      </div>
    </section>
  );
}
