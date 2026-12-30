// 셀러 회원(관리자 메뉴 운영 > '셀러 회원', /admin/members — 2026-12-19 관리자 요청 "위탁셀러가 로그인하니까 마스터 대시보드에서
// 위탁셀러 관리하는 회원 메뉴를 따로 · 1초 회원가입을 해야 프로그램을 쓰게 · 나중에 카카오 친구 수를 늘리고 가입한 DB를 홍보에 쓰려고",
// 2026-12-20 "카카오 대신 일반 회원가입 — 아이디·비밀번호 / 이메일 / 성함 / 핸드폰 번호"):
// ① 공개 화면 잠금(가격·백과사전·입점 신청·키워드 분석은 회원만) ② 회원 목록(검색·상태 탭·이용 막기/풀기·메모 · 아이디 가입 회원은
// 비밀번호 초기화 — 아래 ⑩) ③ 마케팅 수신 동의 회원 엑셀 ④ 최근 7일 셀러들이 많이 본 키워드 ⑤ 카카오 1초 로그인 연결(같은 날 두 번째 요청 —
// 로그인 창 맨 위 '카카오 1초 로그인 / 회원가입' 버튼이 이 키로 작동, 키 전에는 누르면 '준비 중' 안내)
// ⑥ 두고푸드 카카오톡 채널 친구(같은 날 다음 요청 "1초 회원가입을 하는 순간 두고푸드 카카오 채널 친구가 자동으로" — 숫자 카드·'채널 친구' 탭 ·
// 카카오 칸의 채널 웹훅 주소·마지막 알림 · '채널 친구 다시 확인')
// ⑦ 연결 해제 웹훅 주소·마지막 알림 · 채널 관계를 한 명도 못 읽었으면 '앱에 채널 연결부터' 경고(2026-12-21 "카카오 1초 회원가입은 최대한 여기서 마무리").
// ⑧ 가입 지역(2026-12-21 "IP 추적 기능을 넣어서, 어느 지역에 가입했는지 볼 수 있게"): 회원 줄 '가입 지역' 칸(IP로 짐작한 시·도·시군구 · 가입 IP ·
// 최근 접속이 다르면 그 지역 · 같은 IP로 가입한 회원 수 → 누르면 그 IP로 찾기) + 목록 위 지역별 회원 수(시·도 칩 → 누르면 그 지역 회원).
// ⑨ 카카오 아이콘 · 가입 방법 나누기(2026-12-24 "카카오로 가입하면 카카오 아이콘으로 · 카카오 로그인과 일반 회원을 분류할 수 있는 장치"):
// 카카오 회원 줄은 '카카오' 글자 대신 카카오톡 아이콘(관리자가 준 그림 `public/assets/brand/kakaotalk-icon.webp`) · 목록 위 '가입 방법'
// 전체 · 카카오 · 아이디(상태 탭·찾기와 함께 걸림 — 서버 `provider`, 숫자는 지금 상태 탭 안에서 셈).
// ⑩ 비밀번호 초기화(2026-12-24 "비밀번호 초기화 하는것도 있어야 할 것 같고" → 같은 날 두 번째 "임시 비밀번호를 누르면 그 메일로 전송 ·
// 마스터에서 쉽게 초기화 · 나온 임시 비밀번호를 CS에게 복붙 · 위탁셀러는 첫 로그인 때 새 비밀번호 팝업"): 아이디 회원 줄 '비밀번호 초기화' →
// 확인 창(누구인지·무엇이 바뀌는지) → 새 임시 비밀번호(이 창에서 한 번만 보임 · 복사) + 가입한 이메일로 보낸 결과 + CS 안내 문구(복사).
// 회원이 임시 비밀번호로 로그인하면 닫을 수 없는 '새 비밀번호를 정해 주세요' 창(SellerAuth.tsx `SellerTempPasswordGate`) — 그 전까지 줄에
// '임시 비밀번호 · 변경 전' 칩. 회원 스스로는 로그인 창 '아이디·비밀번호 찾기'(재설정 메일).
// ⑪ 회원 목록 다시 설계(같은 날 두 번째 "삐뚤빼뚤"): 넓은 PC는 머리 줄 + 표처럼 같은 칸(회원 · 연락처 · 가입 · 활동 · 가입 지역 · 관리),
// 좁으면 카드(이름 · 버튼 / 칸 4개). 버튼은 모든 줄이 3자리(메모 · 이용 막기/풀기 · 비밀번호 초기화) — 쓸 수 없는 자리는 회색 글자로 비워 둠.
// 서버 API: /api/seller-auth/admin/members · /admin/members/:id · /admin/members/:id/temp-password ·
// /admin/export · /admin/settings · /admin/channel-refresh(관리자만).
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { AlertTriangle, Ban, BellRing, CheckCircle2, ClipboardCopy, Download, ExternalLink, Globe2, KeyRound, Lock, MailCheck, MailWarning, MailX, MapPin, MessageCircle, Pencil, RefreshCw, Search, ShieldCheck, Undo2, UserRound, Users } from "lucide-react";
import { toast } from "sonner";
import {
  SELLER_MEMBER_STATUS_LABELS,
  type SellerAdminListView,
  type SellerAdminMember,
  type SellerChannelRefreshView,
  type SellerGateSettings,
  type SellerProviderFilter
} from "@repo/shared/keyword-analysis";
import type { SellerGeoSummary, SellerGeoView, SellerMemberGeo } from "@repo/shared/seller-geo";
import type { SellerTempMailStatus, SellerTempPasswordView } from "@repo/shared/seller-account";
import { apiFetch } from "@/lib/api";
import { sellerOpenHref } from "@/lib/seller-session";
import { Icon3D } from "@/components/icon3d/Icon3D";
import { ListPager } from "@/components/list-paging";
import { AdminSheetModal } from "./admin-sheet-modal";
import "./seller-members-admin.css";

type Filter = "all" | "active" | "pending" | "marketing" | "channel" | "blocked" | "withdrawn";
const FILTERS: Array<{ key: Filter; label: string; count: keyof SellerAdminListView["counts"] }> = [
  { key: "all", label: "전체", count: "all" },
  { key: "active", label: "이용 중", count: "active" },
  { key: "pending", label: "가입 마무리 전", count: "pending" },
  { key: "marketing", label: "마케팅 동의", count: "marketing" },
  { key: "channel", label: "채널 친구", count: "channel" },
  { key: "blocked", label: "이용 막음", count: "blocked" },
  { key: "withdrawn", label: "탈퇴", count: "withdrawn" }
];
const PAGE_SIZE = 20;
// 가입 방법 나누기(2026-12-24) — 카카오 1초 가입 / 아이디·비밀번호 가입
const PROVIDERS: Array<{ key: SellerProviderFilter; label: string; title: string }> = [
  { key: "all", label: "전체", title: "가입 방법 상관없이 모두" },
  { key: "kakao", label: "카카오", title: "카카오 1초 가입 회원만" },
  { key: "local", label: "아이디", title: "아이디·비밀번호로 가입한 회원만" }
];

