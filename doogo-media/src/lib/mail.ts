import "server-only";
import nodemailer, { type Transporter } from "nodemailer";
import { run } from "./db";

let transporter: Transporter | null = null;

/** SMTP 비밀번호. Gmail 앱 비밀번호는 "abcd efgh ijkl mnop"처럼 띄어 보여서, 복사할 때 섞인 공백·줄바꿈을 빼요. */
function smtpPass(host: string): string {
  const raw = process.env.SMTP_PASS || "";
  return /(^|\.)gmail\.com$/i.test(host.trim()) ? raw.replace(/\s+/g, "") : raw.trim();
}

export function mailConfig() {
  const host = (process.env.SMTP_HOST || "").trim();
  const user = (process.env.SMTP_USER || "").trim();
  const pass = smtpPass(host);
  const notify = (process.env.ADMIN_NOTIFY_EMAIL || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const from = process.env.MAIL_FROM || (user ? `두고미디어 <${user}>` : "");
  const replyTo = process.env.MAIL_REPLY_TO || notify[0] || "";
  return {
    smtpReady: Boolean(host && user && pass),
    host,
    user,
    from,
    notify,
    replyTo,
  };
}

function getTransporter(): Transporter | null {
  const cfg = mailConfig();
  if (!cfg.smtpReady) return null;
  if (transporter) return transporter;
  const port = Number(process.env.SMTP_PORT || 465);
  transporter = nodemailer.createTransport({
    host: cfg.host,
    port,
    secure: port === 465,
    auth: { user: cfg.user, pass: smtpPass(cfg.host) },
  });
  return transporter;
}

export type MailInput = {
  to: string | string[];
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  attachments?: Array<{ filename: string; content: Buffer; contentType?: string }>;
  log?: { targetType: "inquiry" | "booking" | "system"; targetId: number; kind: string };
  /** 발송 기록에 남길 본문 (재설정 링크·인증번호처럼 기록에 남기면 안 되는 내용을 가릴 때) */
  logText?: string;
};

export type MailResult = { status: "sent" | "failed" | "skipped"; error?: string };

/** 메일 발송 + 발송 기록 저장. SMTP 미설정이면 발송하지 않고 기록만 남겨요. */
export async function sendMail(input: MailInput): Promise<MailResult> {
  const to = Array.isArray(input.to) ? input.to.filter(Boolean) : [input.to].filter(Boolean);
  let result: MailResult;
  if (to.length === 0) {
    result = { status: "skipped", error: "받는 주소 없음" };
  } else {
    const t = getTransporter();
    if (!t) {
      result = { status: "skipped", error: "SMTP 미설정 (기록만 저장)" };
      if (process.env.NODE_ENV !== "production") {
        console.log(`[mail:skipped] to=${to.join(",")} subject=${input.subject}`);
      }
    } else {
      try {
        const cfg = mailConfig();
        await t.sendMail({
          from: cfg.from,
          to: to.join(", "),
          subject: input.subject,
          html: input.html,
          text: input.text,
          replyTo: input.replyTo || cfg.replyTo || undefined,
          attachments: input.attachments,
        });
        result = { status: "sent" };
      } catch (e) {
        result = { status: "failed", error: e instanceof Error ? e.message : String(e) };
        console.error("[mail:failed]", result.error);
      }
    }
  }
  if (input.log) {
    try {
      await run(
        `INSERT INTO messages (target_type, target_id, kind, to_email, subject, body, status, error)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          input.log.targetType,
          input.log.targetId,
          input.log.kind,
          to.join(", "),
          input.subject,
          input.logText ?? input.text,
          result.status,
          result.error || null,
        ],
      );
    } catch (e) {
      console.error("[mail:log-failed]", e);
    }
  }
  return result;
}
