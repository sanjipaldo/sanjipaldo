import { getSession } from "@/lib/auth";
import { one } from "@/lib/db";

export const dynamic = "force-dynamic";

const INLINE_SAFE = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "application/pdf"]);

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getSession())) return new Response("로그인이 필요해요.", { status: 401 });
  const { id } = await params;
  const row = await one<{ filename: string; mime: string; data: ArrayBuffer | Uint8Array | null }>(
    "SELECT filename, mime, data FROM attachments WHERE id = ?",
    [Number(id) || 0],
  );
  if (!row || !row.data) return new Response("파일을 찾을 수 없어요.", { status: 404 });
  const bytes = row.data instanceof Uint8Array ? row.data : new Uint8Array(row.data);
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
