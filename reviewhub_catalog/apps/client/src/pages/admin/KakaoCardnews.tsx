// 카톡 상품 안내 이미지(2026-12-28 관리자 요청 — 다른 회사가 오픈채팅 단톡방에 올리는 "상품 안내" 이미지(표지 + 품절·재입고 ·
// 가격 인상·인하 목록)를 두고푸드 모양으로 · 격주마다(2026-12-30부터 매주 월요일) 잘 팔리는 상품(TOP 10)도 함께 · MD가 '품절·가격 카톡'에서 이미지를 받아(ZIP)
// 압축을 풀고 카톡으로 바로 보내게 · 마스터 관리자가 모두 관리): 관리자 공지·팝업 > '품절·가격 카톡'(KakaoNoticesAdmin.tsx)의 ③ 칸.
// - 고른 날짜의 품절·재입고·신규·가격 인상·인하 + 주간 TOP 10을 서버(GET /api/catalog/admin/kakao-cardnews?day=)에서 받아
//   설정(뺄 카테고리·상품 · 신규 넣기 · TOP 10 · 맨 아래 안내 글)을 적용하고(공용 규칙 packages/shared/src/kakao-cardnews.ts)
//   캔버스로 PNG를 그려(kakao-cardnews-render.ts) 미리보기 · ZIP 받기(lib/zip-store.ts) · 한 장 저장 · 휴대폰 공유(Web Share)를 합니다.
// - 설정은 모든 관리자가 같이 씁니다(PUT /api/catalog/admin/kakao-cardnews/settings — 다른 관리자가 먼저 바꿨으면 409).
//   저장하지 않은 설정은 이번 이미지에만 적용되고, 'TOP 10 넣기' 스위치는 이번 한 번만(저장하지 않음).
// - 모양: 카드·칩·버튼은 같은 화면의 .mpa-share-*·.spa-*(추천 상품·팝업 관리), 미리보기·설정 칸만 kakao-cardnews.css(.kcn-*).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, Download, FileArchive, RefreshCw, RotateCcw, Save, Share2, X } from "lucide-react";
import { toast } from "sonner";
import {
  CARDNEWS_EXCLUDE_MAX,
  CARDNEWS_FOOTER_MAX,
  CARDNEWS_PICKS_MODES,
  CARDNEWS_PICKS_MODE_LABELS,
  applyCardnewsSettings,
  cardnewsCounts,
  cardnewsDayText,
  cardnewsImageName,
  cardnewsPageLabel,
  cardnewsPicksDefault,
  cardnewsZipName,
  nextCardnewsPicksDay,
  normalizeCardnewsSettings,
  planCardnewsPages,
  sameCardnewsSettings,
  type CardnewsPicksMode,
  type CardnewsSavedSettings,
  type CardnewsSettings,
  type KakaoCardnewsView
} from "@repo/shared/kakao-cardnews";
import { apiFetch } from "@/lib/api";
import { buildStoredZip } from "@/lib/zip-store";
import { Icon3D } from "@/components/icon3d/Icon3D";
import { AdminSheetModal } from "./admin-sheet-modal";
import { cardnewsPicksPeriodText, isCardnewsAbort, renderCardnewsPages, revokeCardnewsPages, type CardnewsRenderedPage } from "./kakao-cardnews-render";
import { jsonInit, readData } from "./sales-admin-shared";
import "./kakao-cardnews.css";

const LOAD_ERROR = "상품 안내 이미지 자료를 불러오지 못했어요.";
const CONFLICT_MESSAGE = "다른 관리자가 먼저 설정을 바꿨어요. 새 설정을 불러왔으니 다시 고쳐 저장해 주세요.";
/** 설정을 고친 뒤 이만큼 멈추면 다시 그림(글자를 칠 때마다 그리지 않게) */
const RENDER_DELAY_MS = 450;

const PICKS_MODE_SHORT: Record<CardnewsPicksMode, string> = { round: "매주 월요일", always: "날마다", off: "넣지 않음" };

