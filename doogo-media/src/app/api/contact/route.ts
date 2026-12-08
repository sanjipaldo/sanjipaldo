import { after } from "next/server";
import { run } from "@/lib/db";
import { EMAIL_RE, clean, json, limitOrError, looksLikeBot } from "@/lib/forms";
import { notifyInquiry } from "@/lib/notify";
import { CONTACT_CATEGORIES } from "@/lib/inquiry";
import { SPECIAL_CATEGORY } from "@/lib/special";

/** 1:1 문의 유형 + 다해줘! 자사몰! 사연 신청 (사연 신청은 1:1 문의 창에는 보이지 않아요) */
const CATEGORIES: readonly string[] = [...CONTACT_CATEGORIES, SPECIAL_CATEGORY];

export async function POST(req: Request) {
  const limited = limitOrError(req, "contact");
  if (limited) return limited;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return json({ ok: false, error: "요청 형식이 올바르지 않아요." }, 400);
  if (looksLikeBot(body.website, body.startedAt)) return json({ ok: true });

  const name = clean(body.name, 60);
  const email = clean(body.email, 200).toLowerCase();
  const message = clean(body.message, 3000);
  const category = CATEGORIES.includes(String(body.category)) ? String(body.category) : "기타 문의";
  if (!name) return json({ ok: false, error: "담당자 성함을 입력해 주세요." }, 400);
  if (!EMAIL_RE.test(email)) return json({ ok: false, error: "이메일 주소를 확인해 주세요." }, 400);
  if (message.length < 5) return json({ ok: false, error: "문의 내용을 입력해 주세요." }, 400);

  const id = await run(
    `INSERT INTO inquiries (type, brand, name, email, phone, category, message, page) VALUES ('contact', ?, ?, ?, ?, ?, ?, ?)`,
    [clean(body.brand, 120) || null, name, email, clean(body.phone, 40) || null, category, message, clean(body.page, 200) || null],
  );
  after(() => notifyInquiry(id).catch((e) => console.error("[notify:contact]", e)));
  return json({ ok: true, id });
}
