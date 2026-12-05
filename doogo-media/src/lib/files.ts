import "server-only";
import { del as blobDel, get as blobGet, put as blobPut } from "@vercel/blob";
import { randomUUID } from "node:crypto";
import { all, blobMode, run } from "./db";

/**
 * 1분 견적 첨부파일 저장
 * - 파일 DB·Turso: DB의 data 칸에 그대로 저장
 * - Vercel Blob 방식: 파일은 비공개 Blob에, DB에는 위치만 저장 (DB 파일이 커지지 않게)
 */
export async function saveAttachment(inquiryId: number, f: { name: string; type: string; size: number; bytes: Uint8Array }) {
  if (blobMode()) {
    const ext = (f.name.match(/\.[a-z0-9]{1,8}$/i)?.[0] || "").toLowerCase();
    const res = await blobPut(`attachments/${inquiryId}/${randomUUID()}${ext}`, Buffer.from(f.bytes), {
      access: "private",
      addRandomSuffix: false,
      contentType: f.type || "application/octet-stream",
    });
    await run("INSERT INTO attachments (inquiry_id, filename, mime, size, data, blob_path) VALUES (?, ?, ?, ?, NULL, ?)", [
      inquiryId,
      f.name,
      f.type,
      f.size,
      res.pathname,
    ]);
    return;
  }
  await run("INSERT INTO attachments (inquiry_id, filename, mime, size, data) VALUES (?, ?, ?, ?, ?)", [inquiryId, f.name, f.type, f.size, f.bytes]);
}

type Row = { filename: string; mime: string; data: ArrayBuffer | Uint8Array | null; blob_path: string | null };

async function bytesOf(row: Row): Promise<Uint8Array | null> {
  if (row.blob_path) {
    const r = await blobGet(row.blob_path, { access: "private" });
    if (!r || r.statusCode !== 200) return null;
    return new Uint8Array(await new Response(r.stream).arrayBuffer());
  }
  if (!row.data) return null;
  return row.data instanceof Uint8Array ? row.data : new Uint8Array(row.data);
}

/** 첨부파일 하나 (관리자 내려받기) */
export async function loadAttachment(id: number): Promise<{ filename: string; mime: string; bytes: Uint8Array } | null> {
  const rows = await all<Row>("SELECT filename, mime, data, blob_path FROM attachments WHERE id = ?", [id]);
  const row = rows[0];
  if (!row) return null;
  const bytes = await bytesOf(row);
  return bytes ? { filename: row.filename, mime: row.mime, bytes } : null;
}

/** 문의 하나의 첨부파일 전체 (알림 메일에 붙임) */
export async function loadInquiryAttachments(inquiryId: number) {
  const rows = await all<Row>("SELECT filename, mime, data, blob_path FROM attachments WHERE inquiry_id = ? ORDER BY id", [inquiryId]);
  const out: Array<{ filename: string; mime: string; bytes: Uint8Array }> = [];
  for (const r of rows) {
    const bytes = await bytesOf(r).catch(() => null);
    if (bytes) out.push({ filename: r.filename, mime: r.mime, bytes });
  }
  return out;
}

/** 문의 삭제 시 첨부파일도 지워요 */
export async function deleteInquiryAttachments(inquiryId: number) {
  const rows = await all<{ blob_path: string | null }>("SELECT blob_path FROM attachments WHERE inquiry_id = ?", [inquiryId]);
  const paths = rows.map((r) => r.blob_path).filter((p): p is string => Boolean(p));
  if (paths.length) await blobDel(paths).catch((e) => console.error("[attachments:del]", e));
  await run("DELETE FROM attachments WHERE inquiry_id = ?", [inquiryId]);
}