// 카카오톡 아이콘(관리자가 준 그림을 72px로 줄인 것 — 1.3KB)
function KakaoTalkIcon({ size = 18, className = "" }: { size?: number; className?: string }) {
  return <img className={`smb-kakao-icon${className ? ` ${className}` : ""}`} src="/assets/brand/kakaotalk-icon.webp" width={size} height={size} alt="" aria-hidden="true" draggable={false} decoding="async" />;
}

async function readData<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => ({ ok: false }))) as { ok: boolean; data: T; error?: { message?: string } };
  if (!response.ok || !payload.ok) throw new Error(payload.error?.message || "요청을 처리하지 못했습니다.");
  return payload.data;
}

const count = (value: number) => value.toLocaleString("ko-KR");
function dateText(value: string | null, withTime = false) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 10);
  const day = `${date.getFullYear()}.${date.getMonth() + 1}.${date.getDate()}`;
  return withTime ? `${day} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}` : day;
}
// 웹훅 마지막 알림: "12월 21일 10:12"
function shortTime(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getMonth() + 1}월 ${date.getDate()}일 ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}
const genderText = (value: string | null) => (value === "female" ? "여성" : value === "male" ? "남성" : null);
// 카카오 연령대 "20~29" → "20대", "15~19" → "10대"
function ageText(value: string | null) {
  const start = Number(String(value ?? "").split("~")[0]);
  if (!Number.isFinite(start) || start <= 0) return null;
  return `${Math.floor(start / 10) * 10}대`;
}
// 연결 해제 웹훅 마지막 알림을 어떻게 처리했는지
const UNLINK_RESULT_TEXT: Record<string, string> = {
  withdrawn: "카카오에서 끊긴 것을 확인하고 탈퇴 처리",
  linked: "카카오에서는 아직 연결됨(웹훅 테스트 등) · 그대로 둠",
  "no-member": "두고푸드 회원이 아님 · 바꾼 것 없음",
  unverified: "카카오에 확인하지 못해 로그인만 끝냄"
};
const CHANNEL_TEXT: Record<string, { label: string; tone: string }> = {
  ADDED: { label: "채널 친구", tone: "good" },
  BLOCKED: { label: "채널 차단", tone: "bad" },
  NONE: { label: "채널 친구 아님", tone: "mute" }
};

