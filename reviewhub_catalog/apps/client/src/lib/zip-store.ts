// 압축하지 않는(저장 방식) ZIP 파일 만들기 — 카톡 상품 안내 이미지(PNG 여러 장)를 한 번에 내려받을 때 씁니다(2026-12-28).
// PNG는 이미 압축된 그림이라 다시 압축해도 거의 줄지 않아, 압축 없이 묶기만 합니다(알집·반디집·윈도 탐색기·휴대폰 파일 앱 모두 풀림).
// 파일 이름은 영문·숫자만 쓰는 것이 안전합니다(오래된 압축 프로그램은 한글 이름이 깨짐) — 한글이 있으면 UTF-8 표시(0x0800)를 켭니다.

export type ZipEntry = {
  /** ZIP 안 파일 이름(폴더 없이) */
  name: string;
  data: Blob | Uint8Array;
};

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC-32(ZIP·PNG와 같은 다항식) */
export function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** ZIP 날짜·시각(MS-DOS 모양, 이 기기 시각 · 2초 단위) */
export function dosDateTime(date: Date) {
  const year = Math.min(2107, Math.max(1980, date.getFullYear()));
  return {
    time: ((date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2)) & 0xffff,
    date: (((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()) & 0xffff
  };
}

async function bytesOf(data: Blob | Uint8Array) {
  if (data instanceof Uint8Array) return data;
  return new Uint8Array(await data.arrayBuffer());
}

/** 파일 여러 개를 압축 없이 묶은 ZIP(Blob, application/zip) */
export async function buildStoredZip(entries: ZipEntry[], now = new Date()): Promise<Blob> {
  const encoder = new TextEncoder();
  const stamp = dosDateTime(now);
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  const seen = new Set<string>();
  let offset = 0;

  for (const entry of entries) {
    const name = entry.name.replace(/[\\/]+/g, "_").trim() || "file";
    if (seen.has(name)) throw new Error(`ZIP 안에 같은 이름의 파일이 있어요: ${name}`);
    seen.add(name);
    const nameBytes = encoder.encode(name);
    const data = await bytesOf(entry.data);
    const crc = crc32(data);
    const flags = /^[\x20-\x7e]*$/.test(name) ? 0 : 0x0800;
    if (offset + 30 + nameBytes.length + data.length > 0xffffffff) throw new Error("ZIP 파일이 너무 커요(4GB까지).");

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); // 로컬 파일 머리
    lv.setUint16(4, 20, true); // 풀 때 필요한 버전 2.0
    lv.setUint16(6, flags, true);
    lv.setUint16(8, 0, true); // 압축 안 함(저장)
    lv.setUint16(10, stamp.time, true);
    lv.setUint16(12, stamp.date, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true); // 압축한 크기 = 원래 크기
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);

    const head = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(head.buffer);
    cv.setUint32(0, 0x02014b50, true); // 중앙 목록 머리
    cv.setUint16(4, 20, true); // 만든 버전
    cv.setUint16(6, 20, true);
    cv.setUint16(8, flags, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, stamp.time, true);
    cv.setUint16(14, stamp.date, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true); // 덧붙인 칸
    cv.setUint16(32, 0, true); // 설명
    cv.setUint16(34, 0, true); // 디스크 번호
    cv.setUint16(36, 0, true); // 내부 속성
    cv.setUint32(38, 0, true); // 외부 속성
    cv.setUint32(42, offset, true); // 로컬 머리 위치
    head.set(nameBytes, 46);

    parts.push(local, data);
    central.push(head);
    offset += local.length + data.length;
  }

  if (entries.length > 0xffff) throw new Error("ZIP에 넣을 파일이 너무 많아요.");
  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); // 끝 머리
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return new Blob([...parts, ...central, end] as BlobPart[], { type: "application/zip" });
}
