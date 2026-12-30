// 관리자 > 공지·팝업 > 추천 상품(2026-12-25 관리자 요청 "두고푸드 DB센터에 추천 상품 서브메뉴 + 관리자 페이지에서 수정 —
// 오픈채팅 단톡방에 카톡으로 보냄. 농·축·수산물 3개, 가공식품 또는 건강식품 3개", 같은 날 "격주 단위로 — 2주마다 월요일에 보내기",
// 2026-12-26 "TOP 10으로 — 카테고리는 똑같이 두 묶음" → 묶음마다 10칸, 2026-12-30 "매주 월요일 오전(점심 전)에 보내는 주 단위로" → 주간 회차).
// - 회차 = 월요일부터 그 주 일요일까지 일주일(번호 = 시작 월요일 YYYYMMDD, 링크 /pick?set=YYYYMMDD)
// - 주간 일정: 지금 추천 메뉴(오늘이 든 게시 회차, 없으면 자동 추천) · 다음 보내는 월요일 오전(D-day · 그 회차가 있는지)
//   — 카톡 오픈채팅은 보내는 API가 없어 관리자가 월요일 오전(점심 전)에 카톡 글을 복사해 보냅니다.
// - 카톡 단톡방에 보내기: 고른 회차(처음에는 오늘 시작한 회차 → 다음 보내는 회차 → 지금 회차 → 가장 최근 회차, 없으면 자동 추천)의
//   카톡 글·링크 복사 · 페이지 열기 · 게시 전이면 게시하기. 카톡 글에는 묶음마다 3개만 넣고 그 밑 줄 '… 4~10위는 아래 링크에서
//   더보기'(2026-12-28 관리자 요청 — 공용 규칙 pickShareText · PICK_SHARE_SHOW), 넘치는 묶음이 있으면 칩으로 알림.
// - 회차 목록: 기간 · 제목 · 묶음마다 고른 수 · 사진 · 예정·기간 끝남 · 품절·숨김 경고 · 카톡 보내기 · 고치기 · 게시 켜기/끄기 · 지우기
// - 만들기·고치기 창: 회차(월요일 고르기) · 제목 · 소개 글 · 묶음마다 10칸(순서 ▲▼ · 빼기 · 한 줄 메모 · 빈 칸은 한 줄로 모음) ·
//   자동 후보(판매 순위·가격 인하·제철) · 상품 찾기 · 자동 추천으로 채우기 · 게시하기. 새 회차는 다음 보내는 월요일 + 자동 추천
//   (묶음마다 TOP 10)으로 채워서 엽니다. 회차 목록 사진은 묶음마다 4장까지 + 남은 수.
// 입력 검사는 서버와 같은 규칙(packages/shared/src/monthly-picks.ts normalizePickIssueInput). API: /api/catalog/admin/picks…(관리자만).
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ArrowDown, ArrowUp, ExternalLink, Link2, MessageCircle, Pencil, Plus, Search, Sparkles, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { apiFetch } from "@/lib/api";
import { Icon3D } from "@/components/icon3d/Icon3D";
import { SUPPLY_STATUS_LABELS } from "@/lib/supply-status";
import {
  PICK_DEFAULT_SUBTITLE,
  PICK_DEFAULT_TITLE,
  PICK_GROUPS,
  PICK_GROUP_KEYS,
  PICK_NOTE_MAX,
  PICK_PER_GROUP,
  PICK_SHARE_SHOW,
  PICK_SUBTITLE_MAX,
  PICK_TITLE_MAX,
  activePickRound,
  isPickMonday,
  newPickRoundId,
  nextPickRoundStart,
  normalizePickIssueInput,
  pickDayText,
  pickDaysBetween,
  pickIdAddDays,
  pickMondayOf,
  pickPagePath,
  pickRoundEnd,
  pickRoundPeriodText,
  pickRoundsOverlap,
  pickShareText,
  pickShareUrl,
  type PickAdminView,
  type PickCandidate,
  type PickGroupKey,
  type PickIssue,
  type PickProductBrief,
  type PickReason
} from "@repo/shared/monthly-picks";
import { AdminSheetModal } from "./admin-sheet-modal";
import { jsonInit, readData, won } from "./sales-admin-shared";
import "./sales-admin.css";
import "./site-popups-admin.css";
import "./monthly-picks-admin.css";

// 화면에서 쓰는 상품 정보(후보·회차 상품·찾은 상품을 한 모양으로)
type ProductInfo = {
  productId: string;
  cardKey: string | null;
  name: string;
  imageUrl: string | null;
  categoryName: string;
  group: PickGroupKey | null;
  status: PickProductBrief["status"];
  generalPrice: number;
  optionCount: number;
  previousPrice: number | null;
  // 최근 7일 주문 수(후보 줄 '최근 7일 N건' — 주간 회차부터 판매 순위 기준)
  weekOrders: number;
  reasons: PickReason[];
};

type DraftItem = { productId: string; note: string };
type Draft = {
  originalId: string | null;
  roundId: string;
  title: string;
  subtitle: string;
  published: boolean;
  items: Record<PickGroupKey, DraftItem[]>;
};

const ISSUES_SHOWN = 8;
// 자동 후보는 묶음 칸 수 + 2개씩(TOP 10이면 12개 — 자동 추천으로 채운 10개 뒤 다른 후보도 바로 보이게)
const CANDIDATES_STEP = PICK_PER_GROUP + 2;
// 회차 목록 줄 사진: 묶음마다 4장까지(TOP 10이면 20장이라 + 남은 수로)
const ROW_THUMBS_PER_GROUP = 4;
// 회차 고르기 칸: 이번 주 월요일 2주 전부터 12주 뒤까지 월요일마다
const ROUND_WEEKS_BEFORE = 2;
const ROUND_WEEKS_AFTER = 12;

function infoOfCandidate(item: PickCandidate): ProductInfo {
  return {
    productId: item.productId,
    cardKey: item.cardKey,
    name: item.name,
    imageUrl: item.imageUrl,
    categoryName: item.categoryName,
    group: item.group,
    status: item.status,
    generalPrice: item.generalPrice,
    optionCount: item.optionCount,
    previousPrice: item.previousPrice,
    weekOrders: item.weekOrders,
    reasons: item.reasons
  };
}

