import { after } from "next/server";
import { run } from "@/lib/db";
import { EMAIL_RE, clean, json, limitOrError, looksLikeBot } from "@/lib/forms";
import { notifyInquiry } from "@/lib/notify";

const MAX_FILES = 3;
const MAX_TOTAL = 4 * 1024 * 1024;
const ALLOWED_EXT = /\.(pdf|pptx?|key|docx?|hwpx?|xlsx?|jpe?g|png|gif|webp|heic|zip)$/i;
const SERVICES = ["제품 연출", "모델 화보", "숏폼·SNS 영상", "브랜드필름·TVC", "아직 고민 중"];

export async function POST(req: Request) {
  const limited = limitOrError(req, "quote");
  if (limited) return limited;

  let fd: FormData;
  try {
    fd = await req.formData();
  } catch {
    return json({ ok: false, error: "요청 형식이 올바르지 않아요." }, 400);
  }
  if (looksLikeBot(fd.get("website"), fd.get("startedAt"))) return json({ ok: true });

  const mode = fd.get("mode") === "guide" ? "guide" : "quote";
  const brand = clean(fd.get("brand"), 120);
  const email = clean(fd.get("email"), 200).toLowerCase();
  if (!brand) return json({ ok: false, error: "브랜드명을 입력해 주세요." }, 400);
  if (!EMAIL_RE.test(email)) return json({ ok: false, error: "이메일 주소를 확인해 주세요." }, 400);

  let services: string[] = [];
  try {
    const parsed = JSON.parse(String(fd.get("services") || "[]"));
    if (Array.isArray(parsed)) services = parsed.filter((s) => SERVICES.includes(s));
  } catch {}

  let ref: { title: string; thumb?: string } | null = null;
  try {
    const r = JSON.parse(String(fd.get("ref") || "null"));
    if (r && typeof r.title === "string") ref = { title: clean(r.title, 200), thumb: clean(r.thumb, 500) || undefined };
  } catch {}

  const files = mode === "quote" ? fd.getAll("files").filter((f): f is File => f instanceof File && f.size > 0) : [];
  if (files.length > MAX_FILES) return json({ ok: false, error: "파일은 최대 3개까지 올릴 수 있어요." }, 400);
  if (files.reduce((a, f) => a + f.size, 0) > MAX_TOTAL) return json({ ok: false, error: "첨부 파일은 합계 4MB까지 가능해요." }, 400);
  if (files.some((f) => !ALLOWED_EXT.test(f.name))) return json({ ok: false, error: "올릴 수 없는 파일 형식이 있어요." }, 400);

  const id = await run(
    `INSERT INTO inquiries (type, brand, email, phone, link, services, scale, when_text, ref_work, consent_marketing, page)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      mode,
      brand,
      email,
      clean(fd.get("phone"), 40) || null,
      clean(fd.get("link"), 500) || null,
      JSON.stringify(services),
      clean(fd.get("scale"), 40) || null,
      clean(fd.get("when"), 40) || null,
      ref ? JSON.stringify(ref) : null,
      fd.get("consentMarketing") === "1" ? 1 : 0,
      clean(fd.get("page"), 200) || null,
    ],
  );
  for (const f of files) {
    const buf = new Uint8Array(await f.arrayBuffer());
    await run("INSERT INTO attachments (inquiry_id, filename, mime, size, data) VALUES (?, ?, ?, ?, ?)", [
      id,
      clean(f.name, 200) || "file",
      clean(f.type, 100) || "application/octet-stream",
      f.size,
      buf,
    ]);
  }
  after(() => notifyInquiry(id).catch((e) => console.error("[notify:quote]", e)));
  return json({ ok: true, id });
}
