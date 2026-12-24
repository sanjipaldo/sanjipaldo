// 세금계산서 메뉴 '바로빌 연결' 칸(2026-12-10 관리자 요청 "바로빌을 이용해서, 우리가 세금계산서 발행을 하면 자동으로 바로빌을 연동해서
// 나갈 수 있게" — 1단계 연결). 서버 services/barobill.ts · API /api/baljuora/admin/tax-invoices/barobill(…/settings · …/url).
//  · 연결 상태: 연동인증키(서버 환경 변수 — 값은 오지 않음) · 회원사 연결 · 바로빌 아이디 · 공동인증서(만료일) · 충전 잔액 · 국세청 전송설정
//  · 바로빌 아이디(2026-12-10 -24005 "사업자번호와 아이디가 맞지 않습니다"): 시험 서버와 운영 서버는 계정이 따로라, 서버가 이 환경의 계정 목록으로
//    실제로 쓸 아이디를 골라 보여 줌(대소문자만 다르면 바로빌 글자 · 시험 서버에 없으면 시험 서버 계정) — 운영에서 없으면 계정마다 '이 아이디로 저장'.
//  · 설정: 두고홀딩스 바로빌 아이디·담당자·시험 발행 받는 메일(비밀 값 없음)
//  · 바로빌 화면 바로 열기: 공동인증서 등록·충전하기·국세청 전송설정·매출 목록·사용 내역(주소는 60초만 써서 누를 때마다 새로 받음)
import { FormEvent, ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, CircleDashed, ExternalLink, Loader2, PlugZap, RefreshCw, XCircle } from "lucide-react";
import { toast } from "sonner";
import {
  BAROBILL_ENV_HINTS,
  BAROBILL_PAGE_LABELS,
  DEFAULT_BAROBILL_SETTINGS,
  barobillNtsSendNote,
  ntsOptionText,
  type BarobillPage,
  type BarobillSettings,
  type BarobillStatusView
} from "@repo/shared/barobill";
import { formatTaxBusinessNumber } from "@repo/shared/tax-invoice-records";
import { apiFetch } from "@/lib/api";
import { jsonInit, readData, won } from "./sales-admin-shared";
import "./tax-invoice-barobill.css";

const STATUS_PATH = "/baljuora/admin/tax-invoices/barobill";
/** 인증서 만료가 이만큼 남으면 미리 알려 줌 */
const CERT_WARN_DAYS = 30;
/** 충전 잔액이 이보다 적으면 미리 알려 줌(세금계산서 한 장 발행에 수백 원) */
const LOW_BALANCE = 3000;

type RowState = "ok" | "fail" | "warn" | "idle";

function daysUntil(date: string) {
  const end = Date.parse(`${date}T23:59:59+09:00`);
  return Number.isFinite(end) ? Math.floor((end - Date.now()) / 86_400_000) : null;
}