function infoOfBrief(item: PickProductBrief): ProductInfo {
  return {
    productId: item.productId,
    cardKey: null,
    name: item.name,
    imageUrl: item.imageUrl,
    categoryName: item.categoryName,
    group: item.group,
    status: item.status,
    generalPrice: item.generalPrice,
    optionCount: item.optionCount,
    previousPrice: null,
    weekOrders: 0,
    reasons: []
  };
}

/** 회차 상품(지금 상태)이 먼저, 후보에만 있는 상품은 후보 값으로 */
function knownOf(view: PickAdminView) {
  const known = new Map<string, ProductInfo>();
  for (const key of PICK_GROUP_KEYS) for (const item of view.candidates[key]) known.set(item.productId, infoOfCandidate(item));
  for (const brief of Object.values(view.products)) {
    const candidate = known.get(brief.productId);
    known.set(brief.productId, candidate ? { ...candidate, status: brief.status } : infoOfBrief(brief));
  }
  return known;
}

/** 20270110 → "1.10" */
function monthDayText(id: string) {
  return `${Number(id.slice(4, 6))}.${Number(id.slice(6, 8))}`;
}

function ddayText(days: number) {
  return days <= 0 ? "오늘" : `D-${days}`;
}

/** 카톡 보내기 칸이 처음 고르는 회차: 오늘 시작한 회차 → 다음 보내는 회차 → 지금 회차 → 가장 최근 회차 */
function defaultShareTarget(issues: PickIssue[], today: string) {
  const startsToday = issues.find((issue) => issue.id === today);
  if (startsToday) return startsToday;
  const next = nextPickRoundStart(issues, today);
  return issues.find((issue) => issue.id === next) ?? activePickRound(issues, today) ?? issues[0] ?? null;
}

/** 회차 고르기 칸 선택지(월요일마다 · 지금 값·원래 날짜가 목록에 없으면(예전 날짜) 함께 — 다른 월요일을 골랐다가 되돌릴 수 있게) */
function roundOptions(today: string, current: string, issues: PickIssue[], originalId: string | null) {
  const base = pickMondayOf(today);
  const ids: string[] = [];
  for (let week = -ROUND_WEEKS_BEFORE; week <= ROUND_WEEKS_AFTER; week += 1) ids.push(pickIdAddDays(base, week * 7));
  for (const extra of [current, originalId]) if (extra && !ids.includes(extra)) ids.push(extra);
  ids.sort();
  const others = issues.filter((issue) => issue.id !== originalId);
  const next = nextPickRoundStart(others, today);
  return ids.map((id) => {
    const tags: string[] = [];
    if (id === next) tags.push("다음 보내는 날");
    if (others.some((issue) => issue.id === id)) tags.push("이미 있음");
    else if (pickRoundEnd(id) < today) tags.push("끝난 기간");
    if (!isPickMonday(id)) tags.push("예전 날짜");
    return { id, label: [pickRoundPeriodText(id), ...tags].join(" · ") };
  });
}

function shortDay(value: string) {
  const [, month, day] = value.split("-");
  return month && day ? `${Number(month)}월 ${Number(day)}일` : value;
}

function priceText(info: ProductInfo) {
  return `${won(info.generalPrice)}${info.optionCount > 1 ? "~" : ""}`;
}

function statusLabel(status: ProductInfo["status"]) {
  return status === "hidden" ? "공개 안 됨" : SUPPLY_STATUS_LABELS[status];
}

function issueProblems(issue: PickIssue, products: Record<string, PickProductBrief>) {
  let soldOut = 0;
  let hidden = 0;
  for (const item of issue.items) {
    const status = products[item.productId]?.status ?? "hidden";
    if (status === "hidden") hidden += 1;
    else if (status !== "on_sale") soldOut += 1;
  }
  return { soldOut, hidden };
}

function shareNamesOf(issue: PickIssue | null, view: PickAdminView, known: Map<string, ProductInfo>) {
  const names: Record<PickGroupKey, string[]> = { fresh: [], processed: [], health: [] };
  if (!issue) {
    for (const key of PICK_GROUP_KEYS) {
      for (const productId of view.auto[key]) {
        const info = known.get(productId);
        if (info) names[key].push(info.name);
      }
    }
    return names;
  }
  for (const item of issue.items) {
    const info = known.get(item.productId);
    // 공개 단가표에 없는 상품은 추천 페이지에서 빠지므로 카톡 글에도 넣지 않음
    if (!info || info.status === "hidden") continue;
    names[item.group].push(info.name);
  }
  return names;
}

function openHrefOf(issue: PickIssue | null) {
  if (!issue) return pickPagePath(null);
  return `${pickPagePath(issue.id)}${issue.published ? "" : "&preview=1"}`;
}

function legacyCopy(text: string) {
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  document.body.removeChild(area);
  return copied;
}

async function copyText(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(done);
    return;
  } catch {
    if (legacyCopy(text)) {
      toast.success(done);
      return;
    }
  }
  toast.error("복사하지 못했어요. 글을 길게 눌러 직접 복사해 주세요.");
}

function emptyItems(): Record<PickGroupKey, DraftItem[]> {
  return { fresh: [], processed: [], health: [] };
}

function newDraft(view: PickAdminView): Draft {
  const items = emptyItems();
  for (const key of PICK_GROUP_KEYS) items[key] = view.auto[key].slice(0, PICK_PER_GROUP).map((productId) => ({ productId, note: "" }));
  return { originalId: null, roundId: newPickRoundId(view.issues, view.today), title: "", subtitle: "", published: true, items };
}

function draftOf(issue: PickIssue): Draft {
  const items = emptyItems();
  for (const item of issue.items) items[item.group].push({ productId: item.productId, note: item.note });
  return { originalId: issue.id, roundId: issue.id, title: issue.title, subtitle: issue.subtitle, published: issue.published, items };
}

function bodyOf(draft: Draft, today: string) {
  return {
    id: draft.roundId || pickMondayOf(today),
    title: draft.title,
    subtitle: draft.subtitle,
    published: draft.published,
    items: PICK_GROUP_KEYS.flatMap((group) => draft.items[group].map((item) => ({ productId: item.productId, group, note: item.note })))
  };
}

