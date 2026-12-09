"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import {
  RESET_MINUTES,
  assertAdmin,
  bumpSessionVersion,
  cancelEmailVerification,
  checkPassword,
  confirmEmailVerification,
  consumeResetToken,
  getAccount,
  passwordProblem,
  refreshSession,
  removeRecoveryEmail,
  setPassword,
  startEmailVerification,
  saveProfile,
} from "@/lib/auth";
import { maskEmail, normalizePhone, recoveryAddress, sendEmailCodeMail, sendPasswordChangedMail, sendResetMail } from "@/lib/admin-account";
import { mailConfig } from "@/lib/mail";
import { rateLimit } from "@/lib/ratelimit";
import { clean, EMAIL_RE } from "@/lib/forms";
import type { ActionState } from "./actions";

async function clientIp(): Promise<string> {
  const h = await headers();
  return (h.get("x-forwarded-for") || "local").split(",")[0].trim();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* ───────── 로그인 화면 · 비밀번호 찾기 ───────── */

const FORGOT_SENT = "입력하신 정보가 관리자 계정과 맞으면 등록된 이메일로 비밀번호 재설정 링크를 보냈어요. 메일함(스팸함 포함)을 확인해 주세요.";

export async function forgotPasswordAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const ip = await clientIp();
  if (!rateLimit(`forgot:${ip}`, 5, 15 * 60 * 1000)) {
    return { ok: false, message: "요청이 너무 많아요. 15분 뒤 다시 시도해 주세요." };
  }
  const id = clean(fd.get("identifier"), 200).toLowerCase();
  if (!id) return { ok: false, message: "아이디 또는 이메일을 입력해 주세요." };
  if (!mailConfig().smtpReady) {
    return { ok: false, message: "메일 발송이 아직 설정되지 않아 재설정 메일을 보낼 수 없어요. 사이트 관리 담당자에게 문의해 주세요." };
  }
  const acc = await getAccount();
  const { to } = recoveryAddress(acc);
  const matches = id === acc.username.toLowerCase() || (to !== "" && id === to.toLowerCase());
  // 맞든 틀리든 같은 안내·같은 속도로 답해요 (계정 정보가 드러나지 않도록)
  if (matches && rateLimit("forgot:send", 6, 60 * 60 * 1000)) {
    after(async () => {
      try {
        await sendResetMail({ ip, from: "login" });
      } catch (e) {
        console.error("[forgot] reset mail failed", e);
      }
    });
  }
  await sleep(500);
  return { ok: true, message: FORGOT_SENT };
}

export async function resetPasswordAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const ip = await clientIp();
  if (!rateLimit(`reset:${ip}`, 10, 15 * 60 * 1000)) {
    return { ok: false, message: "시도가 너무 많아요. 15분 뒤 다시 시도해 주세요." };
  }
  const token = String(fd.get("token") || "").slice(0, 200);
  const pw = String(fd.get("password") || "").slice(0, 300);
  const confirm = String(fd.get("confirm") || "").slice(0, 300);
  const acc = await getAccount();
  const problem = passwordProblem(pw, confirm, acc.username);
  if (problem) return { ok: false, message: problem };
  if (!(await consumeResetToken(token))) {
    return { ok: false, message: "링크가 만료됐거나 이미 사용됐어요. 비밀번호 찾기를 다시 진행해 주세요." };
  }
  // 세션 버전이 올라가 예전 로그인은 모두 풀려요. (여기서 쿠키를 지우면 화면이 다시 그려져 완료 안내가 사라져요)
  await setPassword(pw);
  after(async () => {
    try {
      await sendPasswordChangedMail({ ip, via: "reset" });
    } catch (e) {
      console.error("[reset] notice mail failed", e);
    }
  });
  return { ok: true, message: "새 비밀번호로 바꿨어요. 이제 새 비밀번호로 로그인해 주세요." };
}

/* ───────── 관리자 · 내 계정 ───────── */

export async function saveProfileAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await assertAdmin();
  const name = clean(fd.get("name"), 40);
  const phone = normalizePhone(clean(fd.get("phone"), 30));
  if (phone === null) return { ok: false, message: "휴대폰 번호 형식을 확인해 주세요. 예) 010-1234-5678" };
  await saveProfile(name, phone);
  revalidatePath("/admin", "layout");
  return { ok: true, message: "저장했어요." };
}

