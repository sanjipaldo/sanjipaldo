// 팝업 띄우기(2026-12-14 관리자 요청): 공개 단가표(위탁셀러, PageFrame) · 공급사 센터(SupplierShell)에 들어오면
// 관리자 > 팝업 관리에서 그곳을 고른 게시 중인 팝업을 순서대로 하나씩 띄웁니다(닫으면 다음 것).
// - 첫 화면 그리기·첫 자료 받기를 방해하지 않게 조금 뒤(0.6초)에 묻고, 띄울 팝업이 있을 때만 팝업 화면 파일(그림·CSS)을 받습니다.
// - 공개 화면 사이를 옮겨 다녀도 한 번 받은 목록은 5분 동안 다시 쓰고, 닫은 팝업·오늘 하루 안 보기 팝업은 다시 띄우지 않습니다(site-popup-store.ts).
// - 공급사 센터는 사업자등록번호·정산 계좌 입력 팝업(닫을 수 없음)이 떠 있는 동안 기다립니다(paused).
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import type { SitePopupAudience, SitePopupView } from "@repo/shared/site-popups";
import { closePopupForSession, hidePopupToday, visiblePopups } from "./site-popup-store";

const SitePopupDialog = lazy(() => import("./SitePopupDialog"));

export const SITE_POPUP_DELAY_MS = 600;
const LIST_TTL_MS = 5 * 60_000;
const listCache = new Map<SitePopupAudience, { at: number; promise: Promise<SitePopupView[]> }>();

/** 시험에서 쓰기: 받아 둔 목록을 비움 */
export function resetSitePopupListCache() {
  listCache.clear();
}

function loadPopups(audience: SitePopupAudience): Promise<SitePopupView[]> {
  const cached = listCache.get(audience);
  if (cached && Date.now() - cached.at < LIST_TTL_MS) return cached.promise;
  const promise = apiFetch(audience === "supplier" ? "/supplier/popups" : "/catalog/popups", { silent: true, auth: audience === "supplier" })
    .then(async (response) => {
      if (!response.ok) return [];
      const payload = (await response.json().catch(() => null)) as { data?: { popups?: SitePopupView[] } } | null;
      return Array.isArray(payload?.data?.popups) ? payload.data.popups : [];
    })
    .catch(() => [] as SitePopupView[]);
  listCache.set(audience, { at: Date.now(), promise });
  return promise;
}

export function SitePopupHost({ audience, paused = false, delayMs = SITE_POPUP_DELAY_MS }: { audience: SitePopupAudience; paused?: boolean; delayMs?: number }) {
  const [queue, setQueue] = useState<SitePopupView[]>([]);
  const [total, setTotal] = useState(0);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      void loadPopups(audience).then((popups) => {
        if (!active) return;
        const visible = visiblePopups(popups);
        setQueue(visible);
        setTotal(visible.length);
      });
    }, delayMs);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [audience, delayMs]);

  const current = paused ? null : queue[0] ?? null;
  const drop = useCallback((id: string) => setQueue((items) => items.filter((item) => item.id !== id)), []);

  if (!current) return null;
  return (
    <Suspense fallback={null}>
      <SitePopupDialog
        key={current.id}
        popup={current}
        position={{ index: total - queue.length, total }}
        onClose={() => {
          closePopupForSession(current.id);
          drop(current.id);
        }}
        onHideToday={() => {
          hidePopupToday(current.id);
          closePopupForSession(current.id);
          drop(current.id);
        }}
        onLink={() => {
          // 링크(새 창)가 먼저 열리게 이 탭의 팝업은 잠깐 뒤에 닫음 — 누르는 순간 버튼을 화면에서 빼면 브라우저가 링크를 열지 않음
          const id = current.id;
          closePopupForSession(id);
          window.setTimeout(() => drop(id), 150);
        }}
      />
    </Suspense>
  );
}