export function MonthlyPicksAdmin() {
  const [view, setView] = useState<PickAdminView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Draft | null>(null);
  const [shareId, setShareId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const shareRef = useRef<HTMLElement>(null);

  const load = useCallback(async () => {
    try {
      const data = await readData<PickAdminView>(await apiFetch("/catalog/admin/picks", { silent: true }));
      setView(data);
      setLoadError(null);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "추천 상품을 불러오지 못했어요.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const known = useMemo(() => (view ? knownOf(view) : new Map<string, ProductInfo>()), [view]);
  const issues = useMemo(() => [...(view?.issues ?? [])].sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)), [view]);
  const liveId = view ? activePickRound(issues, view.today)?.id ?? null : null;
  const target = issues.find((issue) => issue.id === shareId) ?? (view ? defaultShareTarget(issues, view.today) : null);

  const togglePublished = async (issue: PickIssue) => {
    setBusy(true);
    try {
      const updated = (await readData<{ issue: PickIssue }>(await apiFetch(`/catalog/admin/picks/${issue.id}/published`, { ...jsonInit("PUT", { published: !issue.published }), silent: true }))).issue;
      setView((current) => current && { ...current, issues: current.issues.map((item) => (item.id === updated.id ? updated : item)) });
      toast.success(updated.published
        ? `${pickRoundPeriodText(updated.id)} 회차를 게시했어요. ${view?.membersOnly ? "이제 링크로 회원이 로그인하면 볼 수 있어요." : "이제 링크로 누구나 볼 수 있어요."}`
        : `${pickRoundPeriodText(updated.id)} 회차 게시를 껐어요. 관리자 미리보기에서만 보여요.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "게시를 바꾸지 못했어요.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (issue: PickIssue) => {
    if (!window.confirm(`${pickRoundPeriodText(issue.id)} 회차를 지울까요? 이미 보낸 링크는 다른 회차(또는 자동 추천)를 보여 줘요. 되돌릴 수 없어요.`)) return;
    setBusy(true);
    try {
      await readData(await apiFetch(`/catalog/admin/picks/${issue.id}`, { method: "DELETE", silent: true }));
      setView((current) => current && { ...current, issues: current.issues.filter((item) => item.id !== issue.id) });
      if (shareId === issue.id) setShareId(null);
      toast.success("회차를 지웠어요.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "회차를 지우지 못했어요.");
    } finally {
      setBusy(false);
    }
  };

  const shareIssue = (issue: PickIssue) => {
    setShareId(issue.id);
    shareRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  };

  const openNew = () => {
    if (view) setEditing(newDraft(view));
  };

  if (!view) {
    return (
      <div className="sa-page spa-page mpa-page">
        <PageHeading onNew={openNew} disabled />
        {loadError ? (
          <div className="spa-empty">
            <strong>추천 상품을 불러오지 못했어요</strong>
            <span>{loadError}</span>
            <button type="button" className="outline-button" onClick={() => void load()}>다시 불러오기</button>
          </div>
        ) : <div className="admin-loading inline"><div className="spinner" /><span>추천 상품을 불러오는 중…</span></div>}
      </div>
    );
  }

  const shown = showAll ? issues : issues.slice(0, ISSUES_SHOWN);
  return (
    <div className="sa-page spa-page mpa-page">
      <PageHeading onNew={openNew} />

      <ShareCard
        refObject={shareRef}
        view={view}
        known={known}
        target={target}
        liveId={liveId}
        busy={busy}
        onPublish={(issue) => void togglePublished(issue)}
      />

      <section className="admin-card">
        <div className="card-heading">
          <Icon3D name="trophy" tone="page" size="sm" className="card-heading-3d" />
          <div>
            <h2>추천 회차</h2>
            <p>회차는 월요일에 시작해 그 주 일요일까지 일주일이에요. 공개 메뉴 '주간 추천 상품'에는 오늘이 든 게시 회차가 보이고, 없으면 자동 추천이 보여요. 카톡으로 보낸 링크(/pick?set=날짜)는 늘 그 회차를 보여 줘요.</p>
          </div>
        </div>
        <RoundSchedule
          issues={issues}
          today={view.today}
          liveId={liveId}
          onNew={openNew}
          onShare={shareIssue}
        />
        {issues.length === 0 ? (
          <div className="spa-empty">
            <strong>아직 만든 회차가 없어요</strong>
            <span>'새 회차'를 누르면 다음 보내는 월요일과 자동 추천(묶음마다 TOP {PICK_PER_GROUP})이 채워진 창이 열려요. 바꿀 상품만 바꾸고 저장하면 돼요.</span>
            <button type="button" className="outline-button" onClick={openNew}><Plus size={15} aria-hidden="true" /> 새 회차 만들기</button>
          </div>
        ) : (
          <ul className="spa-list">
            {shown.map((issue) => (
              <IssueRow
                key={issue.id}
                issue={issue}
                products={view.products}
                today={view.today}
                isLive={issue.id === liveId}
                isTarget={issue.id === target?.id}
                busy={busy}
                onShare={() => shareIssue(issue)}
                onEdit={() => setEditing(draftOf(issue))}
                onToggle={() => void togglePublished(issue)}
                onRemove={() => void remove(issue)}
              />
            ))}
          </ul>
        )}
        {issues.length > ISSUES_SHOWN && (
          <button type="button" className="outline-button mpa-more" onClick={() => setShowAll((value) => !value)}>
            {showAll ? "최근 회차만 보기" : `지난 회차 ${issues.length - ISSUES_SHOWN}개 더 보기`}
          </button>
        )}
      </section>

      {editing && (
        <PickEditor
          initial={editing}
          view={view}
          issues={issues}
          onClose={() => setEditing(null)}
          onSaved={(issue) => {
            setEditing(null);
            setShareId(issue.id);
            void load();
          }}
        />
      )}
    </div>
  );
}

/** 주간 일정: 지금 추천 메뉴에 보이는 것 · 다음에 카톡을 보낼 월요일 오전(점심 전 · D-day · 그 회차가 있는지) */
function RoundSchedule({ issues, today, liveId, onNew, onShare }: {
  issues: PickIssue[];
  today: string;
  liveId: string | null;
  onNew: () => void;
  onShare: (issue: PickIssue) => void;
}) {
  const next = nextPickRoundStart(issues, today);
  const nextIssue = issues.find((issue) => issue.id === next) ?? null;
  const days = pickDaysBetween(today, next);
  return (
    <div className="mpa-schedule" role="group" aria-label="주간 일정">
      <div className="mpa-schedule-cell">
        <span className="mpa-schedule-label">지금 추천 메뉴</span>
        <strong>{liveId ? `${pickRoundPeriodText(liveId)} 회차` : "자동 추천"}</strong>
        <small>
          {liveId
            ? liveId === today
              ? "오늘 시작했어요 · 오늘 점심 전에 카톡으로 보내 주세요"
              : `${pickDayText(pickRoundEnd(liveId), "long")}까지 보여요`
            : `최근 7일 판매 순위로 고른 묶음마다 TOP ${PICK_PER_GROUP} · 게시한 회차가 시작하면 그 회차로 바뀌어요`}
        </small>
      </div>
      <div className="mpa-schedule-cell is-next">
        <span className="mpa-schedule-label">다음 보내는 날 <b className={`mpa-dday${days <= 0 ? " is-today" : ""}`}>{ddayText(days)}</b></span>
        <strong>{pickDayText(next, "long")} 오전 <em className="mpa-schedule-time">점심 전</em></strong>
        <small>
          {nextIssue
            ? nextIssue.published
              ? `회차 준비 완료 · ${pickRoundPeriodText(next)} 게시 중`
              : `회차를 만들어 뒀어요 · 아직 게시 전`
            : "아직 이 회차가 없어요"}
        </small>
        <div className="mpa-schedule-actions">
          {nextIssue
            ? <button type="button" className="outline-button" onClick={() => onShare(nextIssue)}><MessageCircle size={15} aria-hidden="true" /> 카톡 보내기</button>
            : <button type="button" className="outline-button" onClick={onNew}><Plus size={15} aria-hidden="true" /> {pickDayText(next)} 회차 만들기</button>}
        </div>
      </div>
    </div>
  );
}

function PageHeading({ onNew, disabled = false }: { onNew: () => void; disabled?: boolean }) {
  return (
    <div className="admin-page-heading spa-heading">
      <div>
        <span>PICK</span>
        <h1>추천 상품</h1>
        <p>매주 월요일 오전(점심 전)에 오픈채팅 단톡방에 보낼 '주간 추천 상품'이에요. 농·축·수산물 · 가공식품 · 건강식품에서 TOP {PICK_PER_GROUP}씩 골라 회차를 만들고 카톡 글을 복사해 보내면 돼요. 회차는 월요일부터 그 주 일요일까지 추천 메뉴에 보이고, 가격은 링크를 연 때의 공급가로 보여요.</p>
      </div>
      <button type="button" className="primary-action spa-new" onClick={onNew} disabled={disabled}><Plus size={16} aria-hidden="true" /> 새 회차</button>
    </div>
  );
}

function ShareCard({ refObject, view, known, target, liveId, busy, onPublish }: {
  refObject: RefObject<HTMLElement | null>;
  view: PickAdminView;
  known: Map<string, ProductInfo>;
  target: PickIssue | null;
  liveId: string | null;
  busy: boolean;
  onPublish: (issue: PickIssue) => void;
}) {
  const url = pickShareUrl(target?.id ?? null);
  const names = shareNamesOf(target, view, known);
  const text = pickShareText({
    title: target?.title || PICK_DEFAULT_TITLE,
    period: target ? pickRoundPeriodText(target.id) : pickDayText(view.today),
    url,
    names,
    membersOnly: view.membersOnly
  });
  // 카톡 글에 다 넣지 못하는 묶음이 있는지(묶음마다 3개까지 · 나머지는 링크에서)
  const clipped = PICK_GROUP_KEYS.some((key) => names[key].length > PICK_SHARE_SHOW);
  const problems = target ? issueProblems(target, view.products) : { soldOut: 0, hidden: 0 };
  const upcoming = Boolean(target && target.id > view.today);
  const ended = Boolean(target && pickRoundEnd(target.id) < view.today);
  return (
    <section ref={refObject} className="admin-card mpa-share" aria-label="카톡 단톡방에 보내기">
      <div className="card-heading">
        <Icon3D name="sparkles" tone="page" size="sm" className="card-heading-3d" />
        <div>
          <h2>카톡 단톡방에 보내기</h2>
          <p>카톡 글을 복사해 단톡방에 붙여 넣으면 '두고푸드 PICK' 링크 미리보기가 함께 떠요. 다른 회차는 아래 목록의 '카톡 보내기'로 고를 수 있어요.</p>
        </div>
      </div>
      <div className="mpa-share-body">
        <div className="mpa-share-main">
          <div className="mpa-share-target">
            <div className="spa-chips">
              {target
                ? <span className={`spa-status ${target.published ? "is-live" : "is-off"}`}>{target.published ? "게시 중" : "게시 전"}</span>
                : <span className="spa-status is-scheduled">자동 추천</span>}
              {target && target.id === liveId && <span className="spa-chip mpa-chip-live">지금 추천 메뉴</span>}
              {upcoming && <span className="spa-chip mpa-chip-soon">예정</span>}
              {ended && <span className="spa-chip">기간 끝남</span>}
              {clipped && <span className="spa-chip">카톡 글에는 묶음마다 {PICK_SHARE_SHOW}개까지 · 나머지는 링크에서</span>}
            </div>
            <strong>{target ? `${pickRoundPeriodText(target.id)} 회차` : "자동 추천 · 최근 7일 판매 순위"}</strong>
            <span>{target ? target.title : `회차를 만들지 않아도 최근 7일 판매 순위로 고른 묶음마다 TOP ${PICK_PER_GROUP}을 보여 줘요.`}</span>
          </div>
          {upcoming && target && (
            <p className="mpa-share-when">{pickDayText(target.id, "long")}부터 추천 메뉴에 보여요. 링크로는 지금도 볼 수 있어요.</p>
          )}
          {ended && target && (
            <p className="mpa-share-when">이 회차 기간({pickRoundPeriodText(target.id)})이 끝나 추천 메뉴에는 보이지 않아요. 링크로는 계속 볼 수 있어요.</p>
          )}
          {view.membersOnly && (
            <p className="mpa-share-when">회원 전용으로 켜져 있어요. 링크를 연 사람은 로그인·회원가입을 해야 상품이 보이고, 카톡 글 끝 줄도 '회원 로그인하고 가격·옵션·배송 확인'이에요(끄기: 셀러 회원 › 공개 화면 잠금).</p>
          )}
          {target && !target.published && (
            <div className="mpa-share-warn" role="note">
              <span>아직 게시 전이에요. 게시해야 단톡방 사람들이 링크로 볼 수 있어요.</span>
              <button type="button" className="outline-button" disabled={busy} onClick={() => onPublish(target)}>지금 게시하기</button>
            </div>
          )}
          {(problems.soldOut > 0 || problems.hidden > 0) && (
            <p className="mpa-share-warn" role="note">
              {problems.hidden > 0 && `공개 단가표에 없는 상품 ${problems.hidden}개는 추천 페이지·카톡 글에서 빠져요. `}
              {problems.soldOut > 0 && `품절·시즌 종료 상품 ${problems.soldOut}개가 있어요. `}
              '고치기'에서 다른 상품으로 바꿀 수 있어요.
            </p>
          )}
          <div className="mpa-share-url">
            <code>{url}</code>
          </div>
          <div className="mpa-share-actions">
            <button type="button" className="primary-action" onClick={() => void copyText(text, "카톡 글을 복사했어요. 단톡방에 붙여 넣어 주세요.")}><MessageCircle size={16} aria-hidden="true" /> 카톡 글 복사</button>
            <button type="button" className="outline-button" onClick={() => void copyText(url, "링크를 복사했어요.")}><Link2 size={15} aria-hidden="true" /> 링크만 복사</button>
            <a className="outline-button" href={openHrefOf(target)} target="_blank" rel="noopener noreferrer"><ExternalLink size={15} aria-hidden="true" /> 페이지 열기</a>
          </div>
        </div>
        <figure className="mpa-share-preview">
          <figcaption>단톡방에 보일 모습</figcaption>
          <div className="mpa-chat">
            <pre className="mpa-bubble" aria-label="카톡에 붙여 넣을 글">{text}</pre>
            <div className="mpa-linkcard" aria-hidden="true">
              {/* 링크 미리보기 그림이 바뀔 때마다 ?v= 를 올림(브라우저가 예전 그림을 기억해 두지 않게 — scripts/pick-share-page.mjs 와 같은 번호) */}
              <img src="/og-pick.jpg?v=5" alt="" loading="lazy" decoding="async" />
              <span>doogofood.site</span>
            </div>
          </div>
        </figure>
      </div>
    </section>
  );
}

function IssueRow({ issue, products, today, isLive, isTarget, busy, onShare, onEdit, onToggle, onRemove }: {
  issue: PickIssue;
  products: Record<string, PickProductBrief>;
  today: string;
  isLive: boolean;
  isTarget: boolean;
  busy: boolean;
  onShare: () => void;
  onEdit: () => void;
  onToggle: () => void;
  onRemove: () => void;
}) {
  const dateText = pickRoundPeriodText(issue.id);
  const problems = issueProblems(issue, products);
  const upcoming = issue.id > today;
  const ended = pickRoundEnd(issue.id) < today;
  const counts = PICK_GROUP_KEYS.map((key) => ({ key, count: issue.items.filter((item) => item.group === key).length }));
  const thumbs = PICK_GROUP_KEYS.flatMap((key) => issue.items.filter((item) => item.group === key).slice(0, ROW_THUMBS_PER_GROUP));
  const moreThumbs = issue.items.length - thumbs.length;
  return (
    <li className={`spa-row mpa-row${issue.published ? "" : " is-off"}${isTarget ? " is-target" : ""}`}>
      <a className="mpa-date" href={openHrefOf(issue)} target="_blank" rel="noopener noreferrer" aria-label={`${dateText} 회차 페이지 열기`} title="페이지 열기">
        <small>{Number(issue.id.slice(4, 6))}월</small>
        <b>{Number(issue.id.slice(6, 8))}</b>
        <small>~ {monthDayText(pickRoundEnd(issue.id))}</small>
      </a>
      <div className="spa-main">
        <div className="spa-chips">
          <span className={`spa-status ${issue.published ? "is-live" : "is-off"}`}>{issue.published ? "게시 중" : "게시 전"}</span>
          {isLive && <span className="spa-chip mpa-chip-live">지금 추천 메뉴</span>}
          {upcoming && <span className="spa-chip mpa-chip-soon">예정</span>}
          {ended && <span className="spa-chip">기간 끝남</span>}
          {problems.soldOut > 0 && <span className="spa-chip mpa-chip-warn">품절 {problems.soldOut}</span>}
          {problems.hidden > 0 && <span className="spa-chip mpa-chip-warn">공개 안 됨 {problems.hidden}</span>}
        </div>
        <strong className="spa-title">{issue.title}</strong>
        <span className="spa-meta">
          <span>{dateText}</span>
          {counts.map(({ key, count }) => <span key={key}>{PICK_GROUPS[key].label} {count}/{PICK_PER_GROUP}</span>)}
          {issue.updatedBy && <span>{issue.updatedBy}</span>}
        </span>
        <span className="mpa-row-thumbs" aria-hidden="true">
          {thumbs.map((item) => {
            const brief = products[item.productId];
            return brief?.imageUrl
              ? <img key={item.productId} src={brief.imageUrl} alt="" loading="lazy" decoding="async" />
              : <i key={item.productId}>{(brief?.name ?? "?").slice(0, 1)}</i>;
          })}
          {moreThumbs > 0 && <i className="is-more">+{moreThumbs}</i>}
        </span>
      </div>
      <div className="spa-actions">
        <button type="button" className="outline-button" onClick={onShare}><MessageCircle size={15} aria-hidden="true" /> 카톡 보내기</button>
        <button type="button" className="outline-button" onClick={onEdit}><Pencil size={15} aria-hidden="true" /> 고치기</button>
        <label className={`spa-switch${issue.published ? " is-on" : ""}`}>
          <input type="checkbox" role="switch" checked={issue.published} disabled={busy} onChange={onToggle} aria-label={`${dateText} 회차 게시`} />
          <span aria-hidden="true" />
          {issue.published ? "게시" : "꺼짐"}
        </label>
        <button type="button" className="spa-icon-button is-danger" disabled={busy} onClick={onRemove} aria-label={`${dateText} 회차 지우기`} title="지우기"><Trash2 size={16} aria-hidden="true" /></button>
      </div>
    </li>
  );
}

function PickEditor({ initial, view, issues, onClose, onSaved }: {
  initial: Draft;
  view: PickAdminView;
  issues: PickIssue[];
  onClose: () => void;
  onSaved: (issue: PickIssue) => void;
}) {
  const [draft, setDraft] = useState<Draft>(initial);
  const [known, setKnown] = useState<Map<string, ProductInfo>>(() => knownOf(view));
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PickCandidate[] | null>(null);
  const [searching, setSearching] = useState(false);
  const update = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);

  const roundId = draft.roundId;
  const conflict = Boolean(roundId) && issues.some((issue) => issue.id === roundId && issue.id !== draft.originalId);
  const moved = Boolean(draft.originalId) && Boolean(roundId) && roundId !== draft.originalId;
  const overlaps = conflict ? [] : issues.filter((issue) => issue.id !== draft.originalId && issue.id !== roundId && pickRoundsOverlap(issue.id, roundId));
  const options = useMemo(() => roundOptions(view.today, roundId, issues, draft.originalId), [view.today, roundId, issues, draft.originalId]);
  const chosenIds = new Set(PICK_GROUP_KEYS.flatMap((key) => draft.items[key].map((item) => item.productId)));
  const chosenCards = new Set([...chosenIds].map((id) => known.get(id)?.cardKey).filter((key): key is string => Boolean(key)));
  const isChosen = (info: ProductInfo) => chosenIds.has(info.productId) || (info.cardKey !== null && chosenCards.has(info.cardKey));

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setResults(null);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const data = await readData<{ items: PickCandidate[] }>(await apiFetch(`/catalog/admin/picks/candidates?q=${encodeURIComponent(q)}`, { silent: true }));
        if (cancelled) return;
        setResults(data.items);
        setKnown((current) => {
          const next = new Map(current);
          for (const item of data.items) next.set(item.productId, infoOfCandidate(item));
          return next;
        });
      } catch (error) {
        if (!cancelled) {
          setResults([]);
          toast.error(error instanceof Error ? error.message : "상품을 찾지 못했어요.");
        }
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  const setGroupItems = (group: PickGroupKey, change: (items: DraftItem[]) => DraftItem[]) =>
    setDraft((current) => ({ ...current, items: { ...current.items, [group]: change(current.items[group]) } }));

  const add = (info: ProductInfo) => {
    const group = info.group;
    if (!group) return;
    if (isChosen(info)) return;
    if (draft.items[group].length >= PICK_PER_GROUP) {
      toast.error(`${PICK_GROUPS[group].label}은 ${PICK_PER_GROUP}개까지 고를 수 있어요. 한 칸을 빼고 넣어 주세요.`);
      return;
    }
    setGroupItems(group, (items) => [...items, { productId: info.productId, note: "" }]);
  };

  const fillAuto = (group: PickGroupKey) => {
    const pool = [
      ...view.auto[group],
      ...view.candidates[group].filter((item) => item.imageUrl && item.status === "on_sale").map((item) => item.productId)
    ];
    const ids = new Set(chosenIds);
    const cards = new Set(chosenCards);
    const next = [...draft.items[group]];
    for (const productId of pool) {
      if (next.length >= PICK_PER_GROUP) break;
      const info = known.get(productId);
      if (!info || ids.has(productId) || (info.cardKey && cards.has(info.cardKey))) continue;
      next.push({ productId, note: "" });
      ids.add(productId);
      if (info.cardKey) cards.add(info.cardKey);
    }
    if (next.length === draft.items[group].length) {
      toast("더 넣을 자동 추천 상품이 없어요. 후보나 상품 찾기에서 골라 주세요.");
      return;
    }
    setGroupItems(group, () => next);
  };

  const close = () => {
    if (dirty && !window.confirm("저장하지 않은 내용이 있어요. 닫을까요?")) return;
    onClose();
  };

  const save = async () => {
    const body = bodyOf(draft, view.today);
    const checked = normalizePickIssueInput(body, view.today, { keepId: draft.originalId });
    if (!checked.ok) {
      toast.error(checked.message);
      return;
    }
    if (conflict) {
      toast.error("같은 월요일에 시작하는 회차가 이미 있어요. 그 회차를 고치거나 다른 월요일을 골라 주세요.");
      return;
    }
    setSaving(true);
    try {
      const path = draft.originalId ? `/catalog/admin/picks/${draft.originalId}` : "/catalog/admin/picks";
      const saved = (await readData<{ issue: PickIssue }>(await apiFetch(path, { ...jsonInit(draft.originalId ? "PUT" : "POST", body), silent: true }))).issue;
      const dateText = pickRoundPeriodText(saved.id);
      toast.success(draft.originalId
        ? `${dateText} 회차를 고쳤어요.`
        : saved.published
          ? `${dateText} 회차를 만들었어요. 위 '카톡 단톡방에 보내기'에서 카톡 글을 복사해 보내 주세요.`
          : `${dateText} 회차를 저장했어요(게시 전). 게시하면 링크로 볼 수 있어요.`);
      onSaved(saved);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "회차를 저장하지 못했어요.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminSheetModal
      kicker="PICK"
      title={draft.originalId ? `${pickRoundPeriodText(draft.originalId)} 회차 고치기` : "새 추천 회차"}
      description={`농·축·수산물 · 가공식품 · 건강식품에서 ${PICK_PER_GROUP}가지씩(TOP ${PICK_PER_GROUP}) 골라요 — 덜 골라도 저장돼요. 회차는 고른 월요일부터 그 주 일요일까지 일주일 동안 추천 메뉴에 보이고, 가격·품절은 링크를 연 때의 공개 단가표 값으로 보여요.`}
      onClose={close}
      wide
      className="spa-editor mpa-editor"
      footer={(
        <div className="spa-editor-foot">
          <button type="button" className="outline-button" onClick={close}>취소</button>
          <button type="button" className="primary-action" disabled={saving} onClick={() => void save()}>{saving ? "저장하는 중…" : draft.originalId ? "고친 내용 저장" : "회차 만들기"}</button>
        </div>
      )}
    >
      <div className="mpa-form">
        <div className="mpa-form-top">
          <label className="spa-field mpa-round-field">
            <span>회차(월요일부터 일주일) <b>*</b></span>
            <select value={roundId} onChange={(event) => update({ roundId: event.target.value })}>
              {options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
            </select>
            {conflict
              ? <small className="mpa-warn">이 월요일에 시작하는 회차가 이미 있어요. 목록에서 그 회차를 고치거나 다른 월요일을 골라 주세요.</small>
              : moved
                ? <small className="mpa-warn">월요일을 바꾸면 링크가 /pick?set={roundId}(으)로 바뀌어요. 예전 링크는 다른 회차를 보여 줘요.</small>
                : <small>링크 /pick?set={roundId} · 추천 메뉴 {pickRoundPeriodText(roundId, "long")}</small>}
            {overlaps.length > 0 && (
              <small className="mpa-warn">{overlaps.map((issue) => pickRoundPeriodText(issue.id)).join(", ")} 회차와 기간이 겹쳐요. 겹치는 날에는 늦게 시작한 회차가 추천 메뉴에 보여요.</small>
            )}
            {!isPickMonday(roundId) && roundId === draft.originalId && (
              <small>월요일 시작 전에 만든 회차예요. 이 날짜 그대로 저장할 수 있어요.</small>
            )}
          </label>
          <label className="spa-field">
            <span>제목</span>
            <input value={draft.title} maxLength={PICK_TITLE_MAX} placeholder={PICK_DEFAULT_TITLE} onChange={(event) => update({ title: event.target.value })} />
            <small>비우면 기본 제목으로 보여요.</small>
          </label>
        </div>
        <label className="spa-field">
          <span>소개 글</span>
          <textarea rows={2} value={draft.subtitle} maxLength={PICK_SUBTITLE_MAX} placeholder={PICK_DEFAULT_SUBTITLE} onChange={(event) => update({ subtitle: event.target.value })} />
          <small>{draft.subtitle.length}/{PICK_SUBTITLE_MAX}자 · 비우면 기본 소개 글로 보여요.</small>
        </label>

        <div className="mpa-search">
          <label className="mpa-search-box">
            <Search size={16} aria-hidden="true" />
            <input type="search" value={query} placeholder="상품 이름·카테고리로 찾기" aria-label="추천할 상품 찾기" onChange={(event) => setQuery(event.target.value)} />
            {query && <button type="button" onClick={() => setQuery("")} aria-label="찾기 지우기"><X size={15} aria-hidden="true" /></button>}
          </label>
          {query.trim() && (
            <div className="mpa-search-results" aria-live="polite">
              {searching && !results ? <p className="mpa-muted">찾는 중…</p> : results && results.length === 0 ? <p className="mpa-muted">맞는 상품이 없어요.</p> : (
                <ul className="mpa-cand-list">
                  {(results ?? []).map((item) => {
                    const info = known.get(item.productId) ?? infoOfCandidate(item);
                    return <CandidateRow key={item.productId} info={info} showGroup chosen={isChosen(info)} full={draft.items[item.group].length >= PICK_PER_GROUP} onAdd={() => add(info)} />;
                  })}
                </ul>
              )}
            </div>
          )}
        </div>

        <div className="mpa-groups">
          {PICK_GROUP_KEYS.map((group) => (
            <GroupPanel
              key={group}
              group={group}
              view={view}
              known={known}
              items={draft.items[group]}
              isChosen={isChosen}
              onAdd={add}
              onFill={() => fillAuto(group)}
              onMove={(index, direction) => setGroupItems(group, (items) => {
                const next = [...items];
                const target = index + direction;
                if (target < 0 || target >= next.length) return items;
                [next[index], next[target]] = [next[target]!, next[index]!];
                return next;
              })}
              onRemove={(index) => setGroupItems(group, (items) => items.filter((_, position) => position !== index))}
              onNote={(index, note) => setGroupItems(group, (items) => items.map((item, position) => (position === index ? { ...item, note } : item)))}
            />
          ))}
        </div>

        <label className={`spa-option spa-publish${draft.published ? " is-on" : ""}`}>
          <input type="checkbox" checked={draft.published} onChange={(event) => update({ published: event.target.checked })} />
          게시하기 — 끄면 저장만 하고 링크로는 보이지 않아요(관리자 미리보기만)
        </label>
      </div>
    </AdminSheetModal>
  );
}

function GroupPanel({ group, view, known, items, isChosen, onAdd, onFill, onMove, onRemove, onNote }: {
  group: PickGroupKey;
  view: PickAdminView;
  known: Map<string, ProductInfo>;
  items: DraftItem[];
  isChosen: (info: ProductInfo) => boolean;
  onAdd: (info: ProductInfo) => void;
  onFill: () => void;
  onMove: (index: number, direction: -1 | 1) => void;
  onRemove: (index: number) => void;
  onNote: (index: number, note: string) => void;
}) {
  const [limit, setLimit] = useState(CANDIDATES_STEP);
  const candidates = view.candidates[group];
  const full = items.length >= PICK_PER_GROUP;
  return (
    <section className={`mpa-group is-${group}`} aria-label={PICK_GROUPS[group].label}>
      <div className="mpa-group-head">
        <div>
          <h3>{PICK_GROUPS[group].label} <span className={full ? "is-full" : ""}>{items.length}/{PICK_PER_GROUP}</span></h3>
          <p>{PICK_GROUPS[group].lead}</p>
        </div>
        <button type="button" className="outline-button" disabled={full} onClick={onFill}><Sparkles size={15} aria-hidden="true" /> 자동 추천으로 채우기</button>
      </div>
      <ol className="mpa-slots">
        {items.map((item, index) => {
          const number = String(index + 1).padStart(2, "0");
          const info = known.get(item.productId);
          const off = !info || info.status !== "on_sale";
          return (
            <li key={item.productId} className={`mpa-slot${off ? " is-off" : ""}`}>
              <span className="mpa-slot-no">{number}</span>
              <Thumb info={info} />
              <div className="mpa-slot-main">
                <strong>{info?.name ?? "찾지 못한 상품"}</strong>
                <span className="mpa-slot-meta">
                  {info?.categoryName && <span>{info.categoryName}</span>}
                  {info && <span>일반공급가 {priceText(info)}</span>}
                  {info && info.status !== "on_sale" && <span className="mpa-status-chip">{statusLabel(info.status)}</span>}
                </span>
                {info?.status === "hidden" && <small className="mpa-warn">공개 단가표에 없어 추천 페이지에서 빠져요. 다른 상품으로 바꿔 주세요.</small>}
              </div>
              <span className="mpa-slot-tools">
                <button type="button" className="spa-icon-button" disabled={index === 0} onClick={() => onMove(index, -1)} aria-label={`${info?.name ?? "상품"} 위로`} title="위로"><ArrowUp size={15} aria-hidden="true" /></button>
                <button type="button" className="spa-icon-button" disabled={index === items.length - 1} onClick={() => onMove(index, 1)} aria-label={`${info?.name ?? "상품"} 아래로`} title="아래로"><ArrowDown size={15} aria-hidden="true" /></button>
                <button type="button" className="spa-icon-button is-danger" onClick={() => onRemove(index)} aria-label={`${info?.name ?? "상품"} 빼기`} title="빼기"><X size={15} aria-hidden="true" /></button>
              </span>
              <input
                className="mpa-note"
                value={item.note}
                maxLength={PICK_NOTE_MAX}
                placeholder="한 줄 메모(선택) — 예: 이번 주 가장 많이 나간 상품"
                aria-label={`${info?.name ?? "상품"} 한 줄 메모`}
                onChange={(event) => onNote(index, event.target.value)}
              />
            </li>
          );
        })}
        {items.length < PICK_PER_GROUP && (
          <li className="mpa-slot is-empty">
            <span className="mpa-slot-no">{String(items.length + 1).padStart(2, "0")}</span>
            <span className="mpa-muted">{emptySlotsText(items.length)}</span>
          </li>
        )}
      </ol>
      <div className="mpa-cands">
        <div className="mpa-cands-head">
          <strong>자동 후보</strong>
          <span>점수 = 최근 7일 주문 × 3 + 그 앞 7일 주문 + 가격 인하·제철 · 판매 순위 {shortDay(view.sales.weekFrom)}~{shortDay(view.sales.to)} 기준</span>
        </div>
        {candidates.length === 0 ? <p className="mpa-muted">판매중인 상품이 없어요. 상품 찾기로 골라 주세요.</p> : (
          <ul className="mpa-cand-list">
            {candidates.slice(0, limit).map((candidate) => {
              const info = known.get(candidate.productId) ?? infoOfCandidate(candidate);
              return <CandidateRow key={candidate.productId} info={info} chosen={isChosen(info)} full={full} onAdd={() => onAdd(info)} />;
            })}
          </ul>
        )}
        {candidates.length > limit && (
          <button type="button" className="mpa-link-button" onClick={() => setLimit((value) => value + CANDIDATES_STEP)}>후보 더 보기({candidates.length - limit}개 더)</button>
        )}
      </div>
    </section>
  );
}

/** 빈 칸 한 줄(TOP 10이면 빈 칸이 많아 칸마다 줄을 두지 않고 모아서, 2026-12-26) */
function emptySlotsText(filled: number) {
  const empty = PICK_PER_GROUP - filled;
  const range = empty === 1 ? `${filled + 1}위` : `${filled + 1}~${PICK_PER_GROUP}위`;
  return `빈 칸 ${empty}개(${range}) — 아래 후보나 상품 찾기에서 넣어 주세요`;
}

function Thumb({ info }: { info: ProductInfo | undefined }) {
  return info?.imageUrl
    ? <img className="mpa-thumb" src={info.imageUrl} alt="" loading="lazy" decoding="async" />
    : <span className="mpa-thumb is-empty" aria-hidden="true">{(info?.name ?? "?").slice(0, 1)}</span>;
}

function CandidateRow({ info, chosen, full, showGroup = false, onAdd }: { info: ProductInfo; chosen: boolean; full: boolean; showGroup?: boolean; onAdd: () => void }) {
  const cannot = chosen || full || !info.group;
  return (
    <li className={`mpa-cand${chosen ? " is-chosen" : ""}`}>
      <Thumb info={info} />
      <div className="mpa-cand-main">
        <strong>{info.name}</strong>
        <span className="mpa-slot-meta">
          {showGroup && info.group && <span className="mpa-group-chip">{PICK_GROUPS[info.group].label}</span>}
          {info.categoryName && <span>{info.categoryName}</span>}
          <span>
            {info.previousPrice !== null && info.previousPrice > info.generalPrice && <s>{won(info.previousPrice)}</s>} {priceText(info)}
          </span>
          {info.weekOrders > 0 && <span>최근 7일 {info.weekOrders.toLocaleString("ko-KR")}건</span>}
          {info.status !== "on_sale" && <span className="mpa-status-chip">{statusLabel(info.status)}</span>}
        </span>
        {info.reasons.length > 0 && (
          <span className="mpa-reasons">{info.reasons.map((reason) => <span key={reason.kind} className={`mpa-reason is-${reason.kind}`}>{reason.label}</span>)}</span>
        )}
      </div>
      <button type="button" className="outline-button mpa-add" disabled={cannot} onClick={onAdd} aria-label={chosen ? `${info.name} 넣음` : `${info.name} 넣기`}>
        {chosen ? "넣음" : <><Plus size={14} aria-hidden="true" /> 넣기</>}
      </button>
    </li>
  );
}
