// 비공개 파일 저장소(2026-12-17 공급사 입점 서류 — 사업자등록증·통장 사본).
// 남이 보면 안 되는 파일이라 공개 주소를 내보내지 않습니다. 관리자·그 공급사가 로그인한 서버 API만 내용을 읽어 돌려줍니다.
// 기본(로컬·Skywork): Skywork 파일 게이트웨이에 올리고, 읽을 때는 서버가 1분짜리 서명 주소로 내용을 받아 옵니다.
// Vercel 배포: deploy/vercel/private-storage.ts(비공개 Blob 저장소)로 바꿔 끼웁니다(deploy/vercel/vite.config.ts).
import { StorageError, storageGet, storagePut, storageSignDownloadUrl } from "./s3_storage";

export { StorageError };

export type PrivateFile = { bytes: Uint8Array; contentType: string };

const READ_TIMEOUT_MS = 20_000;

export async function privateFilePut(pathname: string, bytes: Uint8Array, contentType: string, userId: string | null = null): Promise<{ id: string }> {
  const file = await storagePut(pathname, bytes, contentType, { userId });
  return { id: file.id };
}

export async function privateFileRead(id: string): Promise<PrivateFile> {
  const file = await storageGet(id);
  if (file.status !== "uploaded") throw new StorageError("STORAGE_FILE_NOT_FOUND", "파일을 찾을 수 없습니다.", 404);
  const signed = await storageSignDownloadUrl(file.downloadUrl, 60);
  let response: Response;
  try {
    response = await fetch(signed.expiredUrl, { signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
  } catch (error) {
    throw new StorageError("STORAGE_DOWNLOAD_FAILED", `파일을 받지 못했습니다: ${error instanceof Error ? error.message : "연결 실패"}`, 502);
  }
  if (!response.ok) throw new StorageError("STORAGE_DOWNLOAD_FAILED", `파일을 받지 못했습니다(${response.status}).`, 502);
  return { bytes: new Uint8Array(await response.arrayBuffer()), contentType: file.contentType || "application/octet-stream" };
}
