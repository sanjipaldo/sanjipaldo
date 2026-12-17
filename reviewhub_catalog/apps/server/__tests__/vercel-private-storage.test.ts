// Vercel 배포용 비공개 파일 저장소(deploy/vercel/private-storage.ts, 2026-12-17 공급사 입점 서류 — 사업자등록증·통장 사본).
// @vercel/blob을 흉내 내 확인합니다: 비공개(access private)로만 저장·읽기 · 정해진 앞머리(catalog/supplier-private/)만 ·
// 열쇠(BACKUP_READ_WRITE_TOKEN)가 없으면 503 · 없는 파일 404 · 저장소 오류 502. 진짜 Vercel Blob에는 닿지 않습니다.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const blob = vi.hoisted(() => ({
  put: vi.fn(),
  get: vi.fn(),
  NotFound: class BlobNotFoundError extends Error {}
}));
vi.mock("@vercel/blob", () => ({ put: blob.put, get: blob.get, head: vi.fn(), del: vi.fn(), list: vi.fn(), BlobNotFoundError: blob.NotFound }));

const { privateFilePut, privateFileRead, StorageError } = await import("../../../deploy/vercel/private-storage");

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const PATH = "catalog/supplier-private/sup-1/bankbook-0123456789abcdef0123.png";

async function failure(promise: Promise<unknown>) {
  const error = await promise.then(() => null, (caught: unknown) => caught);
  expect(error).toBeInstanceOf(StorageError);
  return error as InstanceType<typeof StorageError> & { status: number; code: string };
}

beforeEach(() => {
  process.env.BACKUP_READ_WRITE_TOKEN = "test-private-token";
  blob.put.mockReset();
  blob.get.mockReset();
});
afterEach(() => {
  delete process.env.BACKUP_READ_WRITE_TOKEN;
});

describe("Vercel 비공개 파일 저장소(입점 서류)", () => {
  it("비공개(access private)로, 이름 그대로(무작위 꼬리 없이) 저장하고 그 경로를 파일 id로 돌려줘요", async () => {
    blob.put.mockResolvedValue({ pathname: PATH, url: "https://store.private.blob.vercel-storage.com/x", downloadUrl: "", contentType: "image/png", contentDisposition: "" });
    expect(await privateFilePut(PATH, PNG, "image/png", "user-1")).toEqual({ id: PATH });
    expect(blob.put).toHaveBeenCalledTimes(1);
    const [pathname, body, options] = blob.put.mock.calls[0];
    expect(pathname).toBe(PATH);
    expect(new Uint8Array(body as Buffer)).toEqual(PNG);
    expect(options).toEqual({ access: "private", contentType: "image/png", addRandomSuffix: false, token: "test-private-token" });
  });

  it("읽을 때도 비공개로 읽어 내용(바이트)과 종류를 돌려줘요", async () => {
    blob.get.mockResolvedValue({ statusCode: 200, stream: new Response(PNG).body, headers: new Headers(), blob: { contentType: "image/png", size: PNG.length } });
    const file = await privateFileRead(PATH);
    expect(file.contentType).toBe("image/png");
    expect(file.bytes).toEqual(PNG);
    expect(blob.get).toHaveBeenCalledWith(PATH, { access: "private", token: "test-private-token" });
  });

  it("열쇠가 없으면 503 — 저장소에 아무것도 보내지 않아요", async () => {
    delete process.env.BACKUP_READ_WRITE_TOKEN;
    expect((await failure(privateFilePut(PATH, PNG, "image/png"))).status).toBe(503);
    expect((await failure(privateFileRead(PATH))).status).toBe(503);
    expect(blob.put).not.toHaveBeenCalled();
    expect(blob.get).not.toHaveBeenCalled();
  });

  it("정해진 앞머리 밖(DB 백업 등)·'..' 경로는 읽지도 쓰지도 않아요(404)", async () => {
    for (const path of ["db-backups/2026-12-17.sql.gz", "catalog/supplier-private/../../db-backups/x.gz", "catalog/products/a.jpg"]) {
      expect((await failure(privateFilePut(path, PNG, "image/png"))).status).toBe(404);
      expect((await failure(privateFileRead(path))).status).toBe(404);
    }
    expect(blob.put).not.toHaveBeenCalled();
    expect(blob.get).not.toHaveBeenCalled();
  });

  it("빈 파일은 400, 저장소 오류는 502", async () => {
    expect((await failure(privateFilePut(PATH, new Uint8Array(), "image/png"))).status).toBe(400);
    blob.put.mockRejectedValue(new Error("network down"));
    const error = await failure(privateFilePut(PATH, PNG, "image/png"));
    expect(error.status).toBe(502);
    expect(error.code).toBe("STORAGE_UPLOAD_FAILED");
  });

  it("없는 파일(null · BlobNotFoundError)은 404, 그 밖의 읽기 오류는 502", async () => {
    blob.get.mockResolvedValueOnce(null);
    expect((await failure(privateFileRead(PATH))).status).toBe(404);
    blob.get.mockRejectedValueOnce(new blob.NotFound("not found"));
    expect((await failure(privateFileRead(PATH))).status).toBe(404);
    blob.get.mockRejectedValueOnce(new Error("timeout"));
    expect((await failure(privateFileRead(PATH))).status).toBe(502);
  });
});