async function copy(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${label}을(를) 복사했어요.`);
  } catch {
    window.prompt(`${label} — 길게 눌러 복사해 주세요.`, text);
  }
}

function filenameOf(response: Response, fallback: string) {
  const header = response.headers.get("Content-Disposition") ?? "";
  const match = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (!match) return fallback;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return fallback;
  }
}

function GateSwitch({ checked, busy, title, description, onChange }: { checked: boolean; busy: boolean; title: string; description: string; onChange: (value: boolean) => void }) {
  return (
    <label className={`smb-switch${checked ? " is-on" : ""}`}>
      <span className="smb-switch-copy"><b>{title}</b><small>{description}</small></span>
      <input type="checkbox" role="switch" checked={checked} disabled={busy} onChange={(event) => onChange(event.target.checked)} />
      <span className="smb-switch-track" aria-hidden="true"><span /></span>
    </label>
  );
}

// 비밀번호 초기화 결과 — 가입한 이메일로 보냈는지(서버 `SellerTempMailStatus`, 보내지 못해도 비밀번호는 이미 바뀜)
type MailTone = "good" | "warn" | "bad";
// "가입한 이메일(sun@example.com)로" — 주소 끝 글자와 상관없이 '로'가 맞게
const mailTo = (email: string) => (email ? `가입한 이메일(${email})` : "가입한 이메일");
const MAIL_RESULT: Record<SellerTempMailStatus, { tone: MailTone; text: (email: string) => string }> = {
  sent: { tone: "good", text: (email) => `${mailTo(email)}로 임시 비밀번호를 보냈어요. 메일이 안 보이면 스팸함도 확인해 달라고 알려 주세요.` },
  "no-email": { tone: "warn", text: () => "가입한 이메일이 없어 메일은 보내지 않았어요. 아래 안내 문구를 복사해 회원에게 직접 전해 주세요." },
  unconfigured: { tone: "warn", text: () => "메일 보내기 설정(RESEND_API_KEY 또는 SMTP_USER·SMTP_PASS)이 없어 메일은 보내지 않았어요. 아래 안내 문구를 복사해 직접 전해 주세요." },
  blocked: { tone: "warn", text: () => "이용이 막힌 회원이라 메일은 보내지 않았어요. '이용 풀기'를 한 뒤 아래 안내 문구를 전해 주세요." },
  limited: { tone: "warn", text: () => "이 회원에게 1시간 동안 보낼 수 있는 메일(3통)을 다 써서 메일은 보내지 않았어요. 아래 안내 문구를 복사해 직접 전해 주세요." },
  failed: { tone: "bad", text: (email) => `${mailTo(email)}로 메일을 보내지 못했어요. 아래 안내 문구를 복사해 직접 전해 주세요.` }
};
const MAIL_ICONS: Record<MailTone, typeof MailCheck> = { good: MailCheck, warn: MailWarning, bad: MailX };

// CS가 카카오톡·문자에 그대로 붙여 넣는 안내 문구(로그인 창이 바로 열리는 주소 — 공개 화면 SellerAuthHost가 #seller-open=login을 읽음)
const SITE_ORIGIN = "https://doogofood.site";
function csMessage(view: SellerTempPasswordView) {
  return [
    "[두고푸드 DB센터] 임시 비밀번호 안내",
    `아이디: ${view.username}`,
    `임시 비밀번호: ${view.password}`,
    "",
    "두고푸드 DB센터(doogofood.site)에서 위 아이디와 임시 비밀번호로 로그인해 주세요.",
    `바로 가기: ${SITE_ORIGIN}${sellerOpenHref("login")}`,
    "로그인하면 새 비밀번호를 정하는 창이 떠요. 새 비밀번호로 바꾼 뒤부터는 그 비밀번호로 로그인하시면 돼요.",
    "임시 비밀번호는 다른 사람에게 알려 주지 마세요."
  ].join("\n");
}

// 비밀번호 초기화 창(2026-12-24 두 번째 요청): ① 확인 — 누구인지 · 무엇이 바뀌는지(지금 비밀번호·로그인 끝 · 메일 · 첫 로그인 새 비밀번호 창)
// ② 결과 — 임시 비밀번호(이 창에서 한 번만 보임 — 서버는 암호화한 값만 저장) · 메일 결과 · CS 안내 문구. 페이지가 들고 있어 목록을 새로 읽어도 그대로
function SellerResetModal({ member, onClose, onDone }: { member: SellerAdminMember; onClose: () => void; onDone: (memberId: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SellerTempPasswordView | null>(null);
  const copyRef = useRef<HTMLButtonElement>(null);
  const title = member.name || member.nickname || "이름 없음";
  const email = member.email?.trim() ?? "";
  const blocked = member.status === "blocked";
  const willMail = Boolean(email) && !blocked;
  useEffect(() => { if (result) copyRef.current?.focus(); }, [result]);
  const close = () => { if (!busy) onClose(); };
  const reset = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const data = await readData<SellerTempPasswordView>(await apiFetch(`/seller-auth/admin/members/${encodeURIComponent(member.id)}/temp-password`, { method: "POST", cache: "no-store", silent: true }));
      setResult(data);
      onDone(member.id);
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "비밀번호를 초기화하지 못했어요.");
    } finally {
      setBusy(false);
    }
  };

  if (result) {
    const mail = result.mail && MAIL_RESULT[result.mail.status];
    const MailIcon = mail ? MAIL_ICONS[mail.tone] : null;
    const message = csMessage(result);
    return (
      <AdminSheetModal
        kicker="비밀번호 초기화 완료"
        title="임시 비밀번호를 만들었어요"
        className="smb-reset-modal"
        onClose={onClose}
        footer={<button type="button" className="primary-action" onClick={onClose}>확인했어요</button>}
      >
        <div className="smb-temp-card">
          <div className="smb-temp-line">
            <span>아이디</span>
            <code>{result.username}</code>
            <button type="button" className="smb-mini" aria-label="아이디 복사" onClick={() => void copy(result.username, "아이디")}><ClipboardCopy size={13} aria-hidden="true" /> 복사</button>
          </div>
          <div className="smb-temp-line is-password">
            <span>임시 비밀번호</span>
            <code>{result.password}</code>
            <button ref={copyRef} type="button" className="smb-mini" aria-label="임시 비밀번호 복사" onClick={() => void copy(result.password, "임시 비밀번호")}><ClipboardCopy size={13} aria-hidden="true" /> 복사</button>
          </div>
        </div>
        {mail && MailIcon && (
          <p className={`smb-mail-result is-${mail.tone}`} role="status">
            <MailIcon size={16} aria-hidden="true" />
            <span>{mail.text(result.mail.email ?? "")}</span>
          </p>
        )}
        <section className="smb-cs" aria-label="CS 안내 문구">
          <div className="smb-cs-head"><b>CS 안내 문구</b><small>카카오톡·문자에 그대로 붙여 넣으세요</small></div>
          <pre className="smb-cs-text">{message}</pre>
          <button type="button" className="smb-mini" onClick={() => void copy(message, "안내 문구")}><ClipboardCopy size={13} aria-hidden="true" /> 안내 문구 복사</button>
        </section>
        <p className="smb-reset-note"><AlertTriangle size={14} aria-hidden="true" /> 이 창을 닫으면 임시 비밀번호를 다시 볼 수 없어요. 잃어버리면 '비밀번호 초기화'를 한 번 더 하면 돼요(새 임시 비밀번호).</p>
      </AdminSheetModal>
    );
  }

  const mailLine = blocked
    ? "이용이 막힌 회원이라 메일은 보내지 않아요. 메일로 보내려면 먼저 '이용 풀기'를 해 주세요."
    : email ? `${mailTo(email)}로 임시 비밀번호를 보내요.` : "가입한 이메일이 없어 메일은 보내지 않아요. 다음 화면의 안내 문구를 복사해 직접 전해 주세요.";
  return (
    <AdminSheetModal
      kicker="비밀번호 초기화"
      title={`${title} 회원 비밀번호를 초기화할까요?`}
      className="smb-reset-modal"
      onClose={close}
      footer={(
        <>
          <button type="button" className="outline-button" onClick={close} disabled={busy}>취소</button>
          <button type="button" className="primary-action" onClick={() => void reset()} disabled={busy}>
            <KeyRound size={15} aria-hidden="true" /> {busy ? "초기화하는 중…" : willMail ? "초기화하고 메일 보내기" : "초기화하기"}
          </button>
        </>
      )}
    >
      <div className="smb-reset-who">
        <span className="smb-avatar" aria-hidden="true">{title.slice(0, 1)}</span>
        <div>
          <b>{`${title} 회원`}</b>
          <dl>
            <div><dt>아이디</dt><dd><code>{member.username ?? "-"}</code></dd></div>
            <div><dt>이메일</dt><dd>{email || <span className="smb-reset-mute">가입한 이메일 없음</span>}</dd></div>
            <div><dt>상태</dt><dd>{SELLER_MEMBER_STATUS_LABELS[member.status]}</dd></div>
          </dl>
        </div>
      </div>
      <ul className="smb-reset-steps">
        <li><KeyRound size={16} aria-hidden="true" /><span>새 임시 비밀번호(10자리)를 만들어요. 지금 비밀번호는 바로 못 쓰고, 로그인된 기기도 모두 로그아웃돼요.</span></li>
        <li className={willMail ? "" : "is-warn"}>{willMail ? <MailCheck size={16} aria-hidden="true" /> : <MailWarning size={16} aria-hidden="true" />}<span>{mailLine}</span></li>
        <li><ShieldCheck size={16} aria-hidden="true" /><span>회원이 임시 비밀번호로 로그인하면 새 비밀번호를 정하는 창이 떠요. 새 비밀번호로 바꿀 때까지 그 창은 닫히지 않아요.</span></li>
      </ul>
    </AdminSheetModal>
  );
}

// 칸에 마우스를 올리면 Vercel이 준 값 그대로(나라·지역 번호·영어 도시 이름·시각)
function geoTitle(entry: SellerGeoView, kind: string) {
  return [`${kind} ${dateText(entry.at, true)}`, [entry.country, entry.region, entry.city].filter(Boolean).join(" · ") || "위치 머리글 없음", entry.ip ? `IP ${entry.ip}` : ""].filter(Boolean).join("\n");
}

// 회원 줄 '가입 지역' 칸: 가입 때 IP로 짐작한 지역 · 가입 IP · 최근 접속이 다른 곳이면 그 지역 · 같은 IP로 가입한 회원 수
function GeoFact({ geo, withdrawn, onFind }: { geo: SellerMemberGeo | undefined; withdrawn: boolean; onFind: (query: string) => void }) {
  const signup = geo?.signup ?? null;
  const last = geo?.last ?? null;
  const lastDiffers = Boolean(last && (!signup || last.label !== signup.label || last.ip !== signup.ip));
  return (
    <div className="smb-geo">
      <dt>가입 지역</dt>
      <dd>
        {signup ? (
          <>
            <span className={`smb-geo-place${signup.domestic ? "" : " is-abroad"}`} title={geoTitle(signup, "가입")}>
              {signup.domestic ? <MapPin size={13} aria-hidden="true" /> : <Globe2 size={13} aria-hidden="true" />}
              <b>{signup.label}</b>
            </span>
            {signup.ip && <span className="smb-geo-ip">IP {signup.ip}</span>}
          </>
        ) : (
          <span className="is-mute">{withdrawn ? "탈퇴(기록 지움)" : last ? "가입 기록 없음" : "기록 없음"}</span>
        )}
        {last && lastDiffers && (
          <>
            <span className="smb-geo-last" title={geoTitle(last, "최근 접속")}>최근 접속 <b>{last.label}</b></span>
            {last.ip && last.ip !== signup?.ip && <span className="smb-geo-ip">IP {last.ip}</span>}
          </>
        )}
        {!signup && !last && !withdrawn && <small className="smb-geo-note">이 기능 전 가입 · 다음 로그인부터 보여요</small>}
        {signup?.ip && geo && geo.sameIp > 0 && (
          <button type="button" className="smb-chip is-warn smb-geo-same" onClick={() => onFind(signup.ip ?? "")} title={`가입 IP ${signup.ip}로 가입·접속한 회원 찾기`}>
            <Users size={12} aria-hidden="true" /> 같은 IP 가입 {count(geo.sameIp + 1)}명
          </button>
        )}
      </dd>
    </div>
  );
}

// 목록 위 '가입 지역' 줄: 시·도(해외는 나라)별 회원 수 — 시·도 칩을 누르면 그 지역에서 가입한 회원만
const GEO_SUMMARY_LIMIT = 10;
function GeoSummary({ geo, active, onFind }: { geo: SellerGeoSummary; active: string; onFind: (query: string) => void }) {
  const shown = geo.items.slice(0, GEO_SUMMARY_LIMIT);
  const more = geo.items.slice(GEO_SUMMARY_LIMIT).reduce((sum, item) => sum + item.count, 0);
  const known = geo.items.reduce((sum, item) => sum + item.count, 0);
  return (
    <div className="smb-geo-summary">
      <div className="smb-geo-summary-head">
        <span><MapPin size={14} aria-hidden="true" /> 가입 지역</span>
        <small>{known > 0 ? `기록 있는 회원 ${count(known)}명` : "아직 가입 지역 기록이 없어요"}</small>
      </div>
      <ul aria-label="가입 지역별 회원 수">
        {shown.map((item) => {
          const domestic = item.key.startsWith("KR-");
          const on = domestic && active === item.label;
          return (
            <li key={item.key}>
              {domestic ? (
                <button type="button" className={on ? "is-on" : ""} aria-pressed={on} onClick={() => onFind(on ? "" : item.label)} title={on ? "찾기 풀기" : `${item.label}에서 가입한 회원만 보기`}>
                  <b>{item.label}</b> {count(item.count)}명
                </button>
              ) : (
                <span className={item.key === "KR" ? "" : "is-abroad"}><b>{item.label}</b> {count(item.count)}명</span>
              )}
            </li>
          );
        })}
        {more > 0 && <li><span><b>그 밖</b> {count(more)}명</span></li>}
        {geo.unknown > 0 && <li><span className="is-unknown"><b>기록 없음</b> {count(geo.unknown)}명</span></li>}
      </ul>
      <small className="smb-geo-help">가입할 때 접속한 IP로 짐작한 지역이에요. 휴대폰 데이터·회사망·VPN은 실제 위치와 다를 수 있어요(통신사 장비가 있는 서울·경기로 나오는 일이 많아요). 이 기능 전에 가입한 회원은 '기록 없음'이에요.</small>
    </div>
  );
}

// 회원 한 줄(2026-12-24 두 번째 "삐뚤빼뚤 — 다시 설계"): 이름 칸 · 칸 4개(연락처 · 가입 · 활동 · 가입 지역) · 버튼 3자리.
// 버튼 자리는 모든 줄이 같고(쓸 수 없는 자리는 회색 글자), 비밀번호 초기화는 페이지의 창(SellerResetModal)으로 엶
function MemberRow({ member, onChanged, onFind, onReset }: {
  member: SellerAdminMember;
  onChanged: (member: SellerAdminMember) => void;
  onFind: (query: string) => void;
  onReset: (member: SellerAdminMember) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [memo, setMemo] = useState(member.memo ?? "");
  const [busy, setBusy] = useState(false);
  const local = member.provider === "local";
  const withdrawn = member.status === "withdrawn";
  useEffect(() => { setMemo(member.memo ?? ""); }, [member.memo]);
  const save = async (body: { status?: "active" | "blocked"; memo?: string | null }, done: string) => {
    setBusy(true);
    try {
      const data = await readData<{ member: SellerAdminMember }>(await apiFetch(`/seller-auth/admin/members/${encodeURIComponent(member.id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      }));
      onChanged(data.member);
      toast.success(done);
      setEditing(false);
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "저장하지 못했습니다.");
    } finally {
      setBusy(false);
    }
  };
  const title = member.name || member.nickname || "이름 없음";
  const block = () => {
    if (!window.confirm(`'${title === "이름 없음" ? "이 회원" : title}'의 이용을 막을까요? 바로 로그아웃되고 다시 로그인할 수 없어요(가격·키워드 분석도 못 봐요).`)) return;
    void save({ status: "blocked" }, "이용을 막았어요.");
  };
  const closeMemo = () => {
    setEditing(false);
    setMemo(member.memo ?? "");
  };
  const gender = genderText(member.gender);
  const age = ageText(member.ageRange);
  const channel = member.channelRelation ? CHANNEL_TEXT[member.channelRelation] : null;
  return (
    <li className={`smb-member is-${member.status}${member.consented ? "" : " is-pending"}${local ? " is-local" : " is-kakao"}`}>
      <div className="smb-member-main">
        <span className="smb-avatar" aria-hidden="true">{title.slice(0, 1)}</span>
        <div className="smb-member-name">
          <b>{title}{member.name && member.nickname && member.name !== member.nickname ? <small> · {member.nickname}</small> : null}</b>
          <span className="smb-chips">
            <em className={`smb-chip is-status-${member.status}`}>{SELLER_MEMBER_STATUS_LABELS[member.status]}</em>
            {local
              ? <em className="smb-chip is-local">아이디 {member.username ?? "-"}</em>
              : <em className="smb-provider-badge is-kakao" title="카카오 1초 가입 회원"><KakaoTalkIcon size={20} /><span className="sr-only">카카오 가입</span></em>}
            {member.status === "active" && !member.consented && <em className="smb-chip is-warn">가입 마무리 전</em>}
            {local && member.tempPassword && !withdrawn && <em className="smb-chip is-temp" title="관리자가 초기화한 임시 비밀번호로 아직 새 비밀번호를 정하지 않았어요">임시 비밀번호 · 변경 전</em>}
            {member.marketingAgreed && <em className="smb-chip is-good">마케팅 동의{member.marketingAgreedAt ? ` ${dateText(member.marketingAgreedAt)}` : ""}</em>}
            {channel && <em className={`smb-chip is-${channel.tone}`}>{channel.label}</em>}
          </span>
        </div>
      </div>
      {/* 칸 4개는 모든 줄이 같은 틀(넓은 PC는 목록 위 머리 줄과 같은 자리) */}
      <dl className="smb-member-facts">
        <div><dt>연락처</dt><dd>{member.phone || member.email ? <>{member.phone && <span>{member.phone}</span>}{member.email && <span>{member.email}</span>}</> : <span className="is-mute">동의 받은 연락처 없음</span>}</dd></div>
        <div>
          <dt>가입</dt>
          <dd>
            <span>{local ? "아이디·비밀번호" : "카카오 1초 가입"}</span>
            <span className="is-mute">{dateText(member.createdAt, true)}</span>
            {!local && (gender || age) && <span className="is-mute">{[gender, age].filter(Boolean).join(" · ")}</span>}
          </dd>
        </div>
        <div>
          <dt>활동</dt>
          <dd>
            <span>로그인 {count(member.loginCount)}회</span>
            {member.lastLoginAt && <span className="is-mute">최근 {dateText(member.lastLoginAt, true)}</span>}
            <span>키워드 분석 {count(member.keywordCount)}회</span>
          </dd>
        </div>
        <GeoFact geo={member.geo} withdrawn={withdrawn} onFind={onFind} />
      </dl>
      {member.memo && !editing && <p className="smb-memo"><Pencil size={13} aria-hidden="true" /> {member.memo}</p>}
      {editing && (
        <form className="smb-memo-form" onSubmit={(event) => { event.preventDefault(); void save({ memo: memo.trim() || null }, "메모를 저장했어요."); }}>
          <textarea value={memo} onChange={(event) => setMemo(event.target.value)} maxLength={500} rows={2} placeholder="이 회원 메모(관리자만 봐요) — 예: 스마트스토어 운영, 과일 위주" aria-label={`${title} 메모`} />
          <div>
            <button type="submit" className="primary-action" disabled={busy}>메모 저장</button>
            <button type="button" className="secondary-action" onClick={closeMemo}>취소</button>
          </div>
        </form>
      )}
      {/* 버튼 3자리: 메모 · 이용 막기/풀기 · 비밀번호 초기화(쓸 수 없으면 회색 글자 — 휴대폰은 숨김) */}
      <div className="smb-member-actions">
        <button type="button" className="smb-mini" aria-expanded={editing} onClick={() => (editing ? closeMemo() : setEditing(true))}><Pencil size={13} aria-hidden="true" /> 메모</button>
        {member.status === "active"
          ? <button type="button" className="smb-mini is-danger" disabled={busy} onClick={block}><Ban size={13} aria-hidden="true" /> 이용 막기</button>
          : member.status === "blocked"
            ? <button type="button" className="smb-mini" disabled={busy} onClick={() => void save({ status: "active" }, "다시 쓸 수 있게 풀었어요.")}><Undo2 size={13} aria-hidden="true" /> 이용 풀기</button>
            : <span className="smb-slot-empty" title="탈퇴한 회원은 막거나 풀 수 없어요">탈퇴함</span>}
        {local && !withdrawn
          ? <button type="button" className="smb-mini is-key" disabled={busy} onClick={() => onReset(member)}><KeyRound size={13} aria-hidden="true" /> 비밀번호 초기화</button>
          : <span className="smb-slot-empty" title={local ? "탈퇴하면 비밀번호도 지워져요" : "카카오로 로그인하는 회원이라 비밀번호가 없어요"}>{local ? "비밀번호 지움" : "카카오 로그인 회원"}</span>}
      </div>
    </li>
  );
}

