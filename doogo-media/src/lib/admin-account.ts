import "server-only";
import { CODE_MINUTES, RESET_MINUTES, createResetToken, getAccount, type AdminAccount } from "./auth";
import { mailConfig, sendMail, type MailResult } from "./mail";
import { getSettings } from "./settings";
import { buildMail, siteUrl } from "./templates";

/** 비밀번호 찾기 메일을 받을 주소: 인증한 이메일 → 없으면 관리자 알림 주소(ADMIN_NOTIFY_EMAIL 첫 번째) */
export function recoveryAddress(acc: AdminAccount): { to: string; source: "account" | "notify" | null } {
  if (acc.email) return { to: acc.email, source: "account" };
  const n = mailConfig().notify[0];
  return n ? { to: n, source: "notify" } : { to: "", source: null };
}

/** 화면에 보여줄 때: ab****@gmail.com */
export function maskEmail(v: string): string {
  const [id, domain] = v.split("@");
  if (!domain) return v;
  const keep = id.length <= 2 ? id.slice(0, 1) : id.slice(0, 2);
  return `${keep}${"*".repeat(Math.max(2, id.length - keep.length))}@${domain}`;
}

export function nowKo(): string {
  return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "long", timeStyle: "short" }).format(new Date());
}

/** 휴대폰 번호 정리: 010-1234-5678. 비어 있으면 "", 형식이 틀리면 null */
export function normalizePhone(v: string): string | null {
  const d = v.replace(/\D/g, "");
  if (!d) return "";
  if (/^01[016789]\d{7,8}$/.test(d)) return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}`;
  if (/^0\d{8,10}$/.test(d)) {
    if (d.startsWith("02")) return d.length === 9 ? `02-${d.slice(2, 5)}-${d.slice(5)}` : `02-${d.slice(2, 6)}-${d.slice(6)}`;
    return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}`;
  }
  return null;
}

/** 비밀번호 재설정 링크 메일 */
export async function sendResetMail(meta: { ip: string; from: "login" | "dashboard" }): Promise<{ result: MailResult; to: string }> {
  const acc = await getAccount();
  const { to } = recoveryAddress(acc);
  if (!to) return { result: { status: "skipped", error: "받는 주소 없음" }, to: "" };
  const token = await createResetToken();
  const url = `${siteUrl()}/admin/reset?token=${token}`;
  const s = await getSettings();
  const mail = buildMail({
    s,
    heading: "관리자 비밀번호 재설정",
    blocks: [
      { type: "p", text: `${acc.name || "관리자"}님, 비밀번호 재설정을 요청하셨어요.\n아래 버튼을 눌러 새 비밀번호를 정해 주세요.` },
      { type: "button", label: "새 비밀번호 설정하기", url },
      {
        type: "rows",
        rows: [
          ["아이디", acc.username],
          ["요청 시각", nowKo()],
          ["요청한 곳", meta.from === "login" ? "로그인 화면 · 비밀번호 찾기" : "관리자 · 내 계정"],
          ["요청 IP", meta.ip],
        ],
      },
      { type: "note", text: `링크는 ${RESET_MINUTES}분 동안 한 번만 쓸 수 있어요.\n직접 요청하지 않았다면 이 메일은 무시하세요. 비밀번호는 바뀌지 않아요.` },
    ],
  });
  const result = await sendMail({
    to,
    subject: "[두고미디어] 관리자 비밀번호 재설정 안내",
    ...mail,
    logText: mail.text.replace(url, `${siteUrl()}/admin/reset?token=(기록에서 가림)`),
    log: { targetType: "system", targetId: 0, kind: "password_reset" },
  });
  return { result, to };
}

/** 비밀번호가 바뀌었다는 알림 메일 */
export async function sendPasswordChangedMail(meta: { ip: string; via: "dashboard" | "reset" }) {
  const acc = await getAccount();
  const { to } = recoveryAddress(acc);
  if (!to) return;
  const s = await getSettings();
  const mail = buildMail({
    s,
    heading: "관리자 비밀번호가 변경됐어요",
    blocks: [
      { type: "p", text: `${acc.name || "관리자"}님, 두고미디어 관리자 계정의 비밀번호가 방금 변경됐어요.\n다른 기기에 로그인돼 있던 세션은 모두 로그아웃됐어요.` },
      {
        type: "rows",
        rows: [
          ["아이디", acc.username],
          ["변경 시각", nowKo()],
          ["변경 방법", meta.via === "reset" ? "비밀번호 찾기 · 재설정 링크" : "관리자 · 내 계정에서 변경"],
          ["IP", meta.ip],
        ],
      },
      { type: "note", text: "직접 바꾼 게 아니라면 아래 버튼으로 바로 비밀번호를 다시 설정해 주세요." },
      { type: "button", label: "비밀번호 다시 설정하기", url: `${siteUrl()}/admin/forgot` },
    ],
  });
  await sendMail({ to, subject: "[두고미디어] 관리자 비밀번호 변경 알림", ...mail, log: { targetType: "system", targetId: 0, kind: "password_changed" } });
}

/** 비밀번호 찾기 이메일 인증번호 메일 */
export async function sendEmailCodeMail(to: string, code: string): Promise<MailResult> {
  const s = await getSettings();
  const big = `<p style="margin:6px 0 18px"><span style="display:inline-block;padding:14px 22px;border-radius:14px;background:#111111;color:#fff;font-size:30px;font-weight:900;letter-spacing:.32em;font-family:'SF Mono',Menlo,Consolas,monospace">${code}</span></p>`;
  const mail = buildMail({
    s,
    heading: "이메일 인증번호",
    blocks: [
      { type: "p", text: "두고미디어 관리자 계정의 비밀번호 찾기 이메일로 이 주소를 등록하려고 해요.\n아래 인증번호 6자리를 관리자 화면에 입력해 주세요." },
      { type: "html", html: big, text: `인증번호: ${code}` },
      { type: "note", text: `인증번호는 ${CODE_MINUTES}분 동안 쓸 수 있어요.\n직접 요청하지 않았다면 이 메일은 무시하세요.` },
    ],
  });
  return sendMail({
    to,
    subject: "[두고미디어] 비밀번호 찾기 이메일 인증번호",
    ...mail,
    logText: mail.text.replace(`인증번호: ${code}`, "인증번호: (기록에서 가림)"),
    log: { targetType: "system", targetId: 0, kind: "email_verify" },
  });
}
