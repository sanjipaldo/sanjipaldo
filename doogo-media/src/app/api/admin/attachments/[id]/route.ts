import { getSession } from "@/lib/auth";
import { loadAttachment } from "@/lib/files";

export const dynamic = "force-dynamic";

const INLINE_SAFE = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "application/pdf"]);

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getSession())) return new Response("로그인이 필요해요.", { status: 401 });
  const { id } = await params;
  const row = await loadAttachment(Number(id) || 0);
  if (!row) return new Response("파일을 찾을 수 없어요.", { status: 404 });
  const bytes = row.bytes;
  const type = INLINE_SAFE.has(row.mime) ? row.mime : "application/octet-stream";
  const name = row.filename || "attachment";
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return new Response(bytes as unknown as BodyInit, {
    headers: {
      "Content-Type": type,
      "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