export function SellerMembersAdmin() {
  const [view, setView] = useState<SellerAdminListView | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [provider, setProvider] = useState<SellerProviderFilter>("all");
  const [query, setQuery] = useState("");
  const [input, setInput] = useState("");
  const [page, setPage] = useState(1);
  const [gateBusy, setGateBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  // 비밀번호 초기화 창은 페이지가 들고 있어요(목록을 새로 읽어도 창·임시 비밀번호가 그대로)
  const [resetTarget, setResetTarget] = useState<SellerAdminMember | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ filter, provider, q: query, page: String(page), size: String(PAGE_SIZE) });
      const data = await readData<SellerAdminListView>(await apiFetch(`/seller-auth/admin/members?${params.toString()}`, { silent: true }));
      setView(data);
      setError("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "셀러 회원을 불러오지 못했습니다.");
    } finally {
      setLoading(false);
    }
  }, [filter, provider, query, page]);
  useEffect(() => { void load(); }, [load]);

  const search = (event: FormEvent) => {
    event.preventDefault();
    setPage(1);
    setQuery(input.trim());
  };
  // 같은 IP 가입 칩 · 가입 지역 칩: 그 IP·지역으로 찾기(전체 탭에서, 목록 맨 위로)
  const findBy = (value: string) => {
    setFilter("all");
    setProvider("all");
    setPage(1);
    setInput(value);
    setQuery(value);
    if (!value) return;
    window.setTimeout(() => {
      const title = document.getElementById("smb-list-title");
      if (title && typeof title.scrollIntoView === "function") title.scrollIntoView({ block: "start", behavior: "smooth" });
    }, 0);
  };

  const saveGate = async (patch: Partial<SellerGateSettings>) => {
    if (!view) return;
    // 가격·백과사전·추천 상품·입점 신청 잠금은 회원 표가 있을 때만 실제로 걸려요(서버 sellerAccess — 046 전 DB면 아무도 가입할 수 없어서) — 표가 없으면 켜 두기만 하고 묻지 않음
    if (patch.prices && view.ready && !window.confirm("가격을 로그인한 셀러에게만 보여 줄까요? 로그인하지 않은 사람에게는 공급가·가격변동·엑셀 받기가 '로그인 후'로 바뀌어요.")) return;
    if (patch.encyclopedia && view.ready && !window.confirm("백과사전을 로그인한 셀러에게만 보여 줄까요? 로그인하지 않은 사람에게는 백과사전 대신 '회원만 볼 수 있어요' 안내와 '로그인 / 회원가입' 버튼이 보여요.")) return;
    if (patch.picks && view.ready && !window.confirm("추천 상품(주간 TOP 10)을 로그인한 회원에게만 보여 줄까요? 로그인하지 않은 사람에게는 상품 대신 '회원만 볼 수 있어요' 안내와 '로그인 / 회원가입' 버튼이 보여요.")) return;
    setGateBusy(true);
    try {
      const data = await readData<{ gate: SellerGateSettings }>(await apiFetch("/seller-auth/admin/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch)
      }));
      setView((current) => (current ? { ...current, gate: data.gate } : current));
      const waiting = !view.ready ? " 운영 배포로 셀러 회원 표가 생기면 바로 잠겨요(지금은 모두에게 열려 있음)." : "";
      toast.success(patch.prices !== undefined
        ? (data.gate.prices ? `가격은 로그인한 셀러만 보게 했어요.${waiting}` : "가격을 누구나 볼 수 있게 열었어요.")
        : patch.encyclopedia !== undefined
          ? (data.gate.encyclopedia ? `백과사전은 로그인한 셀러만 보게 했어요.${waiting}` : "백과사전을 누구나 볼 수 있게 열었어요.")
          : patch.picks !== undefined
            ? (data.gate.picks ? `추천 상품(주간 TOP 10)은 로그인한 회원만 보게 했어요.${waiting}` : "추천 상품을 누구나 볼 수 있게 열었어요.")
          : patch.partner !== undefined
            ? (data.gate.partner ? `입점 신청은 회원가입 뒤에 하게 했어요.${waiting}` : "입점 신청을 로그인 없이 할 수 있게 열었어요.")
            : (data.gate.keyword ? "이제 로그인한 셀러만 키워드 분석을 써요." : "키워드 분석을 누구나 쓸 수 있게 열었어요(로그인 없이 하루 10개)."));
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "설정을 저장하지 못했습니다.");
    } finally {
      setGateBusy(false);
    }
  };

  const exportMarketing = async () => {
    setExporting(true);
    try {
      const response = await apiFetch("/seller-auth/admin/export", { silent: true });
      if (!response.ok) await readData(response);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filenameOf(response, `두고푸드_마케팅수신동의_셀러회원_${new Date().toISOString().slice(0, 10)}.xlsx`);
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 2000);
      toast.success("마케팅 수신 동의 회원 엑셀을 받았어요. 개인정보가 든 파일이라 홍보에 쓴 뒤에는 지워 주세요.");
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "엑셀을 만들지 못했습니다.");
    } finally {
      setExporting(false);
    }
  };

  // 카카오 회원의 두고푸드 채널 친구 관계를 어드민 키로 다시 확인(웹훅을 넣기 전에 가입한 회원까지 맞춤)
  const refreshChannel = async () => {
    setRefreshing(true);
    try {
      const data = await readData<SellerChannelRefreshView>(await apiFetch("/seller-auth/admin/channel-refresh", { method: "POST", cache: "no-store" }));
      const unknown = data.unknown > 0 ? ` · 카카오가 알려 주지 않은 회원 ${count(data.unknown)}명(채널 상태 동의 안 함)` : "";
      toast.success(`카카오 회원 ${count(data.members)}명 중 ${count(data.checked)}명을 확인했어요 · 채널 친구 ${count(data.added)}명 · 바뀐 회원 ${count(data.changed)}명${unknown}`);
      void load();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "채널 친구를 다시 확인하지 못했습니다.");
    } finally {
      setRefreshing(false);
    }
  };

  const replaceMember = (next: SellerAdminMember) => {
    setView((current) => (current ? { ...current, members: current.members.map((member) => (member.id === next.id ? next : member)) } : current));
    void load();
  };
  // 초기화가 끝나면 그 줄에 '임시 비밀번호 · 변경 전' 칩을 바로 보이고 목록을 새로 읽어요
  const markTempPassword = (memberId: string) => {
    setView((current) => (current ? { ...current, members: current.members.map((member) => (member.id === memberId ? { ...member, tempPassword: true } : member)) } : current));
    void load();
  };

  const counts = view?.counts;
  const pageCount = view ? Math.max(1, Math.ceil(view.total / PAGE_SIZE)) : 1;
  return (
    <div className="smb-page">
      <div className="admin-page-heading">
        <div>
          <span>SELLER MEMBERS</span>
          <h1>셀러 회원</h1>
          <p>간편 회원가입(아이디·비밀번호)으로 들어온 위탁셀러예요. 가격·키워드 분석·백과사전·입점 신청 잠금과 비밀번호 초기화·마케팅 수신 동의 회원 엑셀을 여기서 관리해요.</p>
        </div>
        <div className="smb-head-actions">
          <button type="button" className="outline-button" onClick={() => void load()} disabled={loading}><RefreshCw size={15} aria-hidden="true" /> {loading ? "불러오는 중…" : "새로 고침"}</button>
          <button type="button" className="primary-action" onClick={() => void exportMarketing()} disabled={exporting || !view?.ready || !counts?.marketing}><Download size={15} aria-hidden="true" /> 마케팅 동의 회원 엑셀{counts ? ` (${count(counts.marketing)})` : ""}</button>
        </div>
      </div>

      {error && <p className="smb-error" role="alert">{error}</p>}
      {view && !view.ready && <p className="smb-warn">셀러 회원 표가 아직 없어요(운영 배포 때 만들어져요). 지금은 잠금 설정만 바꿀 수 있고, 회원가입은 운영 배포 뒤부터 돼요.</p>}

      {counts && (
        <div className="smb-cards">
          <article className="smb-card"><Icon3D name="id-card" tone="teal" size="sm" /><div><span>이용 중 회원</span><b>{count(counts.active)}명</b><small>전체 {count(counts.all)}명 · 오늘 가입 {count(counts.today)}명</small></div></article>
          <article className="smb-card is-kakao"><Icon3D name="loudspeaker" tone="amber" size="sm" /><div><span>카카오톡 채널 친구</span><b>{count(counts.channel)}명</b><small>{counts.kakao > 0 ? `카카오로 가입한 회원 ${count(counts.kakao)}명 중` : "카카오 1초 가입 때 채널 추가에 동의하면 늘어요"}</small></div></article>
          <article className="smb-card is-good"><Icon3D name="e-mail" tone="green" size="sm" /><div><span>마케팅 수신 동의</span><b>{count(counts.marketing)}명</b><small>{counts.active > 0 ? `이용 중 회원의 ${Math.round((counts.marketing / counts.active) * 100)}%` : "홍보 연락처로 쓸 수 있는 회원"}</small></div></article>
          <article className="smb-card is-warn"><Icon3D name="hourglass" tone="amber" size="sm" /><div><span>가입 마무리 전</span><b>{count(counts.pending)}명</b><small>카카오로 로그인만 하고 약관 동의 전</small></div></article>
          <article className="smb-card is-mute"><Icon3D name="cross-mark" tone="slate" size="sm" /><div><span>이용 막음 · 탈퇴</span><b>{count(counts.blocked + counts.withdrawn)}명</b><small>이용 막음 {count(counts.blocked)} · 탈퇴 {count(counts.withdrawn)}</small></div></article>
        </div>
      )}

      {view && (
        <div className="smb-grid">
          <section className="admin-card smb-gate" aria-labelledby="smb-gate-title">
            <div className="card-heading"><div><h2 id="smb-gate-title"><Lock size={16} aria-hidden="true" /> 공개 화면 잠금</h2><p>관리자·공급사 계정으로 들어온 사람은 늘 그대로 봐요.</p></div></div>
            {!view.ready && (
              <p className="smb-gate-wait" role="note">셀러 회원 표가 아직 없어 <b>가격·백과사전·추천 상품·입점 신청은 지금 모두에게 열려 있어요.</b> 운영 배포로 표가 생기면 켜 둔 잠금이 바로 걸려요(키워드 분석은 지금도 관리자·공급사 계정만 써요).</p>
            )}
            <GateSwitch
              checked={view.gate.prices}
              busy={gateBusy}
              title="가격은 로그인한 셀러만"
              description="켜면 로그인하지 않은 사람에게는 공급가·가격변동·옵션 가격·엑셀 받기가 '로그인 후'로 바뀌어요."
              onChange={(value) => void saveGate({ prices: value })}
            />
            <GateSwitch
              checked={view.gate.encyclopedia}
              busy={gateBusy}
              title="백과사전은 로그인한 셀러만"
              description="농축수산·건강식품 백과사전 전체예요. 켜면 로그인하지 않은 사람에게는 '회원만 볼 수 있어요' 안내와 '로그인 / 회원가입' 버튼이 보여요(검색엔진도 백과사전 글을 볼 수 없어요)."
              onChange={(value) => void saveGate({ encyclopedia: value })}
            />
            <GateSwitch
              checked={view.gate.picks}
              busy={gateBusy}
              title="추천 상품(주간 TOP 10)은 로그인한 회원만"
              description="켜면 로그인하지 않은 사람에게는 추천 상품 대신 '회원만 볼 수 있어요' 안내와 '로그인 / 회원가입' 버튼이 보여요(서버가 상품을 보내지 않아요). 카톡 링크 미리보기는 그대로 보여요."
              onChange={(value) => void saveGate({ picks: value })}
            />
            <GateSwitch
              checked={view.gate.partner}
              busy={gateBusy}
              title="입점 신청은 회원가입 뒤에"
              description="켜면 '입점 신청'을 누를 때 회원가입·로그인부터 하고, 마치면 신청서가 바로 열려요. 신청서에 어느 회원(성함·아이디)이 냈는지 남아요."
              onChange={(value) => void saveGate({ partner: value })}
            />
            <GateSwitch
              checked={view.gate.keyword}
              busy={gateBusy}
              title="키워드 분석은 로그인한 셀러만"
              description="켜 두면 회원가입을 해야 키워드 분석을 써요(회원은 하루 검색어 50개). 끄면 로그인 없이도 하루 검색어 10개까지 써요."
              onChange={(value) => void saveGate({ keyword: value })}
            />
          </section>

          <section className="admin-card smb-kakao" aria-labelledby="smb-kakao-title">
            <div className="card-heading">
              <div><h2 id="smb-kakao-title"><MessageCircle size={16} aria-hidden="true" /> 카카오 1초 로그인 연결</h2><p>로그인 창 맨 위 '카카오 1초 로그인 / 회원가입' 버튼이 이 연결로 작동해요. 카카오 디벨로퍼스 앱 키를 Vercel 환경 변수에 넣으면 연결되고, 두고푸드 채널을 대표 채널로 고르면 가입하는 순간 채널 친구가 돼요.</p></div>
              <span className={`smb-state ${view.kakao.ready ? "is-good" : "is-warn"}`}>{view.kakao.ready ? <><CheckCircle2 size={14} aria-hidden="true" /> 연결됨</> : <><KeyRound size={14} aria-hidden="true" /> 키가 없어요</>}</span>
            </div>
            {!view.kakao.ready && view.kakao.missing.length > 0 && (
              <>
                <p className="smb-missing">넣어야 할 환경 변수: {view.kakao.missing.map((name) => <code key={name}>{name}</code>)}</p>
                <p className="smb-kakao-wait">키를 넣기 전에는 카카오 버튼을 누르면 '준비 중' 안내가 나와요. 아이디 로그인·회원가입은 지금도 돼요.</p>
              </>
            )}
            <dl className="smb-kakao-facts">
              <div>
                <dt>Redirect URI</dt>
                <dd>
                  {view.kakao.redirectUri ? <><code>{view.kakao.redirectUri}</code><button type="button" className="smb-mini" onClick={() => void copy(view.kakao.redirectUri ?? "", "Redirect URI")}><ClipboardCopy size={13} aria-hidden="true" /> 복사</button></> : "-"}
                  <small>카카오 디벨로퍼스 › 앱 › 플랫폼 키 › REST API 키 › 리다이렉트 URI에 그대로 넣어 주세요.</small>
                </dd>
              </div>
              <div>
                <dt>가입 때 채널 추가</dt>
                <dd>
                  {view.kakao.channel
                    ? <span className="smb-ok"><CheckCircle2 size={14} aria-hidden="true" /> 두고푸드 채널 <code>{view.kakao.channelId}</code></span>
                    : <span className="is-mute">채널 ID 없음 · KAKAO_CHANNEL_ID(채널 URL pf.kakao.com/ 뒤 _로 시작하는 값)를 넣어 주세요</span>}
                  {view.counts.kakao > 0 && (view.counts.channelKnown ?? 0) === 0 && (
                    <span className="smb-kakao-warn"><AlertTriangle size={13} aria-hidden="true" /> 카카오로 가입한 회원 {count(view.counts.kakao)}명 모두 채널 친구 관계를 읽지 못했어요 · 앱에 두고푸드 채널이 아직 연결되지 않은 것 같아요</span>
                  )}
                  <small>순서: ① 카카오 디벨로퍼스 › 앱 › 카카오톡 채널에서 두고푸드 채널 연결 신청(비즈니스 채널이어야 하고 카카오 심사 3~5일) ② 카카오 로그인 › 동의항목 › 대표 채널을 두고푸드로 · '카카오톡 채널 추가 상태 및 내역' 켜기 → 동의 화면의 '채널 추가'에 동의한 회원은 가입하는 순간 친구가 돼요.</small>
                </dd>
              </div>
              <div>
                <dt>채널 웹훅</dt>
                <dd>
                  {view.kakao.webhookUrl ? <><code>{view.kakao.webhookUrl}</code><button type="button" className="smb-mini" onClick={() => void copy(view.kakao.webhookUrl ?? "", "채널 웹훅 주소")}><ClipboardCopy size={13} aria-hidden="true" /> 복사</button></> : "-"}
                  {view.kakao.webhook && view.kakao.webhook.count > 0
                    ? <span className="smb-webhook-state"><BellRing size={13} aria-hidden="true" /> 마지막 알림 {shortTime(view.kakao.webhook.lastAt)}({view.kakao.webhook.lastEvent === "blocked" ? "차단" : "추가"}) · 추가 {count(view.kakao.webhook.added)} · 차단 {count(view.kakao.webhook.blocked)}</span>
                    : <span className="is-mute">아직 받은 알림이 없어요</span>}
                  <small>카카오 디벨로퍼스 › 앱 › 웹훅 › <b>카카오톡 채널 웹훅</b> 칸에 넣으면(앱에 채널을 연결해야 칸이 열려요), 회원이 나중에 채널을 추가·차단해도 바로 반영돼요(어드민 키가 있어야 받아요). 계정 상태 변경·카카오톡 공유 웹훅 칸에는 넣지 마세요.</small>
                </dd>
              </div>
              <div>
                <dt>연결 해제 웹훅</dt>
                <dd>
                  {view.kakao.unlinkWebhookUrl ? <><code>{view.kakao.unlinkWebhookUrl}</code><button type="button" className="smb-mini" onClick={() => void copy(view.kakao.unlinkWebhookUrl ?? "", "연결 해제 웹훅 주소")}><ClipboardCopy size={13} aria-hidden="true" /> 복사</button></> : "-"}
                  {view.kakao.unlinkWebhook && view.kakao.unlinkWebhook.count > 0
                    ? <span className="smb-webhook-state"><BellRing size={13} aria-hidden="true" /> 마지막 알림 {shortTime(view.kakao.unlinkWebhook.lastAt)} · {UNLINK_RESULT_TEXT[view.kakao.unlinkWebhook.lastResult ?? ""] ?? "받음"} · 탈퇴 처리 {count(view.kakao.unlinkWebhook.withdrawn)}명</span>
                    : <span className="is-mute">아직 받은 알림이 없어요</span>}
                  <small>카카오 디벨로퍼스 › 앱 › 웹훅 › <b>연결 해제 웹훅</b> 칸에 넣으면(메서드 POST), 회원이 카카오에서 두고푸드 연결을 끊거나 카카오계정을 탈퇴할 때 두고푸드에서도 탈퇴 처리돼요. 웹훅 테스트로 보낸 알림은 카카오에 다시 확인해 회원을 바꾸지 않아요.</small>
                </dd>
              </div>
              <div><dt>어드민 키</dt><dd>{view.kakao.adminKey ? <span className="smb-ok"><ShieldCheck size={14} aria-hidden="true" /> 있음 · 채널 웹훅 확인 · 채널 친구 다시 확인 · 탈퇴 때 연결 끊기</span> : <span className="is-mute">없음 · KAKAO_ADMIN_KEY(앱 › 어드민 키의 대표 키)를 넣으면 채널 웹훅을 받고 탈퇴 때 카카오 연결도 끊어요</span>}</dd></div>
            </dl>
            <div className="smb-kakao-actions">
              <button type="button" className="smb-mini" onClick={() => void refreshChannel()} disabled={refreshing || !view.ready || !view.kakao.adminKey || view.counts.kakao === 0} title={view.kakao.adminKey ? undefined : "어드민 키(KAKAO_ADMIN_KEY)를 넣으면 쓸 수 있어요"}>
                <RefreshCw size={14} aria-hidden="true" /> {refreshing ? "확인하는 중…" : "채널 친구 다시 확인"}
              </button>
              <a className="smb-link" href="https://developers.kakao.com/console/app" target="_blank" rel="noopener noreferrer">카카오 디벨로퍼스 열기 <ExternalLink size={13} aria-hidden="true" /></a>
            </div>
          </section>
        </div>
      )}

      {view && (
        <section className="admin-card smb-list" aria-labelledby="smb-list-title">
          <div className="card-heading"><div><h2 id="smb-list-title"><UserRound size={16} aria-hidden="true" /> 회원 목록</h2><p>새로 가입한 순서예요. 아이디 가입 회원은 가입 때 성함·휴대폰 번호·이메일을 받고, 카카오 회원은 카카오에서 동의한 것만 들어와요. 가입 지역은 가입할 때 접속한 IP로 짐작한 곳이에요.</p></div></div>
          <div className="smb-provider-filter" role="group" aria-label="가입 방법">
            <span className="smb-provider-label">가입 방법</span>
            <div className="smb-provider-options">
              {PROVIDERS.map((item) => {
                const on = provider === item.key;
                const number = view.providerCounts?.[item.key];
                return (
                  <button key={item.key} type="button" aria-pressed={on} title={item.title} className={`is-${item.key}${on ? " is-on" : ""}`} onClick={() => { setProvider(item.key); setPage(1); }}>
                    {item.key === "kakao" ? <KakaoTalkIcon size={18} /> : item.key === "local" ? <KeyRound size={15} aria-hidden="true" /> : <Users size={15} aria-hidden="true" />}
                    <span>{item.label}</span>
                    {number !== undefined && <small>{count(number)}</small>}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="smb-toolbar">
            <div className="smb-tabs" role="tablist" aria-label="회원 상태">
              {FILTERS.map((item) => (
                <button key={item.key} type="button" role="tab" aria-selected={filter === item.key} className={filter === item.key ? "is-on" : ""} onClick={() => { setFilter(item.key); setPage(1); }}>
                  {item.label} <small>{count((view.tabCounts ?? view.counts)[item.count])}</small>
                </button>
              ))}
            </div>
            <form className="smb-search" role="search" onSubmit={search}>
              <Search size={15} aria-hidden="true" />
              <input type="search" value={input} onChange={(event) => setInput(event.target.value)} placeholder="성함·아이디·전화·이메일·IP·지역" aria-label="회원 찾기" />
              <button type="submit">찾기</button>
            </form>
          </div>
          {view.geo && (view.geo.items.length > 0 || view.geo.unknown > 0) && <GeoSummary geo={view.geo} active={query} onFind={findBy} />}
          {query && <p className="smb-query">‘{query}’ 찾은 회원 {count(view.total)}명 <button type="button" className="smb-mini" onClick={() => { setQuery(""); setInput(""); setPage(1); }}>찾기 풀기</button></p>}
          {view.members.length === 0 ? (
            <div className="empty-state smb-empty">
              <UserRound size={28} aria-hidden="true" />
              <strong>{view.ready ? (query ? "찾는 회원이 없어요." : provider === "kakao" ? "이 탭에 카카오로 가입한 회원이 없어요." : provider === "local" ? "이 탭에 아이디로 가입한 회원이 없어요." : "아직 이 탭에 회원이 없어요.") : "운영 배포 뒤 가입한 회원이 여기에 보여요."}</strong>
              <span>공개 화면 위 줄 '로그인' › 간편 회원가입이나 키워드 분석·백과사전에서 가입하면 여기에 쌓여요.</span>
            </div>
          ) : (
            <>
              {/* 넓은 PC에서만 보이는 머리 줄 — 아래 회원 줄과 같은 칸 틀 */}
              <div className="smb-members-head" aria-hidden="true">
                <span>회원</span>
                <div className="smb-members-head-facts"><span>연락처</span><span>가입</span><span>활동</span><span>가입 지역</span></div>
                <span>관리</span>
              </div>
              <ul className="smb-members">
                {view.members.map((member) => <MemberRow key={member.id} member={member} onChanged={replaceMember} onFind={findBy} onReset={setResetTarget} />)}
              </ul>
            </>
          )}
          <ListPager paging={{ page: view.page, pageCount, pageSize: PAGE_SIZE, total: view.total, goPage: (next) => setPage(Math.min(pageCount, Math.max(1, next))) }} label="셀러 회원 쪽" unit="명" />
        </section>
      )}

      {view && view.popular.length > 0 && (
        <section className="admin-card smb-popular" aria-labelledby="smb-popular-title">
          <div className="card-heading"><div><h2 id="smb-popular-title">최근 7일 셀러들이 많이 본 키워드</h2><p>회원이 키워드 분석에서 찾아본 검색어예요. 소싱·상품 기획에 참고하세요.</p></div></div>
          <ol>
            {view.popular.map((item, index) => (
              <li key={item.keyword}>
                <span className="smb-rank">{index + 1}</span>
                <a href={`/keyword?q=${encodeURIComponent(item.keyword)}`} target="_blank" rel="noopener noreferrer">{item.keyword}</a>
                <small>{count(item.count)}번</small>
              </li>
            ))}
          </ol>
        </section>
      )}

      {!view && !error && <div className="admin-loading inline"><div className="spinner" /><span>셀러 회원을 불러오는 중…</span></div>}
      {resetTarget && <SellerResetModal key={resetTarget.id} member={resetTarget} onClose={() => setResetTarget(null)} onDone={markTempPassword} />}
    </div>
  );
}