export async function changePasswordAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await assertAdmin();
  const ip = await clientIp();
  if (!rateLimit(`pwchange:${ip}`, 8, 15 * 60 * 1000)) {
    return { ok: false, message: "시도가 너무 많아요. 15분 뒤 다시 시도해 주세요." };
  }
  const current = String(fd.get("current") || "").slice(0, 300);
  const pw = String(fd.get("password") || "").slice(0, 300);
  const confirm = String(fd.get("confirm") || "").slice(0, 300);
  if (!current) return { ok: false, message: "현재 비밀번호를 입력해 주세요." };
  if (!(await checkPassword(current))) {
    await sleep(400);
    return { ok: false, message: "현재 비밀번호가 맞지 않아요." };
  }
  const acc = await getAccount();
  const problem = passwordProblem(pw, confirm, acc.username);
  if (problem) return { ok: false, message: problem };
  if (pw === current) return { ok: false, message: "지금 쓰는 비밀번호와 다른 비밀번호로 정해 주세요." };
  await setPassword(pw);
  await refreshSession();
  after(async () => {
    try {
      await sendPasswordChangedMail({ ip, via: "dashboard" });
    } catch (e) {
      console.error("[pwchange] notice mail failed", e);
    }
  });
  revalidatePath("/admin/account");
  return { ok: true, message: "비밀번호를 바꿨어요. 다른 기기에서는 새 비밀번호로 다시 로그인해야 해요." };
}

export async function sendResetLinkAction(_prev: ActionState): Promise<ActionState> {
  await assertAdmin();
  const ip = await clientIp();
  if (!mailConfig().smtpReady) return { ok: false, message: "메일 발송(SMTP)이 설정되지 않아 보낼 수 없어요." };
  if (!rateLimit(`resetself:${ip}`, 3, 10 * 60 * 1000)) return { ok: false, message: "잠시 뒤 다시 시도해 주세요. (10분에 3번까지)" };
  const { result, to } = await sendResetMail({ ip, from: "dashboard" });
  if (!to) return { ok: false, message: "받을 이메일이 없어요. 먼저 비밀번호 찾기 이메일을 등록해 주세요." };
  if (result.status !== "sent") return { ok: false, message: `메일을 보내지 못했어요. (${result.error || result.status})` };
  return { ok: true, message: `${maskEmail(to)} 으로 재설정 링크를 보냈어요. (${RESET_MINUTES}분 유효)` };
}

export async function logoutOthersAction(_prev: ActionState): Promise<ActionState> {
  await assertAdmin();
  await bumpSessionVersion();
  await refreshSession();
  return { ok: true, message: "다른 기기의 로그인을 모두 해제했어요." };
}

/* ───────── 비밀번호 찾기 이메일 인증 ───────── */

export type EmailState = { ok?: boolean; message?: string; step?: "code" | "done"; to?: string } | null;

export async function sendEmailCodeAction(_prev: EmailState, fd: FormData): Promise<EmailState> {
  await assertAdmin();
  const ip = await clientIp();
  const email = clean(fd.get("email"), 200).toLowerCase();
  if (!EMAIL_RE.test(email)) return { ok: false, message: "이메일 주소를 확인해 주세요." };
  if (!mailConfig().smtpReady) return { ok: false, message: "메일 발송(SMTP)이 설정되지 않아 인증 메일을 보낼 수 없어요." };
  if (!rateLimit(`emailcode:${ip}`, 5, 15 * 60 * 1000)) return { ok: false, message: "인증 메일 요청이 너무 많아요. 15분 뒤 다시 시도해 주세요." };
  const code = await startEmailVerification(email);
  const r = await sendEmailCodeMail(email, code);
  if (r.status !== "sent") {
    await cancelEmailVerification();
    return { ok: false, message: `인증 메일을 보내지 못했어요. (${r.error || r.status})` };
  }
  revalidatePath("/admin/account");
  return { ok: true, step: "code", to: email, message: `${email} 으로 인증번호 6자리를 보냈어요.` };
}

export async function confirmEmailCodeAction(_prev: EmailState, fd: FormData): Promise<EmailState> {
  await assertAdmin();
  const code = clean(fd.get("code"), 10).replace(/\D/g, "");
  if (code.length !== 6) return { ok: false, step: "code", message: "인증번호 6자리를 입력해 주세요." };
  const r = await confirmEmailVerification(code);
  revalidatePath("/admin/account");
  switch (r.result) {
    case "ok":
      return { ok: true, step: "done", message: `${r.email} 을(를) 비밀번호 찾기 이메일로 등록했어요.` };
    case "wrong":
      return { ok: false, step: "code", message: `인증번호가 맞지 않아요. (남은 기회 ${r.left}번)` };
    case "expired":
      return { ok: false, message: "인증 시간이 지났어요. 인증번호를 다시 받아 주세요." };
    case "locked":
      return { ok: false, message: "인증번호를 여러 번 틀렸어요. 인증번호를 다시 받아 주세요." };
    default:
      return { ok: false, message: "먼저 인증번호를 받아 주세요." };
  }
}

export async function cancelEmailCodeAction(): Promise<void> {
  await assertAdmin();
  await cancelEmailVerification();
  revalidatePath("/admin/account");
}

export async function removeRecoveryEmailAction(): Promise<void> {
  await assertAdmin();
  await removeRecoveryEmail();
  revalidatePath("/admin/account");
}
