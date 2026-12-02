// 발주오라 동기화 화면 맨 위 '동기화' 칸(2026-12-02 관리자 요청 "동기화 메뉴가 엄청 헷갈려 — 최상단에 DB센터 > 발주오라로 세팅하고 화살표를 한 번 누르면
// DB센터 < 발주오라로 바뀌게, 밑에 품목명·상품명·매입처 같은 것을 체크(전체 선택)해서 그것만 옮기고, 그 밑에 동기화 버튼").
// - 방향: DB센터 → 발주오라(기본) ⇄ 발주오라 → DB센터. 화살표 버튼 한 번으로 바뀝니다.
// - 옮길 것: 상품 칸(상품명·가격·썸네일·카테고리·배송비 정책·품절·도매몰 노출·상품 정보) + 방향마다 목록 일(신규 상품·지운 상품·묶음상품 / 발주오라에만 있는 상품·매입처).
//   고른 칸만, 지금 다른 상품만 고른 방향 값으로 맞춥니다(예전 '발주오라 기준 / DB센터 기준으로 맞추기' 카드를 이 칸으로 바꿈).
// - 동기화를 누르면 늘 발주오라 값을 먼저 새로 읽습니다(발주오라 창에서 책갈피 한 번).
//   · DB센터 → 발주오라: 운영 홈 '상품 동기화'와 같은 흐름(읽기 → 같은 창에서 이어서 보내기, options.fields = 고른 칸) — 진행은 아래 상품 동기화 칸.
//   · 발주오라 → DB센터: 읽기 작업이 끝나면 이 화면이 저절로 DB센터에 반영합니다(고른 칸 /admin/pull 25개씩 · 카테고리는 '발주오라와 똑같이 맞추기' ·
//     발주오라에만 있는 상품은 숨김으로 등록 · 매입처는 읽을 때 공급사 관리에 등록). 반영은 이 화면에서 하므로 다 끝날 때까지 이 화면을 열어 둡니다
//     (닫았다가 30분 안에 다시 열면 이어서 반영 — sessionStorage doogo:baljuora-simple-pull).
// - 도매몰 노출 = DB센터 공개 단가표 노출이라 처음에는 고르지 않고, 고르면 다른 상품을 두 묶음으로 나눠 묶음·상품마다 맞출지 고릅니다(2026-11-27 직원 질문).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Database, Loader2, RefreshCw, Store } from "lucide-react";
import { toast } from "sonner";
import { apiFetch } from "@/lib/api";
import {
  BALJUORA_PRICE_FIELDS,
  BALJUORA_PULL_ONLY_FIELDS,
  BALJUORA_PUSH_ONLY_FIELDS,
  canPullDiff,
  canPushDiff,
  type BaljuoraFieldDiff,
  type BaljuoraSyncField
} from "@repo/shared/baljuora-sync";
import { formatSyncTime, relativeTime, type ProductOptions } from "./OpsSync";
import "./baljuora-simple-sync.css";

export type SyncDirection = "push" | "pull";
type SimpleItem = { productId: string; kind: "new" | "update"; diffs: BaljuoraFieldDiff[]; name?: string; code?: string | null; isVisible?: boolean; sameName?: unknown; newSupplier?: boolean };
type OnlyItem = { id: string; isVisible: boolean | null; isSoldOut: boolean | null; deletedMatch?: unknown; sameNameProduct?: unknown };
type PullSkip = { id: string; name: string; field: BaljuoraSyncField; reason: string };
type PullResult = { updated: number; created: number; unchanged?: number; restored?: number; failed: Array<{ id: string; name: string; error: string }>; skipped?: PullSkip[] };
type PullSummary = { updated: number; created: number; restored: number; unchanged: number; categories: string | null; suppliers: string | null; failed: PullResult["failed"]; skipped: PullSkip[] };
export type FinishedCompare = { id: string; status: string; summary: Record<string, unknown> | null } | null;
// '동기화' 칸 머리의 마지막 동기화(2026-12-02): 방향마다 서버가 고른 가장 늦은 시각(services/baljuora-sync-times.ts)
export type SyncTimes = { push: string | null; pull: string | null };

