// Vercel 배포용 apps/server/services/private_file_storage.ts 대체 모듈(2026-12-17 공급사 입점 서류).
// 사업자등록증·통장 사본은 남이 보면 안 되는 파일이라 공개 이미지 저장소(BLOB_READ_WRITE_TOKEN)가 아니라
// DB 백업과 같은 "비공개" Blob 저장소(doogofood-backups, BACKUP_READ_WRITE_TOKEN)에 둡니다 — 백업과 다른 앞머리(catalog/supplier-private/).
// 비공개 Blob은 주소만으로는 열리지 않고, 서버가 열쇠로 읽어 로그인한 관리자·그 공급사에게만 내용을 돌려줍니다.
import { BlobNotFoundError, get, put } from "@vercel/blob";
import { StorageError } from "./blob-storage";

export { StorageError };

export type PrivateFile = { bytes: Uint8Array; contentType: string };

// 이 앞머리 아래만 읽고 씁니다(DB 백업 db-backups/ 와 섞이지 않게)
const PREFIXES = ["catalog/supplier-private/"];

function token() {
  const value = process.env.BACKUP_READ_WRITE_TOKEN?.trim();
  if (!value) throw new StorageError("PRIVATE_STORAGE_NOT_CONFIGURED", "비공개 파일 저장소가 연결되지 않았습니다.", 503);
  return value;
}

function assertPrivatePath(pathname: string) {
  if (!PREFIXES.some((prefix) => pathname.startsWith(prefix)) || pathname.includes("..")) {
    throw new StorageError("STORAGE_FILE_NOT_FOUND", "파일을 찾을 수 없습니다.", 404);
  }
}

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : "알 수 없는 오류";
}

export async function privateFilePut(pathname: string, bytes: Uint8Array, contentType: string, _userId: string | null = null): Promise<{ id: string }> {
  assertPrivatePath(pathname);
  const key = token();
  if (bytes.byteLength <= 0) throw new StorageError("STORAGE_FILE_EMPTY", "파일 내용이 비어 있습니다.", 400);
  try {
    // 이름에 무작위 글자가 들어 있어 겹치지 않음(덮어쓰기 안 함)
    const blob = await put(pathname, Buffer.from(bytes), { access: "private", contentType, addRandomSuffix: false, token: key });
    return { id: blob.pathname };
  } catch (error) {
    throw new StorageError("STORAGE_UPLOAD_FAILED", `파일을 저장하지 못했습니다: ${messageOf(error)}`, 502);
  }
}

export async function privateFileRead(id: string): Promise<PrivateFile> {
  assertPrivatePath(id);
  const key = token();
  let result: Awaited<ReturnType<typeof get>>;
  try {
    result = await get(id, { access: "private", token: key });
  } catch (error) {
    if (error instanceof BlobNotFoundError) throw new StorageError("STORAGE_FILE_NOT_FOUND", "파일을 찾을 수 없습니다.", 404);
    throw new StorageError("STORAGE_DOWNLOAD_FAILED", `파일을 받지 못했습니다: ${messageOf(error)}`, 502);
  }
  if (!result || result.statusCode !== 200) throw new StorageError("STORAGE_FILE_NOT_FOUND", "파일을 찾을 수 없습니다.", 404);
  const bytes = new Uint8Array(await new Response(result.stream).arrayBuffer());
  return { bytes, contentType: result.blob.contentType || "application/octet-stream" };
}
