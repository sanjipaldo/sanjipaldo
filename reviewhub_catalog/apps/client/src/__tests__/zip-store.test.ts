import { describe, expect, it } from "vitest";
import { buildStoredZip, crc32, dosDateTime } from "@/lib/zip-store";

const text = (value: string) => new TextEncoder().encode(value);

async function bytesOf(blob: Blob) {
  return new Uint8Array(await blob.arrayBuffer());
}

/** 끝 머리 → 중앙 목록 → 로컬 머리 순서로 읽어 파일 이름·내용을 돌려줌(풀기 프로그램과 같은 순서) */
function readZip(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const endAt = bytes.length - 22;
  expect(view.getUint32(endAt, true)).toBe(0x06054b50);
  const count = view.getUint16(endAt + 10, true);
  const centralSize = view.getUint32(endAt + 12, true);
  let at = view.getUint32(endAt + 16, true);
  expect(at + centralSize).toBe(endAt);
  const files: Array<{ name: string; data: Uint8Array; crc: number; flags: number; method: number; time: number; date: number }> = [];
  for (let index = 0; index < count; index += 1) {
    expect(view.getUint32(at, true)).toBe(0x02014b50);
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const time = view.getUint16(at + 12, true);
    const date = view.getUint16(at + 14, true);
    const crc = view.getUint32(at + 16, true);
    const size = view.getUint32(at + 20, true);
    expect(view.getUint32(at + 24, true)).toBe(size);
    const nameLength = view.getUint16(at + 28, true);
    const localAt = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    expect(view.getUint32(localAt, true)).toBe(0x04034b50);
    expect(view.getUint32(localAt + 14, true)).toBe(crc);
    const localName = view.getUint16(localAt + 26, true);
    const extra = view.getUint16(localAt + 28, true);
    const dataAt = localAt + 30 + localName + extra;
    files.push({ name, data: bytes.subarray(dataAt, dataAt + size), crc, flags, method, time, date });
    at += 46 + nameLength;
  }
  return files;
}

describe("압축하지 않는 ZIP(카톡 상품 안내 이미지 모두 받기)", () => {
  it("CRC-32는 ZIP·PNG와 같은 값", () => {
    expect(crc32(text(""))).toBe(0);
    expect(crc32(text("hello"))).toBe(0x3610a686);
    expect(crc32(text("The quick brown fox jumps over the lazy dog"))).toBe(0x414fa339);
  });

  it("날짜·시각은 MS-DOS 모양(2초 단위)", () => {
    const stamp = dosDateTime(new Date(2026, 11, 28, 9, 30, 15));
    expect(stamp.date).toBe(((2026 - 1980) << 9) | (12 << 5) | 28);
    expect(stamp.time).toBe((9 << 11) | (30 << 5) | 7);
  });

  it("파일 순서·이름·내용 그대로 · 압축 안 함 · 영문 이름은 UTF-8 표시 없음, 한글 이름은 표시", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const zip = await buildStoredZip([
      { name: "01_cover.png", data: new Blob([png], { type: "image/png" }) },
      { name: "02_stock.png", data: text("두 번째") },
      { name: "안내.txt", data: text("한글 이름") }
    ], new Date(2026, 11, 28, 9, 30, 15));
    expect(zip.type).toBe("application/zip");
    const files = readZip(await bytesOf(zip));
    expect(files.map((file) => file.name)).toEqual(["01_cover.png", "02_stock.png", "안내.txt"]);
    expect([...files[0].data]).toEqual([...png]);
    expect(new TextDecoder().decode(files[1].data)).toBe("두 번째");
    expect(files.map((file) => file.method)).toEqual([0, 0, 0]);
    expect(files.map((file) => file.flags)).toEqual([0, 0, 0x0800]);
    for (const file of files) {
      expect(file.crc).toBe(crc32(file.data));
      expect(file.date).toBe(((2026 - 1980) << 9) | (12 << 5) | 28);
    }
  });

  it("빈 목록은 빈 ZIP · 같은 이름은 막음 · 이름의 폴더 줄은 _로", async () => {
    const empty = await bytesOf(await buildStoredZip([]));
    expect(empty.length).toBe(22);
    expect(readZip(empty)).toEqual([]);
    await expect(buildStoredZip([{ name: "a.png", data: text("1") }, { name: "a.png", data: text("2") }])).rejects.toThrow("같은 이름");
    const files = readZip(await bytesOf(await buildStoredZip([{ name: "../a/b.png", data: text("x") }])));
    expect(files[0].name).toBe(".._a_b.png");
  });
});