type RenderState =
  | { status: "idle" }
  | { status: "rendering"; done: number; total: number }
  | { status: "done" }
  | { status: "error"; message: string };

type Named = { id: string; name: string };

function errorText(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

/** "12월 28일 오후 3:10" (한국 시각) */
function savedAtText(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }).format(date);
}

/** 내려받기: 브라우저 저장(주소는 조금 뒤에 지움 — 바로 지우면 일부 브라우저가 받다가 멈춤) */
function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  clickDownload(url, name);
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function clickDownload(url: string, name: string) {
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

/** 손가락으로 쓰는 기기(휴대폰·태블릿)인지 — PC 공유 창에는 카카오톡이 없어 휴대폰에서만 공유 버튼을 보여 줌 */
function isTouchDevice() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(pointer: coarse)").matches;
}

/** 휴대폰 공유 창으로 사진 여러 장을 보낼 수 있는지(카카오톡을 고르면 단톡방에 사진으로) */
function canShareFiles(files: File[]) {
  if (files.length === 0 || typeof navigator === "undefined" || !isTouchDevice()) return false;
  if (typeof navigator.share !== "function" || typeof navigator.canShare !== "function") return false;
  try {
    return navigator.canShare({ files });
  } catch {
    return false;
  }
}

/** 이날 목록·TOP 10에 나온 상품(뺄 상품 고르기) — 옵션 이름이 붙은 것보다 짧은 이름을 씀 */
function productChoices(view: KakaoCardnewsView): Named[] {
  const names = new Map<string, string>();
  const add = (id: string, name: string) => {
    const clean = name.trim();
    if (!id || !clean) return;
    const before = names.get(id);
    if (!before || clean.length < before.length) names.set(id, clean);
  };
  for (const item of [...view.soldOut, ...view.restocked, ...view.newProducts]) add(item.productId, item.name);
  for (const row of [...view.up, ...view.down]) add(row.productId, row.name);
  for (const group of view.picks?.groups ?? []) for (const pick of group.items) add(pick.productId, pick.name);
  return [...names].map(([id, name]) => ({ id, name })).sort((first, second) => first.name.localeCompare(second.name, "ko"));
}

function settingsSummary(settings: CardnewsSettings) {
  const parts = [`TOP 10 ${PICKS_MODE_SHORT[settings.picksMode]}`, settings.includeNew ? "신규 상품 넣음" : "신규 상품 뺌"];
  if (settings.excludeCategoryIds.length > 0) parts.push(`뺀 카테고리 ${settings.excludeCategoryIds.length}`);
  if (settings.excludeProductIds.length > 0) parts.push(`뺀 상품 ${settings.excludeProductIds.length}`);
  if (settings.footerNote) parts.push("맨 아래 안내 글");
  return parts.join(" · ");
}

/** TOP 10 스위치 밑 글 */
function picksHint(view: KakaoCardnewsView, mode: CardnewsPicksMode, isDefault: boolean) {
  const picks = view.picks;
  if (!picks || picks.groups.every((group) => group.items.length === 0)) return "주간 TOP 10 상품을 불러오지 못했어요.";
  const period = cardnewsPicksPeriodText(picks);
  if (mode === "off") return `설정이 '넣지 않음'이에요 · 이번만 켤 수 있어요 (${period})`;
  if (mode === "always") return `설정이 '날마다'예요 · ${period}`;
  if (isDefault) return `이날은 주간 TOP 10을 보내는 날이에요 · ${period}`;
  const next = nextCardnewsPicksDay(view.day, picks.anchor);
  return next ? `다음 TOP 10 날은 ${cardnewsDayText(next)}이에요 · 이번만 켤 수 있어요` : "이번만 켤 수 있어요";
}