function timeText(iso: string | null) {
  if (!iso) return "";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleTimeString("ko-KR", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Seoul" });
}

function CheckRow({ state, label, value, children }: { state: RowState; label: string; value: ReactNode; children?: ReactNode }) {
  const Icon = state === "ok" ? CheckCircle2 : state === "fail" ? XCircle : state === "warn" ? AlertTriangle : CircleDashed;
  return (
    <li className={`tib-row is-${state}`}>
      <Icon size={18} aria-hidden="true" />
      <div><strong>{label}</strong><span>{value}</span></div>
      {children && <div className="tib-row-actions">{children}</div>}
    </li>
  );
}

/**
 * 시험/운영 칩·안내 줄 색(2026-12-11 관리자 요청 "운영이 잘 작동하면 연한 연두색으로") —
 * 시험 = 파랑 · 운영이고 발행 준비 완료 = 연한 연두(잘 작동) · 운영인데 막힘 = 빨강(실제 발행 서버인데 안 됨)
 */
type EnvTone = "test" | "live-ok" | "live";

function envToneOf(status: BarobillStatusView, blocked: boolean): EnvTone {
  if (status.env !== "live") return "test";
  return blocked ? "live" : "live-ok";
}

/** 안내 줄: 운영이 잘 작동하면 연결됐다는 말 + 실제 국세청 전송설정(발급 즉시/다음 영업일)대로 */
function envHintText(status: BarobillStatusView, tone: EnvTone) {
  if (tone === "test") return `${BAROBILL_ENV_HINTS.test} 시험 서버에는 공동인증서를 운영과 따로 등록해야 해요.`;
  if (tone === "live-ok") return `바로빌 운영 서버에 잘 연결돼 있어요. 발행하면 실제 세금계산서가 나가요. ${barobillNtsSendNote(status.ntsOption)}`;
  return BAROBILL_ENV_HINTS.live;
}

/** 칸 머리 한 줄 요약(무엇이 막혔는지 먼저) */
function summaryOf(status: BarobillStatusView): { text: string; blocked: boolean } {
  if (status.problems.length > 0) return { text: `먼저 해 주세요: ${status.problems[0]}`, blocked: true };
  if (status.connection && !status.connection.ok) return { text: status.connection.message, blocked: true };
  if (status.account && !status.account.ok) return { text: status.account.message, blocked: true };
  if (status.certificate && !status.certificate.ok) return { text: status.certificate.message, blocked: true };
  if (!status.ready) return { text: "연결을 확인하지 못했어요. '연결 다시 확인'을 눌러 주세요.", blocked: true };
  const parts = ["발행 준비 완료", status.account?.userId ?? status.settings.userId];
  if (status.balance !== null) parts.push(`잔액 ${won(status.balance)}`);
  if (status.certificate?.expireDate) parts.push(`인증서 ${status.certificate.expireDate}까지`);
  return { text: parts.join(" · "), blocked: false };
}

/** 세금계산서 화면 맨 위 '할 일' 카드에 보낼 바로빌 준비 상태(2026-12-24 화면 단순화) */
export type BarobillReadyState = { ready: boolean; env: BarobillStatusView["env"]; text: string };

export function BarobillConnectionCard({ refreshKey = 0, onState }: { refreshKey?: number; onState?: (state: BarobillReadyState) => void }) {
  const [status, setStatus] = useState<BarobillStatusView | null>(null);
  const [loadError, setLoadError] = useState("");
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<BarobillSettings>(DEFAULT_BAROBILL_SETTINGS);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const [opening, setOpening] = useState<BarobillPage | null>(null);
  const openedOnce = useRef(false);

  const apply = useCallback((next: BarobillStatusView) => {
    setStatus(next);
    setDraft(next.settings);
    setLoadError("");
    const summary = summaryOf(next);
    onState?.({ ready: !summary.blocked, env: next.env, text: summary.text });
    // 처음 열 때 준비가 안 됐으면 펼쳐서 할 일을 보여 줌(그 뒤에는 관리자가 접고 펼친 대로)
    if (!openedOnce.current) {
      openedOnce.current = true;
      setOpen(!next.ready);
    }
  }, [onState]);

  const load = useCallback(async (refresh: boolean) => {
    try {
      apply(await readData<BarobillStatusView>(await apiFetch(`${STATUS_PATH}${refresh ? "?refresh=1" : ""}`, { silent: true })));
    } catch (failure) {
      setLoadError(failure instanceof Error ? failure.message : "바로빌 연결 상태를 읽지 못했어요.");
    }
  }, [apply]);

  // 공급자 정보를 저장하면(refreshKey) 다시 읽음 — 서버는 사업자번호가 바뀌면 1분 기억을 쓰지 않고 바로빌에 다시 물음
  useEffect(() => { void load(false); }, [load, refreshKey]);

  const recheck = async () => {
    setChecking(true);
    try {
      await load(true);
    } finally {
      setChecking(false);
    }
  };

  const saveSettings = async (next: BarobillSettings, done: string) => {
    setSaving(true);
    try {
      apply(await readData<BarobillStatusView>(await apiFetch(`${STATUS_PATH}/settings`, { ...jsonInit("PUT", next), silent: true })));
      toast.success(done);
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "바로빌 설정을 저장하지 못했어요.");
    } finally {
      setSaving(false);
    }
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    void saveSettings(draft, "바로빌 설정을 저장했어요.");
  };

  // 바로빌에 있는 계정 중 하나를 골라 아이디만 바로 저장(운영 서버에 저장한 아이디가 없을 때 — 다른 칸은 저장한 값 그대로)
  const chooseAccount = (userId: string) => {
    if (status) void saveSettings({ ...status.settings, userId }, `바로빌 아이디를 '${userId}'로 저장했어요.`);
  };

  const openPage = async (page: BarobillPage) => {
    // 바로빌 주소는 60초만 쓸 수 있어 누를 때마다 새로 받음. 팝업 막힘을 피하려고 누르는 순간 빈 창을 먼저 열어 둠
    const win = window.open("about:blank", "_blank");
    try {
      if (win) {
        win.document.title = "바로빌";
        win.document.body.textContent = "바로빌 화면을 여는 중이에요…";
      }
    } catch {
      // 빈 창에 글을 못 써도 그대로
    }
    setOpening(page);
    try {
      const result = await readData<{ url: string }>(await apiFetch(`${STATUS_PATH}/url`, { ...jsonInit("POST", { page }), silent: true }));
      if (win && !win.closed) {
        try {
          win.opener = null;
        } catch {
          // 무시
        }
        win.location.href = result.url;
      } else {
        toast(`${BAROBILL_PAGE_LABELS[page]} 화면이 준비됐어요.`, {
          description: "브라우저가 새 창을 막았어요. 아래 '열기'를 1분 안에 눌러 주세요.",
          action: { label: "열기", onClick: () => window.open(result.url, "_blank", "noopener") }
        });
      }
    } catch (failure) {
      if (win && !win.closed) win.close();
      toast.error(failure instanceof Error ? failure.message : "바로빌 화면을 열지 못했어요.");
    } finally {
      setOpening(null);
    }
  };

  if (!status) {
    return (
      <section className="admin-card sa-settings tix-sec tib-card is-loading" data-sec="barobill" aria-busy={!loadError}>
        <div className="sa-settings-toggle">
          <span className="tix-sec-icon" aria-hidden="true"><PlugZap size={20} strokeWidth={2.2} /></span>
          <span><strong><em className="tix-sec-tag">준비</em>바로빌 연결</strong><small>{loadError || "바로빌 연결 상태를 확인하는 중…"}</small></span>
        </div>
      </section>
    );
  }

  const summary = summaryOf(status);
  const envTone = envToneOf(status, summary.blocked);
  const canQuery = status.keyReady && status.corpNum.length === 10;
  const accountBlocked = Boolean(status.account && !status.account.ok);
  const pageBlocked = !canQuery || !status.settings.userId || accountBlocked;
  const pageTitle = !canQuery
    ? "연동인증키·사업자번호를 먼저 채워 주세요"
    : !status.settings.userId
      ? "바로빌 아이디를 먼저 넣어 주세요"
      : accountBlocked
        ? "바로빌 아이디를 먼저 맞춰 주세요"
        : undefined;
  const pageButton = (page: BarobillPage) => (
    <button key={page} type="button" className="outline-button" onClick={() => void openPage(page)} disabled={pageBlocked || opening !== null} title={pageTitle}>
      {opening === page ? <Loader2 size={14} className="tix-spin" aria-hidden="true" /> : <ExternalLink size={14} aria-hidden="true" />}
      {BAROBILL_PAGE_LABELS[page]}
    </button>
  );

  const connectionRow = (() => {
    const corp = status.corpNum.length === 10 ? formatTaxBusinessNumber(status.corpNum) : "";
    if (!canQuery) return { state: "idle" as RowState, value: "연동인증키와 공급자 사업자등록번호가 있으면 확인해요." };
    if (!status.connection) return { state: "idle" as RowState, value: "아직 확인하지 않았어요." };
    return { state: (status.connection.ok ? "ok" : "fail") as RowState, value: `${corp ? `${corp} · ` : ""}${status.connection.message}` };
  })();

  const accountRow = (() => {
    const account = status.account;
    if (!canQuery || !status.connection?.ok || !account) return { state: "idle" as RowState, value: status.settings.userId ? `저장한 아이디 '${status.settings.userId}' · 회원사 연결을 확인한 뒤 봐요.` : "회원사 연결을 확인한 뒤 봐요." };
    if (!account.ok) return { state: "fail" as RowState, value: account.message };
    // 저장한 아이디 그대로가 아니면(대소문자·시험 서버 계정·목록을 못 읽음) 노란색으로 알려 줌
    return { state: (account.how === "exact" ? "ok" : "warn") as RowState, value: account.message };
  })();
  // 운영 서버에 저장한 아이디가 없으면 그 서버에 있는 계정을 골라 저장할 수 있게(5개까지)
  const accountChoices = status.account && !status.account.ok && status.accounts ? status.accounts.slice(0, 5) : [];

  const certRow = (() => {
    const cert = status.certificate;
    if (!cert) return { state: "idle" as RowState, value: "회원사 연결을 확인한 뒤 봐요." };
    if (!cert.ok) return { state: "fail" as RowState, value: cert.message };
    const left = cert.expireDate ? daysUntil(cert.expireDate) : null;
    if (left !== null && left <= CERT_WARN_DAYS) return { state: "warn" as RowState, value: `${cert.expireDate}에 만료돼요(${Math.max(left, 0)}일 남음). 새 공동인증서를 등록해 주세요.` };
    return { state: "ok" as RowState, value: cert.message };
  })();

  const balanceRow = (() => {
    if (status.balance === null) return { state: "idle" as RowState, value: "회원사 연결을 확인한 뒤 봐요." };
    const test = status.env === "test";
    // 시험 서버 잔액은 바로빌이 넣어 준 시험용(실제 돈 아님) — 다 쓰면 바로빌 고객센터가 다시 채워 줌
    if (status.balance < LOW_BALANCE) {
      return {
        state: "warn" as RowState,
        value: test
          ? `${won(status.balance)}(시험용) · 시험용 잔액이 적어요. 바로빌 고객센터(1544-8385)에 말하면 다시 채워 줘요.`
          : `${won(status.balance)} · 잔액이 적어요. 세금계산서 한 장에 110원씩 빠지니 '충전하기'로 충전해 주세요.`
      };
    }
    return { state: "ok" as RowState, value: test ? `${won(status.balance)}(시험용 잔액 — 실제 돈이 아니에요)` : won(status.balance) };
  })();

  const ntsRow = status.ntsOption
    ? { state: "ok" as RowState, value: `세금계산서(과세): ${ntsOptionText(status.ntsOption.taxation)} · 계산서(면세): ${ntsOptionText(status.ntsOption.exemption)}` }
    : { state: "idle" as RowState, value: status.connection?.ok ? "전송설정을 읽지 못했어요." : "회원사 연결을 확인한 뒤 봐요." };

  return (
    <section className={`admin-card sa-settings tix-sec tib-card ${summary.blocked ? "is-blocked" : "is-ready"}`} data-sec="barobill">
      <button type="button" className="sa-settings-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="tix-sec-icon" aria-hidden="true"><PlugZap size={20} strokeWidth={2.2} /></span>
        <span>
          <strong><em className="tix-sec-tag">준비</em>바로빌 연결 <em className={`tib-env is-${envTone}`} title={envTone === "live-ok" ? "바로빌 운영 서버에 잘 연결돼 있어요" : undefined}>{status.env === "live" ? "운영" : "시험"}</em></strong>
          <small>{summary.text}</small>
        </span>
        <ChevronDown size={16} className={open ? "sa-rotate" : ""} aria-hidden="true" />
      </button>
      {open && (
        <div className="tib-body">
          <p className={`tib-hint is-${envTone}`}>{envHintText(status, envTone)}</p>

          <ul className="tib-rows" aria-label="바로빌 연결 상태">
            <CheckRow state={status.keyReady ? "ok" : "fail"} label="연동인증키" value={status.keyReady ? "서버에 있어요(값은 화면에 보이지 않아요)." : "서버에 없어요 — 아래 '처음 연결하는 법'을 봐 주세요."} />
            <CheckRow state={connectionRow.state} label="두고홀딩스 회원사 연결" value={connectionRow.value} />
            <CheckRow state={accountRow.state} label="바로빌 아이디" value={accountRow.value}>
              {accountChoices.map((account) => (
                <button key={account.id} type="button" className="outline-button" onClick={() => chooseAccount(account.id)} disabled={saving} title={account.name ? `${account.name} 계정` : undefined}>
                  '{account.id}'로 저장
                </button>
              ))}
            </CheckRow>
            <CheckRow state={certRow.state} label="공동인증서" value={certRow.value}>{pageButton("CERT")}</CheckRow>
            <CheckRow state={balanceRow.state} label="충전 잔액" value={balanceRow.value}>{pageButton("CHRG")}{pageButton("POINT")}</CheckRow>
            <CheckRow state={ntsRow.state} label="국세청 전송설정" value={ntsRow.value}>{pageButton("NTSOPT")}</CheckRow>
          </ul>

          {!status.keyReady && (
            <div className="tib-setup">
              <strong>처음 연결하는 법</strong>
              <ol>
                <li>바로빌 개발자센터(dev.barobill.co.kr) › 파트너 › <b>인증키 및 제휴 정보</b>에서 <b>{status.env === "live" ? "운영용" : "테스트용"} 연동인증키</b>를 확인해요.</li>
                <li>Vercel › doogofood 프로젝트 › Settings › <b>Environment Variables</b>에 <code>BAROBILL_ENV</code> = <code>{status.env}</code>, <code>BAROBILL_CERT_KEY</code> = 그 키를 넣어요(Production·Preview 모두). 키는 채팅·이 화면에 붙여 넣지 마세요.</li>
                <li>다시 배포하면 이 칸에서 연결·공동인증서·잔액을 확인해요. 그다음 아래에 바로빌 아이디를 넣고 <b>공동인증서 등록</b>을 눌러 인증서를 올려요.</li>
              </ol>
            </div>
          )}

          <form className="tib-form" onSubmit={(event) => void save(event)}>
            <div className="sa-form-grid">
              <label>
                <span>바로빌 아이디<b aria-hidden="true"> *</b></span>
                <input value={draft.userId} onChange={(event) => setDraft({ ...draft, userId: event.target.value })} placeholder="두고홀딩스 바로빌 로그인 아이디" autoComplete="off" autoCapitalize="off" spellCheck={false} />
                <small>운영 바로빌(barobill.co.kr) 로그인 아이디 · 시험 서버는 계정이 따로라 시험 서버 계정을 저절로 찾아 써요 · 비밀번호는 넣지 않아요.</small>
              </label>
              <label>
                <span>담당자명</span>
                <input value={draft.contactName} onChange={(event) => setDraft({ ...draft, contactName: event.target.value })} placeholder="비우면 대표자 성명" />
              </label>
              <label>
                <span>담당자 전화</span>
                <input value={draft.contactPhone} onChange={(event) => setDraft({ ...draft, contactPhone: event.target.value })} placeholder="02-000-0000" inputMode="tel" />
              </label>
              <label>
                <span>시험 발행 받는 메일</span>
                <input type="email" value={draft.testEmail} onChange={(event) => setDraft({ ...draft, testEmail: event.target.value })} placeholder="비우면 공급자 정보 이메일" />
                <small>시험 서버도 받는 사람에게 메일을 보내서, 시험 발행 메일은 거래처 대신 여기로 보내요.</small>
              </label>
            </div>
            <div className="tib-foot">
              <button type="submit" className="primary-action" disabled={saving}>{saving ? <Loader2 size={15} className="tix-spin" aria-hidden="true" /> : null}설정 저장</button>
              <button type="button" className="outline-button" onClick={() => void recheck()} disabled={checking}>
                <RefreshCw size={14} className={checking ? "tix-spin" : ""} aria-hidden="true" />연결 다시 확인
              </button>
              {pageButton("TI_SALESBOX")}
              {status.checkedAt && <small>마지막 확인 {timeText(status.checkedAt)}</small>}
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