// 옮길 것(상품 칸): 칸 묶음 하나 = 체크 하나
type FieldOption = { key: string; label: string; hint: string; fields: BaljuoraSyncField[] };
const INFO_FIELDS: BaljuoraSyncField[] = ["taxable", "origin", "managementCode", "barcode", "content", "purchaseName", "purchaseQuantity", "shippingUnit", "purchaseDeadline", "summary", "shippingLocation", "manufacturingDate", "expirationDate", "courier", "certification", "tradeType"];
export const SIMPLE_FIELD_OPTIONS: FieldOption[] = [
  { key: "name", label: "상품명", hint: "상품 이름", fields: ["name"] },
  { key: "price", label: "가격", hint: "공급가·수강생 단가·소비자가·매입원가", fields: BALJUORA_PRICE_FIELDS },
  { key: "image", label: "썸네일", hint: "대표 이미지", fields: ["image"] },
  { key: "category", label: "카테고리", hint: "상품 카테고리·카테고리 목록", fields: ["category"] },
  { key: "shippingPolicy", label: "배송비 정책", hint: "매출배송정책", fields: ["shippingPolicy"] },
  { key: "soldOut", label: "품절", hint: "판매중 · 품절(시즌종료)", fields: ["soldOut"] },
  { key: "visible", label: "도매몰 노출", hint: "= 공개 단가표 노출", fields: ["visible"] },
  { key: "info", label: "상품 정보", hint: "과세·원산지·택배사·관리코드·바코드·내용량·발주상품명 등", fields: INFO_FIELDS }
];
// 방향마다 다른 목록 일
type ListOption = { key: "creates" | "hides" | "bundles" | "only" | "suppliers"; label: string; hint: string };
const PUSH_LIST_OPTIONS: ListOption[] = [
  { key: "creates", label: "신규 상품 등록", hint: "DB센터에만 있는 공개 상품을 발주오라에 새로 올려요" },
  { key: "hides", label: "지운 상품 숨기기", hint: "DB센터에서 지운 상품은 발주오라에서 미노출·품절로" },
  { key: "bundles", label: "묶음상품", hint: "저장한 옵션 묶음 → 발주오라 묶음상품 · 자동 묶음은 저장한 뒤, 이미 다르게 있는 묶음은 옵션 묶음 관리에서 골라요" }
];
const PULL_LIST_OPTIONS: ListOption[] = [
  { key: "only", label: "발주오라에만 있는 상품", hint: "DB센터에 숨김으로 등록(지운 상품은 되살림)" },
  { key: "suppliers", label: "매입처", hint: "새 매입처를 공급사 관리에 등록 · 주문·매출처도 함께 읽어요" }
];
// 처음에 고르지 않는 것: 도매몰 노출(공개 단가표 노출과 이어짐)
const DEFAULT_OFF = new Set(["visible"]);
const DIRECTION_KEY = "doogo:baljuora-sync-direction";
const PULL_INTENT_KEY = "doogo:baljuora-simple-pull";
const PULL_INTENT_MS = 40 * 60_000;
const CHUNK = 25;

type PullIntent = { jobId: string; at: number; fields: BaljuoraSyncField[]; only: boolean; category: boolean; suppliers: boolean; visibleSkip: string[] };

function readIntent(): PullIntent | null {
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(PULL_INTENT_KEY) ?? "null") as PullIntent | null;
    if (!parsed || typeof parsed.jobId !== "string" || !Number.isFinite(parsed.at) || Date.now() - parsed.at > PULL_INTENT_MS) return null;
    return { ...parsed, fields: Array.isArray(parsed.fields) ? parsed.fields : [], visibleSkip: Array.isArray(parsed.visibleSkip) ? parsed.visibleSkip : [] };
  } catch {
    return null;
  }
}

function writeIntent(intent: PullIntent | null) {
  try {
    if (intent) window.sessionStorage.setItem(PULL_INTENT_KEY, JSON.stringify(intent));
    else window.sessionStorage.removeItem(PULL_INTENT_KEY);
  } catch {
    // 기억하지 못해도 지금 화면에서는 이어서 반영합니다.
  }
}

function readDirection(): SyncDirection {
  try {
    return window.localStorage.getItem(DIRECTION_KEY) === "pull" ? "pull" : "push";
  } catch {
    return "push";
  }
}

function chunks<T>(items: T[], size: number) {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) result.push(items.slice(index, index + size));
  return result;
}

async function readData<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => ({ ok: false }))) as { ok?: boolean; data?: T; error?: { message?: string } };
  if (!response.ok || !payload.ok || payload.data === undefined) throw new Error(payload.error?.message || "처리하지 못했습니다.");
  return payload.data;
}