export function KakaoCardnews({ day, today, reloadKey }: {
  /** 위 '보낼 날짜'에서 고른 날(YYYY-MM-DD) */
  day: string;
  /** 오늘(한국 날짜) — 고른 날이 오늘이면 표지 제목이 "오늘의 상품 변동" */
  today: string;
  /** 위 '새로 고침'을 누를 때마다 바뀜 */
  reloadKey: number;
}) {
  const [view, setView] = useState<KakaoCardnewsView | null>(null);
  const [saved, setSaved] = useState<CardnewsSavedSettings | null>(null);
  const [draft, setDraft] = useState<CardnewsSettings | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  // 'TOP 10 넣기'를 이번만 바꾼 값(날짜·TOP 10 설정이 바뀌면 다시 설정대로)
  const [picksChoice, setPicksChoice] = useState<{ key: string; on: boolean } | null>(null);
  const [pages, setPages] = useState<CardnewsRenderedPage[]>([]);
  const [pending, setPending] = useState<CardnewsRenderedPage[]>([]);
  const [render, setRender] = useState<RenderState>({ status: "idle" });
  const [renderNonce, setRenderNonce] = useState(0);
  const [saving, setSaving] = useState(false);
  const [zipping, setZipping] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [viewing, setViewing] = useState<number | null>(null);
  const requestRef = useRef(0);
  const savedRef = useRef<CardnewsSavedSettings | null>(null);
  const draftRef = useRef<CardnewsSettings | null>(null);
  const pagesRef = useRef<CardnewsRenderedPage[]>([]);
  draftRef.current = draft;

  const load = useCallback(async () => {
    const request = ++requestRef.current;
    setLoading(true);
    try {
      const data = await readData<KakaoCardnewsView>(await apiFetch(`/catalog/admin/kakao-cardnews?day=${encodeURIComponent(day)}`, { silent: true }));
      if (request !== requestRef.current) return null;
      const before = savedRef.current;
      const current = draftRef.current;
      // 저장 안 한 설정은 날짜를 바꿔도 그대로(다른 관리자가 그사이 저장했으면 새 설정으로)
      const keepDraft = Boolean(before && current && before.updatedAt === data.settings.updatedAt && !sameCardnewsSettings(current, before));
      if (!keepDraft) {
        if (before && current && !sameCardnewsSettings(current, before)) toast.info("다른 관리자가 이미지 설정을 바꿔 새 설정을 불러왔어요.");
        setDraft(normalizeCardnewsSettings(data.settings));
      }
      savedRef.current = data.settings;
      setSaved(data.settings);
      setView(data);
      setLoadError(null);
      return null;
    } catch (error) {
      if (request !== requestRef.current) return null;
      const message = errorText(error, LOAD_ERROR);
      setLoadError(message);
      return message;
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  }, [day]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  // 화면을 떠나면 만든 이미지 주소를 지움
  useEffect(() => () => {
    revokeCardnewsPages(pagesRef.current);
    pagesRef.current = [];
  }, []);

  const choiceKey = view && draft ? `${view.day}|${draft.picksMode}` : "";
  const picksDefault = view && draft ? cardnewsPicksDefault(view.day, view.picks, draft.picksMode) : false;
  const includePicks = picksChoice && picksChoice.key === choiceKey ? picksChoice.on : picksDefault;
  const picksReady = Boolean(view?.picks && view.picks.groups.some((group) => group.items.length > 0));

  const content = useMemo(() => (view && draft ? applyCardnewsSettings(view, draft, { includePicks }) : null), [view, draft, includePicks]);
  const plan = useMemo(() => (content ? planCardnewsPages(content) : null), [content]);
  const counts = useMemo(() => (content ? cardnewsCounts(content) : null), [content]);

  // 자료·설정이 바뀌면 조금 기다렸다가 다시 그림 — 다 그릴 때까지 앞 이미지를 보여 주고, 처음이면 한 장씩 먼저 보여 줌
  // (다시 불러오는 동안·실패했을 때는 자료가 그대로라 다시 그리지 않음 — 새 자료가 오면 그때 그림)
  useEffect(() => {
    if (!content || !plan) return;
    const controller = new AbortController();
    let made: CardnewsRenderedPage[] = [];
    setRender({ status: "rendering", done: 0, total: plan.pages.length });
    const timer = window.setTimeout(() => {
      setPending([]);
      renderCardnewsPages({ content, plan, today }, {
        signal: controller.signal,
        onPage: (page, done, total) => {
          made = [...made, page];
          setPending(made);
          setRender({ status: "rendering", done, total });
        }
      }).then((result) => {
        if (controller.signal.aborted) {
          revokeCardnewsPages(result);
          return;
        }
        revokeCardnewsPages(pagesRef.current);
        pagesRef.current = result;
        setPages(result);
        setPending([]);
        setRender({ status: "done" });
      }).catch((error: unknown) => {
        setPending([]);
        if (controller.signal.aborted || isCardnewsAbort(error)) return;
        setRender({ status: "error", message: errorText(error, "이미지를 만들지 못했어요.") });
      });
    }, RENDER_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [content, plan, today, renderNonce]);

  const shareFiles = useMemo(() => pages.map((item) => new File([item.blob], item.page.fileName, { type: "image/png" })), [pages]);
  const shareable = useMemo(() => canShareFiles(shareFiles), [shareFiles]);
  const choices = useMemo(() => (view ? productChoices(view) : []), [view]);

  const ready = render.status === "done" && pages.length > 0 && !loading;
  const rendering = render.status === "rendering";
  const shown = pages.length > 0 ? pages : pending;
  const total = plan?.pages.length ?? 0;
  const dirty = Boolean(draft && saved && !sameCardnewsSettings(draft, saved));

  const patchDraft = (patch: Partial<CardnewsSettings>) => setDraft((current) => (current ? { ...current, ...patch } : current));

  const toggleCategory = (id: string) => setDraft((current) => {
    if (!current) return current;
    const has = current.excludeCategoryIds.includes(id);
    if (!has && current.excludeCategoryIds.length >= CARDNEWS_EXCLUDE_MAX) return current;
    return { ...current, excludeCategoryIds: has ? current.excludeCategoryIds.filter((value) => value !== id) : [...current.excludeCategoryIds, id] };
  });

  const addProduct = (id: string) => {
    if (!id || !draft || draft.excludeProductIds.includes(id)) return;
    if (draft.excludeProductIds.length >= CARDNEWS_EXCLUDE_MAX) {
      toast.error(`뺄 상품은 ${CARDNEWS_EXCLUDE_MAX}개까지 고를 수 있어요.`);
      return;
    }
    patchDraft({ excludeProductIds: [...draft.excludeProductIds, id] });
  };

  const removeProduct = (id: string) => setDraft((current) => (current ? { ...current, excludeProductIds: current.excludeProductIds.filter((value) => value !== id) } : current));

  const save = async () => {
    if (!draft || !saved || saving) return;
    setSaving(true);
    try {
      const response = await apiFetch("/catalog/admin/kakao-cardnews/settings", {
        ...jsonInit("PUT", { settings: normalizeCardnewsSettings(draft), baseUpdatedAt: saved.updatedAt }),
        silent: true
      });
      if (response.status === 409) {
        toast.error(CONFLICT_MESSAGE);
        // 새 설정을 불러와 화면을 그 설정으로(알림은 위에서 한 번만)
        savedRef.current = null;
        await load();
        return;
      }
      const data = await readData<{ settings: CardnewsSavedSettings }>(response);
      savedRef.current = data.settings;
      setSaved(data.settings);
      if (!sameCardnewsSettings(draft, data.settings)) setDraft(normalizeCardnewsSettings(data.settings));
      toast.success("상품 안내 이미지 설정을 저장했어요. 모든 관리자에게 같이 적용돼요.");
    } catch (error) {
      toast.error(errorText(error, "설정을 저장하지 못했어요."));
    } finally {
      setSaving(false);
    }
  };

  const revert = () => {
    if (saved) setDraft(normalizeCardnewsSettings(saved));
  };

  const downloadZip = async () => {
    if (!ready || !view || zipping) return;
    setZipping(true);
    try {
      const blob = await buildStoredZip(pages.map((item) => ({ name: item.page.fileName, data: item.blob })), new Date());
      saveBlob(blob, cardnewsZipName(view.day));
      toast.success(`이미지 ${pages.length}장을 ZIP으로 받았어요. 압축을 풀어 번호 순서대로 단톡방에 보내 주세요.`);
    } catch (error) {
      toast.error(errorText(error, "ZIP을 만들지 못했어요."));
    } finally {
      setZipping(false);
    }
  };

  const share = async () => {
    if (!ready || !shareable) return;
    try {
      // 글은 넣지 않음 — 카카오톡이 글을 따로 한 번 더 보내지 않게 사진만
      await navigator.share({ files: shareFiles });
    } catch (error) {
      if (isCardnewsAbort(error)) return;
      toast.error("공유 창을 열지 못했어요. 'ZIP 받기'나 한 장씩 저장을 써 주세요.");
    }
  };

  const savePage = (item: CardnewsRenderedPage) => {
    if (!view) return;
    clickDownload(item.url, cardnewsImageName(view.day, item.page));
  };

  if (!view || !draft || !saved || !content || !plan || !counts) {
    return (
      <section className="admin-card kcn-card kna-card" aria-label="③ 상품 안내 이미지">
        <CardHeading />
        {loadError ? (
          <div className="spa-empty">
            <strong>상품 안내 이미지 자료를 불러오지 못했어요</strong>
            <span>{loadError}</span>
            <button type="button" className="outline-button" onClick={() => void load()} disabled={loading}>다시 불러오기</button>
          </div>
        ) : (
          <div className="admin-loading inline"><div className="spinner" /><span>상품 안내 이미지 자료를 불러오는 중…</span></div>
        )}
      </section>
    );
  }

  const excludedNames = new Map<string, string>([...view.excludedProducts.map((item) => [item.id, item.name] as const), ...choices.map((item) => [item.id, item.name] as const)]);
  const categoryNames = new Map(view.categories.map((item) => [item.id, item.name] as const));
  const viewingPage = viewing !== null ? shown[viewing] ?? null : null;
  const empty = counts.changes === 0 && counts.picks === 0;
  const placeholders = pages.length === 0 && rendering ? Math.max(0, total - pending.length) : 0;

  return (
    <section className={`admin-card kcn-card kna-card${loading ? " is-loading" : ""}`} aria-label="③ 상품 안내 이미지" aria-busy={loading || rendering}>
      <CardHeading />

      <div className="kcn-top">
        <div className="mpa-share-target">
          <div className="spa-chips kcn-counts">
            <span className={`spa-status ${empty ? "is-off" : "is-live"}`}>{empty ? "바뀐 상품 없음" : `이미지 ${total}장`}</span>
            <span className="spa-chip">품절 {counts.soldOut}</span>
            <span className="spa-chip">재입고 {counts.restocked}</span>
            {draft.includeNew && <span className="spa-chip">신규 {counts.newProducts}</span>}
            <span className="spa-chip kna-chip-up">인상 {counts.up}</span>
            <span className="spa-chip kna-chip-down">인하 {counts.down}</span>
            {content.picks && <span className="spa-chip kcn-chip-picks">TOP 10 {counts.picks}</span>}
            {dirty && <span className="spa-status is-scheduled">저장 안 한 설정으로 보는 중</span>}
          </div>
          <strong>{cardnewsDayText(view.day)} 상품 안내 이미지</strong>
          <span>표지 1장 + 목록 이미지예요. 파일 이름이 번호로 시작해 압축을 풀면 보내는 순서대로 놓여요.</span>
        </div>

        <div className="kcn-picks">
          <label className={`spa-switch${includePicks ? " is-on" : ""}`}>
            <input
              type="checkbox"
              role="switch"
              checked={includePicks}
              disabled={!picksReady}
              onChange={(event) => setPicksChoice({ key: choiceKey, on: event.target.checked })}
              aria-label="이번 이미지에 주간 인기 TOP 10 넣기"
            />
            <span aria-hidden="true" />
            주간 인기 TOP 10 넣기
          </label>
          <small>{picksHint(view, draft.picksMode, picksDefault)}</small>
        </div>
      </div>

      {view.membersOnly && (
        <p className="mpa-share-when kcn-note">공개 화면 가격은 지금 회원에게만 보여요. 이미지에는 가격이 그대로 들어가니 회원 단톡방에만 보내 주세요.</p>
      )}
      {empty && (
        <p className="mpa-share-warn kcn-note" role="note">이 날 바뀐 상품이 없어 표지 한 장만 만들어져요. 방금 품절·가격을 바꿨다면 위 '새로 고침'을 눌러 주세요.</p>
      )}

      <div className="mpa-share-actions kcn-actions">
        <button type="button" className="primary-action" onClick={() => void downloadZip()} disabled={!ready || zipping}>
          <FileArchive size={16} aria-hidden="true" /> {zipping ? "ZIP 만드는 중…" : `이미지 모두 받기 (ZIP · ${total}장)`}
        </button>
        {shareable && (
          <button type="button" className="outline-button" onClick={() => void share()} disabled={!ready}>
            <Share2 size={15} aria-hidden="true" /> 카톡으로 공유(휴대폰)
          </button>
        )}
      </div>
      <p className="kcn-howto">
        {shareable
          ? "'카톡으로 공유'를 누르고 카카오톡 → 단톡방을 고르면 사진이 번호 순서대로 한 번에 가요. ZIP으로 받아도 돼요."
          : "ZIP을 받아 압축을 풀고, 사진을 번호 순서대로 단톡방에 올려 주세요(PC 카카오톡은 사진을 한꺼번에 끌어다 놓으면 돼요)."}
      </p>
      {loadError && (
        <p className="mpa-share-warn kcn-note" role="alert">
          <span>{loadError} 화면에는 앞서 불러온 자료가 보여요.</span>
          <button type="button" className="outline-button" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={14} aria-hidden="true" /> 다시 불러오기
          </button>
        </p>
      )}

      {(rendering || loading) && (
        <div className="kcn-progress" role="status">
          <span>{loading ? "자료를 불러오는 중…" : render.status === "rendering" && render.done > 0 ? `이미지 만드는 중 ${render.done} / ${render.total}` : "이미지 만드는 중…"}</span>
          {render.status === "rendering" && render.total > 0 && (
            <div className="kcn-progress-bar" aria-hidden="true"><i style={{ width: `${Math.round((render.done / render.total) * 100)}%` }} /></div>
          )}
        </div>
      )}
      {render.status === "error" && (
        <p className="mpa-share-warn kcn-note" role="alert">
          <span>{render.message}</span>
          <button type="button" className="outline-button" onClick={() => setRenderNonce((value) => value + 1)}>
            <RefreshCw size={14} aria-hidden="true" /> 다시 그리기
          </button>
        </p>
      )}

      <ol className={`kcn-grid${ready ? "" : " is-stale"}`} aria-label="이미지 미리보기">
        {shown.map((item, index) => (
          <li key={`${item.page.fileName}-${item.url}`} className="kcn-tile">
            <button type="button" className="kcn-thumb" onClick={() => setViewing(index)} aria-label={`${item.page.number}번 이미지 크게 보기 · ${cardnewsPageLabel(item.page, content.picks)}`}>
              <img src={item.url} alt="" loading="lazy" decoding="async" />
            </button>
            <div className="kcn-tile-foot">
              <span className="kcn-tile-label">
                <b>{item.page.number} / {shown === pages ? pages.length : total}</b>
                <span>{cardnewsPageLabel(item.page, content.picks)}</span>
              </span>
              <button type="button" className="spa-icon-button kcn-save" onClick={() => savePage(item)} disabled={!ready} aria-label={`${item.page.number}번 이미지 저장`} title="이 이미지 저장">
                <Download size={15} aria-hidden="true" />
              </button>
            </div>
          </li>
        ))}
        {Array.from({ length: placeholders }, (_, index) => (
          <li key={`wait-${index}`} className="kcn-tile is-waiting" aria-hidden="true">
            <div className="kcn-thumb"><span>그리는 중</span></div>
            <div className="kcn-tile-foot"><span className="kcn-tile-label"><b>{pending.length + index + 1} / {total}</b></span></div>
          </li>
        ))}
      </ol>

      <div className={`kcn-settings${settingsOpen ? " is-open" : ""}`}>
        <button type="button" className="kcn-settings-toggle" onClick={() => setSettingsOpen((open) => !open)} aria-expanded={settingsOpen} aria-controls="kcn-settings-panel">
          <span className="kcn-settings-title">
            <strong>이미지 설정</strong>
            <small>{settingsSummary(draft)}</small>
          </span>
          {dirty && <span className="spa-status is-scheduled">저장 안 함</span>}
          <ChevronDown size={18} aria-hidden="true" className="kcn-settings-chevron" />
        </button>
        {settingsOpen && (
          <div id="kcn-settings-panel" className="kcn-settings-panel">
            <p className="kcn-settings-lead">모든 관리자가 같이 쓰는 설정이에요. 고치면 위 미리보기에 바로 보이고, 저장하지 않으면 이번 이미지에만 적용돼요.</p>
            <div className="spa-two">
              <label className="spa-field kcn-field">
                <span>주간 인기 TOP 10</span>
                <select value={draft.picksMode} onChange={(event) => patchDraft({ picksMode: event.target.value as CardnewsPicksMode })}>
                  {CARDNEWS_PICKS_MODES.map((mode) => <option key={mode} value={mode}>{CARDNEWS_PICKS_MODE_LABELS[mode]}</option>)}
                </select>
                <small>매주 월요일은 '추천 상품' 회차가 시작하는 날이에요(공개 /pick과 같은 TOP 10).</small>
              </label>
              <div className="spa-field kcn-field">
                <span>신규 상품 칸</span>
                <label className={`spa-switch kcn-switch${draft.includeNew ? " is-on" : ""}`}>
                  <input type="checkbox" role="switch" checked={draft.includeNew} onChange={(event) => patchDraft({ includeNew: event.target.checked })} aria-label="그날 새로 등록한 상품 칸 넣기" />
                  <span aria-hidden="true" />
                  {draft.includeNew ? "그날 새로 등록한 상품도 넣어요" : "넣지 않아요"}
                </label>
              </div>
            </div>

            <fieldset className="spa-field kcn-field">
              <legend>뺄 카테고리 {draft.excludeCategoryIds.length > 0 && <em className="kcn-field-count">{draft.excludeCategoryIds.length}개</em>}</legend>
              <div className="spa-options kcn-options">
                {view.categories.map((category) => {
                  const on = draft.excludeCategoryIds.includes(category.id);
                  return (
                    <label key={category.id} className={`spa-option${on ? " is-on" : ""}`}>
                      <input type="checkbox" checked={on} onChange={() => toggleCategory(category.id)} />
                      {category.name}
                    </label>
                  );
                })}
                {draft.excludeCategoryIds.filter((id) => !categoryNames.has(id)).map((id) => (
                  <label key={id} className="spa-option is-on">
                    <input type="checkbox" checked onChange={() => toggleCategory(id)} />
                    지금 없는 카테고리
                  </label>
                ))}
              </div>
              <small>고른 카테고리 상품은 모든 이미지와 TOP 10에서 빠져요.</small>
            </fieldset>

            <div className="spa-field kcn-field">
              <span>뺄 상품 {draft.excludeProductIds.length > 0 && <em className="kcn-field-count">{draft.excludeProductIds.length}개</em>}</span>
              <select value="" onChange={(event) => addProduct(event.target.value)} aria-label="뺄 상품 고르기">
                <option value="">이날 목록·TOP 10에서 고르기 ({choices.filter((item) => !draft.excludeProductIds.includes(item.id)).length}개)</option>
                {choices.filter((item) => !draft.excludeProductIds.includes(item.id)).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
              {draft.excludeProductIds.length > 0 && (
                <ul className="kcn-excluded" aria-label="뺀 상품">
                  {draft.excludeProductIds.map((id) => (
                    <li key={id}>
                      <span>{excludedNames.get(id) ?? "지운 상품"}</span>
                      <button type="button" onClick={() => removeProduct(id)} aria-label={`'${excludedNames.get(id) ?? "지운 상품"}' 다시 넣기`}><X size={13} aria-hidden="true" /></button>
                    </li>
                  ))}
                </ul>
              )}
              <small>뺀 상품은 다른 날 이미지에서도 계속 빠져요. 다시 넣으려면 ×를 눌러요.</small>
            </div>

            <label className="spa-field kcn-field">
              <span>맨 아래 안내 글 <em className="kcn-field-count">{[...draft.footerNote].length} / {CARDNEWS_FOOTER_MAX}</em></span>
              <input
                type="text"
                value={draft.footerNote}
                maxLength={CARDNEWS_FOOTER_MAX}
                placeholder="예) ※ 리뷰 택배 서비스 제외"
                onChange={(event) => patchDraft({ footerNote: event.target.value })}
              />
              <small>모든 이미지 맨 아래에 한 줄로 들어가요(비우면 넣지 않음).</small>
            </label>

            <div className="kcn-settings-foot">
              <span className="kcn-saved-at">{saved.updatedAt ? `마지막 저장 ${savedAtText(saved.updatedAt)}${saved.updatedBy ? ` · ${saved.updatedBy}` : ""}` : "아직 저장한 적 없어요(기본 설정)"}</span>
              <div className="kcn-settings-buttons">
                <button type="button" className="outline-button" onClick={revert} disabled={!dirty || saving}>
                  <RotateCcw size={15} aria-hidden="true" /> 되돌리기
                </button>
                <button type="button" className="primary-action" onClick={() => void save()} disabled={!dirty || saving}>
                  <Save size={15} aria-hidden="true" /> {saving ? "저장하는 중…" : "설정 저장"}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {viewingPage && viewing !== null && (
        <AdminSheetModal
          kicker={`${cardnewsDayText(view.day)} 상품 안내`}
          title={`${viewingPage.page.number} / ${shown.length} · ${cardnewsPageLabel(viewingPage.page, content.picks)}`}
          onClose={() => setViewing(null)}
          wide
          className="kcn-viewer"
          footer={(
            <>
              <button type="button" className="outline-button" onClick={() => setViewing(Math.max(0, viewing - 1))} disabled={viewing === 0}>
                <ChevronLeft size={16} aria-hidden="true" /> 앞 장
              </button>
              <button type="button" className="outline-button" onClick={() => setViewing(Math.min(shown.length - 1, viewing + 1))} disabled={viewing >= shown.length - 1}>
                다음 장 <ChevronRight size={16} aria-hidden="true" />
              </button>
              <button type="button" className="primary-action" onClick={() => savePage(viewingPage)} disabled={!ready}>
                <Download size={15} aria-hidden="true" /> 이 이미지 저장
              </button>
            </>
          )}
        >
          <img className="kcn-viewer-image" src={viewingPage.url} alt={`${viewingPage.page.number}번 이미지 · ${cardnewsPageLabel(viewingPage.page, content.picks)}`} />
        </AdminSheetModal>
      )}
    </section>
  );
}

function CardHeading() {
  return (
    <div className="card-heading">
      <Icon3D name="clapper-board" tone="page" size="sm" className="card-heading-3d" />
      <div>
        <h2><span className="kna-step-no" aria-hidden="true">3</span> 상품 안내 이미지</h2>
        <p>품절·재입고·신규·가격 인상·인하를 두고푸드 이미지로 만들어요. ZIP으로 받아 압축을 풀고 단톡방에 사진으로 보내요. 매주 월요일에는 인기 TOP 10도 함께 들어가요.</p>
      </div>
    </div>
  );
}
