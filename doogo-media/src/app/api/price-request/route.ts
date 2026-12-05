import { after } from "next/server";
import { run } from "@/lib/db";
import { EMAIL_RE, clean, isDate, json, limitOrError, looksLikeBot } from "@/lib/forms";
import { notifyInquiry } from "@/lib/notify";
import { calculateQuote, type QuoteSelection } from "@/lib/pricing";

export async function POST(req: Request) {
  const limited = limitOrError(req, "price");
  if (limited) return limited;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return json({ ok: false, error: "요청 형식이 올바르지 않아요." }, 400);
  if (looksLikeBot(body.website, body.startedAt)) return json({ ok: true });

  const name = clean(body.name, 60);
  const phone = clean(body.phone, 40);
  const email = clean(body.email, 200).toLowerCase();
  if (!name) return json({ ok: false, error: "이름을 입력해 주세요." }, 400);
  if (!phone) return json({ ok: false, error: "연락처를 입력해 주세요." }, 400);
  if (!EMAIL_RE.test(email)) return json({ ok: false, error: "이메일 주소를 확인해 주세요." }, 400);

  // 금액은 서버에서 다시 계산해요 (화면에서 보낸 금액은 믿지 않음)
  const sel = (body.selection || {}) as QuoteSelection;
  const quote = calculateQuote({ packages: sel.packages || {}, options: sel.options || {} });
  const date = clean(body.date, 10);

  const id = await run(
    `INSERT INTO inquiries (type, brand, name, email, phone, message, estimate_total, estimate_items, preferred_date, page)
     VALUES ('price', ?, ?, ?, ?, ?, ?, ?, ?, '/price')`,
    [
      clean(body.brand, 120) || null,
      name,
      email,
      phone,
      clean(body.message, 2000) || null,
      quote.total,
      JSON.stringify(quote.lines),
      isDate(date) ? date : null,
    ],
  );
  after(() => notifyInquiry(id).catch((e) => console.error("[notify:price]", e)));
  return json({ ok: true, id, total: quote.total });
}