async function postPull(body: unknown): Promise<PullResult> {
  return readData<PullResult>(await apiFetch("/baljuora/admin/pull", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
}

// 서버 시각: ISO(…T…Z) 또는 SQLite 형식(YYYY-MM-DD HH:MM:SS, UTC)
function parseTime(value: string) {
  return new Date(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
}

function formatTime(value: string | null) {
  if (!value) return "아직 읽지 않음";
  const date = parseTime(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("ko-KR", { month: "numeric", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Seoul" }).format(date);
}

const count = (value: number) => value.toLocaleString("ko-KR");

// 방향마다 옮길 수 있는 칸: 인증은 가져오기만, 해외배송은 보내기만
function fieldAllowed(direction: SyncDirection, field: BaljuoraSyncField) {
  return direction === "pull" ? !BALJUORA_PUSH_ONLY_FIELDS.includes(field) : !BALJUORA_PULL_ONLY_FIELDS.includes(field);
}

function movable(direction: SyncDirection, diff: BaljuoraFieldDiff) {
  return direction === "pull" ? canPullDiff(diff, true) : canPushDiff(diff, true);
}

export function BaljuoraSimpleSync({ items, baljuoraOnly, compared, lastCompareAt, treeOps, disabled, finishedCompare, onStartPush, onStartCompare, onPulled, syncTimes = null }: {
  items: SimpleItem[];
  baljuoraOnly: OnlyItem[];
  compared: boolean;
  lastCompareAt: string | null;
  // DB센터 → 발주오라 카테고리 목록 맞추기(추가·이름 변경) 건수
  treeOps: number;
  disabled: boolean;
  // 발주오라 → DB센터: 기다리던 읽기 작업이 끝났는지(실패·만료면 반영하지 않음)
  finishedCompare: FinishedCompare;
  // DB센터 → 발주오라: 운영 홈 상품 동기화와 같은 흐름(읽고 → 같은 창에서 보내기)
  onStartPush: (options: ProductOptions) => Promise<boolean>;
  // 발주오라 → DB센터: 읽기 작업을 만들고 작업 id를 돌려줌(못 만들면 null)
  onStartCompare: (body: { type: "compare"; sales: boolean; suppliers: boolean }) => Promise<string | null>;
  onPulled: () => Promise<void>;
  // 머리 오른쪽 위 마지막 동기화(DB센터 → 발주오라 · 발주오라 → DB센터)
  syncTimes?: SyncTimes | null;
}) {
  const [direction, setDirection] = useState<SyncDirection>(readDirection);
  const [checked, setChecked] = useState<Set<string>>(() => new Set([...SIMPLE_FIELD_OPTIONS.map((option) => option.key), ...PUSH_LIST_OPTIONS.map((option) => option.key), ...PULL_LIST_OPTIONS.map((option) => option.key)].filter((key) => !DEFAULT_OFF.has(key) && key !== "suppliers")));
  // 도매몰 노출을 맞추지 않을 상품(묶음·상품마다 고름)
  const [visibleSkip, setVisibleSkip] = useState<Set<string>>(() => new Set());
  const [intent, setIntent] = useState<PullIntent | null>(readIntent);
  const [running, setRunning] = useState<{ step: string; done: number; total: number } | null>(null);
  const [summary, setSummary] = useState<PullSummary | null>(null);
  const [starting, setStarting] = useState(false);
  const push = direction === "push";

  const flip = () => {
    const next: SyncDirection = push ? "pull" : "push";
    setDirection(next);
    setSummary(null);
    try { window.localStorage.setItem(DIRECTION_KEY, next); } catch { /* 이 기기에 기억하지 못해도 지금은 바뀜 */ }
  };

  const listOptions = push ? PUSH_LIST_OPTIONS : PULL_LIST_OPTIONS;
  const fieldOptions = useMemo(() => SIMPLE_FIELD_OPTIONS.map((option) => ({ ...option, fields: option.fields.filter((field) => fieldAllowed(direction, field)) })), [direction]);
  const visibleKeys = useMemo(() => [...fieldOptions.map((option) => option.key), ...listOptions.map((option) => option.key)], [fieldOptions, listOptions]);
  const allChecked = visibleKeys.every((key) => checked.has(key));
  const someChecked = visibleKeys.some((key) => checked.has(key));
  const toggle = (key: string) => setChecked((current) => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  const toggleAll = () => setChecked((current) => {
    const next = new Set(current);
    for (const key of visibleKeys) {
      if (allChecked) next.delete(key); else next.add(key);
    }
    return next;
  });

  // 고른 상품 칸
  const chosenFields = useMemo(() => fieldOptions.filter((option) => checked.has(option.key)).flatMap((option) => option.fields), [fieldOptions, checked]);
  const visibleChosen = checked.has("visible");

  // 칸 묶음마다 지금 다른 상품 수(마지막으로 읽은 값 기준)
  const optionCounts = useMemo(() => {
    const result: Record<string, number> = {};
    for (const option of fieldOptions) {
      const wanted = new Set(option.fields);
      result[option.key] = items.filter((item) => item.kind === "update" && item.diffs.some((diff) => wanted.has(diff.field) && movable(direction, diff))).length;
    }
    result.creates = items.filter((item) => item.kind === "new" && item.isVisible !== false && !item.sameName && !item.newSupplier).length;
    result.hides = baljuoraOnly.filter((item) => item.deletedMatch && (item.isVisible !== false || item.isSoldOut !== true)).length;
    result.only = baljuoraOnly.filter((item) => !item.sameNameProduct).length;
    return result;
  }, [fieldOptions, items, baljuoraOnly, direction]);

  // 도매몰 노출이 다른 상품: 발주오라 노출·DB센터 숨김(baljuoraOn) / 발주오라 미노출·DB센터 공개(baljuoraOff)
  const visibleGroups = useMemo(() => {
    const baljuoraOn: SimpleItem[] = [];
    const baljuoraOff: SimpleItem[] = [];
    for (const item of items) {
      if (item.kind !== "update") continue;
      const diff = item.diffs.find((entry) => entry.field === "visible" && movable(direction, entry));
      if (!diff) continue;
      if (Number(diff.baljuora) === 1 && Number(diff.doogo) === 0) baljuoraOn.push(item);
      else if (Number(diff.baljuora) === 0 && Number(diff.doogo) === 1) baljuoraOff.push(item);
    }
    return { baljuoraOn, baljuoraOff };
  }, [items, direction]);
  const pickedVisible = (list: SimpleItem[]) => list.filter((item) => !visibleSkip.has(item.productId)).length;

  // 지금 다른 상품 수(고른 칸 중 하나라도 다름)
  const differing = useMemo(() => {
    const wanted = new Set(chosenFields);
    return items.filter((item) => item.kind === "update" && item.diffs.some((diff) => wanted.has(diff.field) && movable(direction, diff) && !(diff.field === "visible" && visibleSkip.has(item.productId)))).length;
  }, [items, chosenFields, direction, visibleSkip]);

  const busy = disabled || starting || Boolean(running);

  // ── 발주오라 → DB센터: 읽기가 끝나면 고른 것을 반영 ──
  const runPull = useCallback(async (plan: PullIntent) => {
    const next: PullSummary = { updated: 0, created: 0, restored: 0, unchanged: 0, categories: null, suppliers: null, failed: [], skipped: [] };
    let categoryDone = false;
    setSummary(null);
    try {
      // 1) 카테고리: 발주오라 카테고리 목록(브랜드별 포함)을 DB센터에 똑같이 만들고 상품 카테고리도 발주오라와 같게
      if (plan.category) {
        setRunning({ step: "카테고리 맞추는 중", done: 0, total: 1 });
        try {
          for (let round = 0; round < 80; round += 1) {
            const step = await readData<{ done: boolean; busy: boolean; preview: { last?: { totals?: { createdCategories: number; linksChanged: number; failed: number } } | null } }>(
              await apiFetch("/baljuora/admin/categories/align/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
            );
            if (step.done) {
              categoryDone = true;
              const totals = step.preview.last?.totals;
              next.categories = totals ? `새 카테고리 ${count(totals.createdCategories)}개 · 상품 ${count(totals.linksChanged)}개${totals.failed ? ` · 실패 ${totals.failed}건` : ""}` : "카테고리를 맞췄어요";
              break;
            }
            if (step.busy) await new Promise((resolve) => window.setTimeout(resolve, 3000));
          }
        } catch (error) {
          next.categories = `카테고리는 맞추지 못했어요: ${error instanceof Error ? error.message : "알 수 없는 오류"}`;
        }
      }
      // 2) 고른 칸(카테고리는 1에서 맞춤): 지금 다른 칸만 발주오라 값으로
      const fields = plan.fields.filter((field) => !(plan.category && field === "category"));
      const skip = new Set(plan.visibleSkip);
      const wanted = new Set(fields);
      const targets = items.filter((item) => item.kind === "update" && item.diffs.some((diff) => wanted.has(diff.field) && canPullDiff(diff, true) && !(diff.field === "visible" && skip.has(item.productId)))).map((item) => item.productId);
      const onlyIds = plan.only ? baljuoraOnly.filter((item) => !item.sameNameProduct).map((item) => item.id) : [];
      const total = targets.length + onlyIds.length;
      let done = 0;
      setRunning({ step: "DB센터에 반영 중", done: 0, total });
      // 도매몰 노출을 빼 둔 상품은 그 칸 없이 따로 보냅니다(서버는 요청마다 같은 칸 목록을 씀).
      const batches = [
        ...chunks(targets.filter((id) => !skip.has(id)), CHUNK).map((part) => ({ part, fields })),
        ...chunks(targets.filter((id) => skip.has(id)), CHUNK).map((part) => ({ part, fields: fields.filter((field) => field !== "visible") }))
      ];
      for (const { part, fields: partFields } of batches) {
        if (partFields.length > 0) {
          const result = await postPull({ productIds: part, fields: partFields });
          next.updated += result.updated;
          next.unchanged += result.unchanged ?? 0;
          next.failed.push(...result.failed);
          next.skipped.push(...(result.skipped ?? []));
        }
        done += part.length;
        setRunning({ step: "DB센터에 반영 중", done, total });
      }
      // 3) 발주오라에만 있는 상품: DB센터에 숨김으로 등록(지운 상품은 되살림)
      for (const part of chunks(onlyIds, CHUNK)) {
        const result = await postPull({ baljuoraIds: part });
        next.created += result.created;
        next.restored += result.restored ?? 0;
        next.failed.push(...result.failed);
        done += part.length;
        setRunning({ step: "발주오라에만 있는 상품 등록 중", done, total });
      }
      // 머리의 마지막 발주오라 → DB센터 시각: 바꿀 것이 없었던 회차도 적음(상품을 맞춘 때는 서버가 이미 적음). 고른 일이 모두 실패했으면 적지 않음.
      const synced = (plan.category && categoryDone) || next.updated + next.created + next.unchanged > 0 || (total === 0 && !(plan.category && !categoryDone));
      if (synced) await apiFetch("/baljuora/admin/sync-times/pull", { method: "POST" }).catch(() => undefined);
      setSummary(next);
      toast.success(`발주오라 → DB센터 동기화를 마쳤어요 · 상품 ${count(next.updated)}개${next.created ? ` · 새로 등록 ${count(next.created)}개` : ""}`);
    } catch (error) {
      setSummary(next);
      toast.error(error instanceof Error ? error.message : "발주오라 값을 반영하지 못했어요.");
    } finally {
      setRunning(null);
      await onPulled();
    }
  }, [items, baljuoraOnly, onPulled]);

  // 기다리던 읽기가 끝나면(마지막으로 읽은 때가 누른 때 뒤) 한 번만 저절로 반영합니다.
  const started = useRef<string | null>(null);
  useEffect(() => {
    if (!intent || running) return;
    if (finishedCompare && finishedCompare.id === intent.jobId && finishedCompare.status !== "done") {
      writeIntent(null);
      setIntent(null);
      toast.error(finishedCompare.status === "expired" ? "책갈피를 누르지 않아 발주오라 값을 읽지 못했어요. 동기화를 다시 눌러 주세요." : "발주오라 값을 다 읽지 못해 DB센터에 반영하지 않았어요. 동기화를 다시 눌러 주세요.");
      return;
    }
    const fresh = Boolean(compared && lastCompareAt && parseTime(lastCompareAt).getTime() >= intent.at - 5_000);
    if (!fresh || started.current === intent.jobId) return;
    started.current = intent.jobId;
    writeIntent(null);
    setIntent(null);
    const supplierText = intent.suppliers && finishedCompare?.id === intent.jobId ? supplierSummaryText(finishedCompare.summary) : null;
    void runPull(intent).then(() => {
      if (supplierText) setSummary((current) => (current ? { ...current, suppliers: supplierText } : current));
    });
  }, [intent, running, compared, lastCompareAt, finishedCompare, runPull]);

  const start = async () => {
    if (!someChecked) {
      toast.info("옮길 것을 하나 이상 골라 주세요.");
      return;
    }
    const fieldNames = fieldOptions.filter((option) => checked.has(option.key) && option.fields.length > 0).map((option) => option.label);
    const lists = listOptions.filter((option) => checked.has(option.key));
    const visibleLine = visibleChosen && (visibleGroups.baljuoraOn.length + visibleGroups.baljuoraOff.length) > 0
      ? push
        ? `· 도매몰 노출: 발주오라 노출 → 미노출 ${count(pickedVisible(visibleGroups.baljuoraOn))}개(도매몰에서 주문할 수 없게 돼요) · 미노출 → 노출 ${count(pickedVisible(visibleGroups.baljuoraOff))}개`
        : `· 도매몰 노출: DB센터 숨김 → 공개 ${count(pickedVisible(visibleGroups.baljuoraOn))}개 · 공개 → 숨김 ${count(pickedVisible(visibleGroups.baljuoraOff))}개(공개 단가표에 바로 보이거나 사라져요)`
      : "";
    const lines = push ? [
      "DB센터 → 발주오라로 동기화할까요?",
      "",
      "· 발주오라 값을 먼저 새로 읽고(발주오라 창에서 책갈피 한 번), 같은 창에서 이어서 보내요.",
      fieldNames.length ? `· 옮길 것: ${fieldNames.join(", ")} — 지금 다른 칸만 DB센터 값으로${compared ? `(마지막으로 읽은 값 기준 상품 ${count(differing)}개)` : ""}` : "",
      fieldNames.includes("상품 정보") ? "· 상품 정보 칸은 DB센터에 값이 있을 때만 보내요(빈 값으로 발주오라 값을 지우지 않음)." : "",
      ...lists.map((option) => `· ${option.label}${option.key === "creates" && compared ? ` ${count(optionCounts.creates)}개` : option.key === "hides" && compared ? ` ${count(optionCounts.hides)}개` : ""}`),
      checked.has("category") && treeOps > 0 ? `· 카테고리 목록 ${count(treeOps)}건(추가·이름 변경)도 먼저 보내요.` : "",
      visibleLine
    ] : [
      "발주오라 → DB센터로 동기화할까요?",
      "",
      "· 발주오라 값을 먼저 새로 읽고(발주오라 창에서 책갈피 한 번), 다 읽으면 이 화면이 DB센터에 반영해요 — 끝날 때까지 이 화면을 열어 두세요.",
      fieldNames.length ? `· 옮길 것: ${fieldNames.join(", ")} — 지금 다른 칸만 발주오라 값으로${compared ? `(마지막으로 읽은 값 기준 상품 ${count(differing)}개)` : ""}` : "",
      checked.has("category") ? "· 카테고리: 발주오라 카테고리(브랜드별 포함)를 DB센터에 똑같이 만들고 상품 카테고리도 발주오라와 같게 맞춰요." : "",
      ...lists.map((option) => `· ${option.label}${option.key === "only" && compared ? ` ${count(optionCounts.only)}개 — DB센터에 숨김으로 등록` : option.key === "suppliers" ? " — 새 매입처를 공급사 관리에 등록(주문·매출처도 함께 읽어요)" : ""}`),
      visibleLine,
      "· 가격이 바뀌면 가격변동 이력에 남아요. 발주오라는 바뀌지 않아요."
    ];
    if (!window.confirm(lines.filter(Boolean).join("\n"))) return;
    setStarting(true);
    setSummary(null);
    try {
      if (push) {
        const fields = chosenFields.filter((field) => fieldAllowed("push", field));
        await onStartPush({
          updates: fields.length > 0,
          creates: checked.has("creates"),
          hides: checked.has("hides"),
          categories: checked.has("category"),
          bundles: checked.has("bundles"),
          fields,
          visibleSkip: visibleChosen ? [...visibleSkip] : []
        });
        return;
      }
      const wantSuppliers = checked.has("suppliers");
      const jobId = await onStartCompare({ type: "compare", sales: wantSuppliers, suppliers: wantSuppliers });
      if (!jobId) return;
      const next: PullIntent = { jobId, at: Date.now(), fields: chosenFields.filter((field) => fieldAllowed("pull", field)), only: checked.has("only"), category: checked.has("category"), suppliers: wantSuppliers, visibleSkip: visibleChosen ? [...visibleSkip] : [] };
      writeIntent(next);
      setIntent(next);
      started.current = null;
    } finally {
      setStarting(false);
    }
  };

  const cancelIntent = () => {
    writeIntent(null);
    setIntent(null);
  };

  const percent = running && running.total > 0 ? Math.min(100, Math.round((running.done / running.total) * 100)) : running ? 8 : 0;
  const fromLabel = push ? "DB센터" : "발주오라";
  const toLabel = push ? "발주오라" : "DB센터";

  return (
    <section className={`admin-card bjs is-${direction}`} aria-labelledby="bjs-title">
      <div className="bjs-head">
        <div className="bjs-head-text">
          <h2 id="bjs-title">동기화</h2>
          <p>① 방향을 고르고 ② 옮길 것을 체크한 뒤 ③ <b>동기화</b>를 누르세요. 고른 것만, 지금 다른 상품만 맞춰요.</p>
        </div>
        <LastSyncList times={syncTimes} direction={direction} />
      </div>

      <div className="bjs-direction" role="group" aria-label="동기화 방향">
        <div className={`bjs-side is-doogo ${push ? "is-from" : "is-to"}`}>
          <span className="bjs-side-icon"><Database size={20} aria-hidden="true" /></span>
          <b>DB센터</b>
          <small>{push ? "보내는 쪽" : "받는 쪽"}</small>
        </div>
        <button type="button" className="bjs-flip" onClick={flip} disabled={busy || Boolean(intent)} aria-label={`방향 바꾸기 · 지금 ${fromLabel}에서 ${toLabel}로`} title="누르면 방향이 바뀌어요">
          <ArrowRight className="bjs-flip-arrow" size={30} aria-hidden="true" />
          <span>방향 바꾸기</span>
        </button>
        <div className={`bjs-side is-baljuora ${push ? "is-to" : "is-from"}`}>
          <span className="bjs-side-icon"><Store size={20} aria-hidden="true" /></span>
          <b>발주오라</b>
          <small>{push ? "받는 쪽" : "보내는 쪽"}</small>
        </div>
      </div>
      <p className="bjs-direction-text" aria-live="polite">{push ? <>DB센터 값으로 <b>발주오라를</b> 맞춰요 — 발주오라 상품이 바뀌어요.</> : <>발주오라 값으로 <b>DB센터를</b> 맞춰요 — DB센터 상품이 바뀌고 발주오라는 그대로예요.</>}</p>

      <fieldset className="bjs-fields" disabled={busy}>
        <legend className="bjs-fields-head">
          <span>옮길 것</span>
          <label className="bjs-all">
            <input type="checkbox" checked={allChecked} ref={(element) => { if (element) element.indeterminate = someChecked && !allChecked; }} onChange={toggleAll} aria-label="옮길 것 전체 선택" />
            전체 선택
          </label>
        </legend>
        <div className="bjs-grid" role="group" aria-label="옮길 상품 칸">
          {fieldOptions.map((option) => (
            <label key={option.key} className={`bjs-field${checked.has(option.key) ? " is-on" : ""}`}>
              <input type="checkbox" checked={checked.has(option.key)} onChange={() => toggle(option.key)} />
              <span className="bjs-field-text"><b>{option.label}</b><small>{option.hint}</small></span>
              <em className={`bjs-count${compared && optionCounts[option.key] > 0 ? " has-diff" : ""}`} title="마지막으로 읽은 값 기준, 지금 다른 상품 수">{compared ? `${count(optionCounts[option.key] ?? 0)}개 다름` : "-"}</em>
            </label>
          ))}
        </div>
        <div className="bjs-grid is-lists" role="group" aria-label={push ? "DB센터 → 발주오라 목록 일" : "발주오라 → DB센터 목록 일"}>
          {listOptions.map((option) => (
            <label key={option.key} className={`bjs-field is-list${checked.has(option.key) ? " is-on" : ""}`}>
              <input type="checkbox" checked={checked.has(option.key)} onChange={() => toggle(option.key)} />
              <span className="bjs-field-text"><b>{option.label}</b><small>{option.hint}</small></span>
              {option.key === "creates" || option.key === "hides" || option.key === "only"
                ? <em className={`bjs-count${compared && optionCounts[option.key] > 0 ? " has-diff" : ""}`}>{compared ? `${count(optionCounts[option.key] ?? 0)}개` : "-"}</em>
                : null}
            </label>
          ))}
        </div>
        {visibleChosen && compared && (visibleGroups.baljuoraOn.length > 0 || visibleGroups.baljuoraOff.length > 0) && (
          <div className="bjs-visible" aria-label="도매몰 노출이 다른 상품">
            <p><b>도매몰 노출 = DB센터 공개 단가표 노출</b>이에요. 어느 쪽이 맞는지 묶음마다 골라 주세요.</p>
            <VisibleGroup
              title={push ? "발주오라 노출 → 미노출" : "DB센터 숨김 → 공개"}
              hint={push ? "DB센터에서 숨긴 상품 · 맞추면 도매몰에서 주문할 수 없게 돼요" : "발주오라 도매몰에서 노출 중 · 맞추면 공개 단가표에 보여요"}
              items={visibleGroups.baljuoraOn}
              skip={visibleSkip}
              onChange={setVisibleSkip}
              disabled={busy}
            />
            <VisibleGroup
              title={push ? "발주오라 미노출 → 노출" : "DB센터 공개 → 숨김"}
              hint={push ? "DB센터 공개 단가표에 보이는 상품 · 맞추면 도매몰에도 노출돼요" : "발주오라 도매몰에서 미노출 · 맞추면 공개 단가표에서 사라져요"}
              items={visibleGroups.baljuoraOff}
              skip={visibleSkip}
              onChange={setVisibleSkip}
              disabled={busy}
            />
          </div>
        )}
      </fieldset>

      <div className="bjs-run-row">
        <button type="button" className="bjs-run" onClick={() => void start()} disabled={busy || Boolean(intent) || !someChecked}>
          {starting || running ? <Loader2 className="bj-spin" size={20} aria-hidden="true" /> : <RefreshCw size={20} aria-hidden="true" />}
          <span>동기화</span>
          <small>{fromLabel} → {toLabel}</small>
        </button>
        <p className="bjs-run-note">누르면 발주오라 값을 먼저 새로 읽어요(발주오라 창에서 책갈피 한 번) · 마지막으로 읽은 때 {formatTime(lastCompareAt)}{compared ? ` · 고른 칸이 다른 상품 ${count(differing)}개` : ""}</p>
      </div>

      {intent && !running && (
        <div className="bjs-status" role="status">
          <Loader2 className="bj-spin" size={16} aria-hidden="true" />
          <span>발주오라 값을 읽고 있어요. 다 읽으면 이 화면이 <b>DB센터에 반영</b>해요 — 이 화면을 열어 두세요(발주오라 창에서 책갈피를 눌러 주세요).</span>
          <button type="button" className="bjs-link" onClick={cancelIntent}>반영 안 하기</button>
        </div>
      )}
      {running && (
        <div className="bjs-status is-running" role="status">
          <div className="bj-progress"><div style={{ width: `${percent}%` }} /></div>
          <span>{running.step}{running.total > 1 ? ` · ${count(running.done)} / ${count(running.total)}` : "…"}</span>
        </div>
      )}
      {summary && (
        <div className="bjs-result" role="status">
          <strong>발주오라 → DB센터 · 맞춘 상품 {count(summary.updated)}개{summary.created ? ` · 새로 등록 ${count(summary.created)}개${summary.restored ? `(지운 상품 ${count(summary.restored)}개 되살림)` : ""}` : ""}{summary.unchanged ? ` · 이미 같음 ${count(summary.unchanged)}개` : ""}{summary.failed.length ? ` · 실패 ${count(summary.failed.length)}개` : ""}</strong>
          {summary.categories && <span>카테고리: {summary.categories}</span>}
          {summary.suppliers && <span>매입처: {summary.suppliers}</span>}
          {(summary.failed.length > 0 || summary.skipped.length > 0) && (
            <ul>
              {summary.failed.slice(0, 6).map((entry) => <li key={`f-${entry.id}`} className="is-failed">{entry.name}: {entry.error}</li>)}
              {summary.skipped.slice(0, 8).map((entry, index) => <li key={`s-${entry.id}-${entry.field}-${index}`}>{entry.name}: {entry.reason}</li>)}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

// 머리 오른쪽 위 마지막 동기화 두 칸(2026-12-02 관리자 요청 "최근에 몇월 몇일날 DB센터에서 > 발주오라에 넘겼는지 … 반대로도"):
// "DB센터 → 발주오라 · 마지막 동기화 / 12월 2일 (수) 오전 8:41 · 3시간 전". DB센터 → 발주오라 = 초록, 발주오라 → DB센터 = 파랑(방향 표시 색과 같음),
// 지금 고른 방향 칸은 색을 채웁니다. 'N분 전'은 1분마다 새로 셈.
export function LastSyncList({ times, direction }: { times: SyncTimes | null; direction: SyncDirection }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const rows: Array<{ key: SyncDirection; from: string; to: string; at: string | null }> = [
    { key: "push", from: "DB센터", to: "발주오라", at: times?.push ?? null },
    { key: "pull", from: "발주오라", to: "DB센터", at: times?.pull ?? null }
  ];
  return (
    <ul className="bjs-last" aria-label="마지막 동기화">
      {rows.map((row) => {
        const FromIcon = row.key === "push" ? Database : Store;
        const ToIcon = row.key === "push" ? Store : Database;
        return (
          <li key={row.key} className={`bjs-last-item is-${row.key}${row.key === direction ? " is-current" : ""}`} aria-current={row.key === direction ? "true" : undefined}>
            <span className="bjs-last-icon" aria-hidden="true"><FromIcon size={15} /><ArrowRight size={12} strokeWidth={3} /><ToIcon size={15} /></span>
            <span className="bjs-last-text">
              <small><b>{row.from} → {row.to}</b> 마지막 동기화</small>
              {row.at
                ? <strong><time dateTime={row.at}>{formatSyncTime(row.at)}</time><em>{relativeTime(row.at, now)}</em></strong>
                : <strong className="is-none">아직 기록이 없어요</strong>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function supplierSummaryText(summary: Record<string, unknown> | null) {
  const suppliers = summary?.suppliers as { read?: number; added?: number; names?: string[]; error?: string | null } | undefined;
  if (!suppliers) return null;
  const added = Number(suppliers.added ?? 0);
  return added > 0 ? `공급사 관리에 새로 등록 ${count(added)}곳(${(suppliers.names ?? []).slice(0, 4).join(", ")}${(suppliers.names ?? []).length > 4 ? " 외" : ""})` : `새 매입처 없음(발주오라 매입처 ${count(Number(suppliers.read ?? 0))}곳 읽음)`;
}

// 도매몰 노출 묶음 하나: 묶음 체크(모두·없음) + 상품 목록(펼쳐서 상품마다 고름)
export function VisibleGroup({ title, hint, items, skip, onChange, disabled }: {
  title: string;
  hint: string;
  items: SimpleItem[];
  skip: Set<string>;
  onChange: (next: Set<string>) => void;
  disabled: boolean;
}) {
  if (items.length === 0) return null;
  const picked = items.filter((item) => !skip.has(item.productId)).length;
  const all = picked === items.length;
  const setAll = (on: boolean) => {
    const next = new Set(skip);
    for (const item of items) {
      if (on) next.delete(item.productId); else next.add(item.productId);
    }
    onChange(next);
  };
  const toggle = (id: string) => {
    const next = new Set(skip);
    if (next.has(id)) next.delete(id); else next.add(id);
    onChange(next);
  };
  return (
    <div className="bj-visible-group">
      <label className="bj-visible-head">
        <input
          type="checkbox"
          checked={all}
          ref={(element) => { if (element) element.indeterminate = picked > 0 && !all; }}
          onChange={() => setAll(!all)}
          disabled={disabled}
        />
        <span><strong>{title}</strong><small>{hint}</small></span>
        <em>{picked.toLocaleString("ko-KR")} / {items.length.toLocaleString("ko-KR")}</em>
      </label>
      <details>
        <summary>상품 {items.length.toLocaleString("ko-KR")}개 보고 고르기</summary>
        <ul>
          {items.map((item) => (
            <li key={item.productId}>
              <label>
                <input type="checkbox" checked={!skip.has(item.productId)} onChange={() => toggle(item.productId)} disabled={disabled} />
                <span>{item.name ?? item.productId}</span>
                {item.code && <small>{item.code}</small>}
              </label>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
