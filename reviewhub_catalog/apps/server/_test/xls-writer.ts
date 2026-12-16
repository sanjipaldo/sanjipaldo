// 시험용 예전 엑셀(.xls · BIFF8) 만들기 — 테스트에서만 씀(2026-12-16 홈택스 .xls 그대로 올리기: services/xls-grid.ts 시험).
// 진짜 홈택스 파일·거래처 정보 없이 가짜 자료로 만들어요. 읽는 쪽이 다루는 모양을 골라서 만들 수 있어요:
//  · OLE2 복합 문서: 4,096바이트 아래 'Workbook'은 작은 스트림(64바이트 조각 · 작은 FAT) · 그 위는 512바이트 섹터
//  · 글자 표(SST) + CONTINUE: 글자 사이에서 끊기(새 조각 첫 바이트 = 글자 폭) · 글자와 글자 사이에서 끊기
//  · 칸: LABELSST · LABEL · NUMBER · RK(정수 · ×100) · MULRK · 날짜 서식(기본 14 · 직접 만든 yyyy-mm-dd) · FORMULA(+STRING) · BOOLERR
//  · 읽지 못하는 파일: 엑셀 95(BIFF5) · 암호(FILEPASS)
export type XlsTestCell = string | number | { date: string; format?: "builtin" | "custom" } | { formula: string | number | boolean } | { bool: boolean } | { label: string };
export type XlsTestSheet = { name: string; hidden?: boolean; rows: Array<Array<XlsTestCell | null>> };
export type XlsTestOptions = {
  /** 숫자를 RK로(정수 · 소수 둘째 자리까지는 ×100) · 한 줄에 이어진 RK는 MULRK로 */
  numbers?: "number" | "rk" | "mulrk";
  /** 글자 표를 이 글자(순서) 안에서 끊음 — chars 글자 뒤 · 이어지는 조각의 글자 폭(기본: 남은 글자에 맞춤) */
  sstSplit?: { string: number; chars: number; secondWide?: boolean };
  /** 글자 표를 이 글자(순서) 앞에서 끊음(새 조각이 글자 머리로 시작) */
  sstBreakBefore?: number;
  date1904?: boolean;
  /** 엑셀 95(BIFF5) 첫 레코드 */
  biff5?: boolean;
  /** 암호 걸린 파일(FILEPASS) */
  encrypted?: boolean;
  /** 'Workbook' 대신 다른 스트림 이름 */
  streamName?: string;
};

const ENDOFCHAIN = 0xfffffffe;
const FREESECT = 0xffffffff;
const FATSECT = 0xfffffffd;
const NOSTREAM = 0xffffffff;
const SECTOR = 512;
const MINI = 64;
const MINI_CUTOFF = 4096;
const CUSTOM_DATE_FORMAT = 164;

class Writer {
  private bytes: number[] = [];
  u8(value: number) {
    this.bytes.push(value & 0xff);
    return this;
  }
  u16(value: number) {
    return this.u8(value).u8(value >>> 8);
  }
  u32(value: number) {
    return this.u16(value & 0xffff).u16(value >>> 16);
  }
  f64(value: number) {
    const view = new DataView(new ArrayBuffer(8));
    view.setFloat64(0, value, true);
    for (let index = 0; index < 8; index += 1) this.u8(view.getUint8(index));
    return this;
  }
  add(values: ArrayLike<number>) {
    for (let index = 0; index < values.length; index += 1) this.bytes.push(values[index] & 0xff);
    return this;
  }
  get length() {
    return this.bytes.length;
  }
  done() {
    return Uint8Array.from(this.bytes);
  }
}

const isWide = (text: string) => [...text].some((char) => char.charCodeAt(0) > 0xff);
function charBytes(text: string, wide: boolean) {
  const out: number[] = [];
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (wide) out.push(code & 0xff, code >>> 8);
    else out.push(code & 0xff);
  }
  return out;
}
/** XLUnicodeString(글자 수 2바이트 · 폭 표시 · 글자) */
function unicodeString(text: string) {
  const wide = isWide(text);
  return new Writer().u16(text.length).u8(wide ? 1 : 0).add(charBytes(text, wide)).done();
}
/** ShortXLUnicodeString(시트 이름: 글자 수 1바이트) */
function shortString(text: string) {
  const wide = isWide(text);
  return new Writer().u8(text.length).u8(wide ? 1 : 0).add(charBytes(text, wide)).done();
}
function record(type: number, body: ArrayLike<number>) {
  return new Writer().u16(type).u16(body.length).add(body).done();
}
function concat(parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const serialOf = (date: string, date1904: boolean) => {
  const [year, month, day] = date.split("-").map(Number);
  const base = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  return (Date.UTC(year, month - 1, day) - base) / 86_400_000;
};
/** RK로 쓸 수 있는 숫자(정수 30비트 · 소수 둘째 자리까지 ×100) — 못 쓰면 null */
function rkOf(value: number): number | null {
  if (Number.isInteger(value) && value >= -(2 ** 29) && value < 2 ** 29) return ((value << 2) | 0x02) >>> 0;
  const cents = Math.round(value * 100);
  if (Math.abs(cents - value * 100) < 1e-9 && cents >= -(2 ** 29) && cents < 2 ** 29) return ((cents << 2) | 0x03) >>> 0;
  return null;
}

// XF 번호: 0 기본 · 1 기본 날짜(14) · 2 직접 만든 날짜 · 3 #,##0
const XF_GENERAL = 0;
const XF_BUILTIN_DATE = 1;
const XF_CUSTOM_DATE = 2;

function cellRecords(sheet: XlsTestSheet, sst: Map<string, number>, options: XlsTestOptions) {
  const out: Uint8Array[] = [];
  sheet.rows.forEach((row, rowIndex) => {
    let col = 0;
    while (col < row.length) {
      const cell = row[col];
      if (cell === null || cell === undefined) {
        col += 1;
        continue;
      }
      // 한 줄에 이어진 RK 숫자 → MULRK
      if (options.numbers === "mulrk" && typeof cell === "number" && rkOf(cell) !== null) {
        let end = col;
        while (end + 1 < row.length && typeof row[end + 1] === "number" && rkOf(row[end + 1] as number) !== null) end += 1;
        if (end > col) {
          const body = new Writer().u16(rowIndex).u16(col);
          for (let item = col; item <= end; item += 1) body.u16(XF_GENERAL).u32(rkOf(row[item] as number)!);
          body.u16(end);
          out.push(record(0x00bd, body.done()));
          col = end + 1;
          continue;
        }
      }
      const head = () => new Writer().u16(rowIndex).u16(col);
      if (typeof cell === "string") {
        out.push(record(0x00fd, head().u16(XF_GENERAL).u32(sst.get(cell)!).done()));
      } else if (typeof cell === "number") {
        const rk = options.numbers && options.numbers !== "number" ? rkOf(cell) : null;
        out.push(rk !== null ? record(0x027e, head().u16(XF_GENERAL).u32(rk).done()) : record(0x0203, head().u16(XF_GENERAL).f64(cell).done()));
      } else if ("date" in cell) {
        out.push(record(0x0203, head().u16(cell.format === "custom" ? XF_CUSTOM_DATE : XF_BUILTIN_DATE).f64(serialOf(cell.date, options.date1904 === true)).done()));
      } else if ("label" in cell) {
        out.push(record(0x0204, concat([head().u16(XF_GENERAL).done(), unicodeString(cell.label)])));
      } else if ("bool" in cell) {
        out.push(record(0x0205, head().u16(XF_GENERAL).u8(cell.bool ? 1 : 0).u8(0).done()));
      } else {
        // FORMULA: 계산된 값 8바이트 · grbit · chn · 수식(빈 수식 cce = 0)
        const body = head().u16(XF_GENERAL);
        const value = cell.formula;
        if (typeof value === "number") body.f64(value);
        else if (typeof value === "boolean") body.u8(1).u8(0).u8(value ? 1 : 0).u8(0).u8(0).u8(0).u16(0xffff);
        else body.u8(0).u8(0).u8(0).u8(0).u8(0).u8(0).u16(0xffff);
        body.u16(0).u32(0).u16(0);
        out.push(record(0x0006, body.done()));
        if (typeof value === "string") out.push(record(0x0207, unicodeString(value)));
      }
      col += 1;
    }
  });
  return out;
}

/** 글자 표(SST) + CONTINUE */
function sstRecords(strings: string[], options: XlsTestOptions) {
  const parts: Writer[] = [new Writer().u32(strings.length).u32(strings.length)];
  strings.forEach((text, index) => {
    if (options.sstBreakBefore === index) parts.push(new Writer());
    const split = options.sstSplit?.string === index ? options.sstSplit : null;
    const current = parts[parts.length - 1];
    if (!split) {
      current.add(unicodeString(text));
      return;
    }
    const first = text.slice(0, split.chars);
    const rest = text.slice(split.chars);
    const firstWide = isWide(first);
    current.u16(text.length).u8(firstWide ? 1 : 0).add(charBytes(first, firstWide));
    const restWide = split.secondWide ?? isWide(rest);
    parts.push(new Writer().u8(restWide ? 1 : 0).add(charBytes(rest, restWide)));
  });
  return parts.map((part, index) => record(index === 0 ? 0x00fc : 0x003c, part.done()));
}

/** BIFF8 'Workbook' 스트림 */
export function buildWorkbookStream(sheets: XlsTestSheet[], options: XlsTestOptions = {}) {
  const strings: string[] = [];
  const sst = new Map<string, number>();
  for (const sheet of sheets) {
    for (const row of sheet.rows) {
      for (const cell of row) {
        if (typeof cell === "string" && !sst.has(cell)) {
          sst.set(cell, strings.length);
          strings.push(cell);
        }
      }
    }
  }
  const bof = (kind: number) => record(0x0809, new Writer().u16(options.biff5 ? 0x0500 : 0x0600).u16(kind).u16(0x0dbb).u16(0x07cc).u32(0).u32(0x0006).done());
  const xf = (format: number) => record(0x00e0, new Writer().u16(0).u16(format).add(new Array(16).fill(0)).done());
  const sheetStreams = sheets.map((sheet) => concat([bof(0x0010), ...cellRecords(sheet, sst, options), record(0x000a, [])]));
  const boundsheet = (offset: number, sheet: XlsTestSheet) => record(0x0085, concat([new Writer().u32(offset).u8(sheet.hidden ? 1 : 0).u8(0).done(), shortString(sheet.name)]));
  const globals = (offsets: number[]) => concat([
    bof(0x0005),
    ...(options.encrypted ? [record(0x002f, new Writer().u16(1).add(new Array(52).fill(0)).done())] : []),
    record(0x0022, new Writer().u16(options.date1904 ? 1 : 0).done()),
    record(0x041e, concat([new Writer().u16(CUSTOM_DATE_FORMAT).done(), unicodeString("yyyy\\-mm\\-dd;@")])),
    xf(0),
    xf(14),
    xf(CUSTOM_DATE_FORMAT),
    xf(3),
    ...sheets.map((sheet, index) => boundsheet(offsets[index] ?? 0, sheet)),
    ...sstRecords(strings, options),
    record(0x000a, [])
  ]);
  const globalsLength = globals([]).length;
  const offsets: number[] = [];
  let at = globalsLength;
  for (const stream of sheetStreams) {
    offsets.push(at);
    at += stream.length;
  }
  return concat([globals(offsets), ...sheetStreams]);
}

/** OLE2 복합 문서(512바이트 섹터 · 루트 + 스트림 하나) */
export function compoundFile(stream: Uint8Array, name = "Workbook") {
  const mini = stream.length < MINI_CUTOFF;
  const sectorsFor = (size: number) => Math.max(1, Math.ceil(size / SECTOR));
  // 작은 스트림: 작은 FAT 섹터 하나(128칸) + 작은 조각 모음 · 큰 스트림: 데이터 섹터
  const miniCount = mini ? Math.ceil(stream.length / MINI) : 0;
  const miniFatSectors = mini ? Math.max(1, Math.ceil(miniCount / (SECTOR / 4))) : 0;
  const containerSectors = mini ? sectorsFor(miniCount * MINI) : 0;
  const dataSectors = mini ? 0 : sectorsFor(stream.length);
  const payload = 1 + miniFatSectors + containerSectors + dataSectors; // 디렉터리 1 + …
  let fatSectors = 1;
  while (fatSectors * (SECTOR / 4) < payload + fatSectors) fatSectors += 1;
  const total = fatSectors + payload;
  // 섹터 번호: FAT → 디렉터리 → (작은 FAT → 작은 조각 모음) 또는 데이터
  const dirSector = fatSectors;
  const miniFatStart = mini ? dirSector + 1 : ENDOFCHAIN;
  const containerStart = mini ? dirSector + 1 + miniFatSectors : ENDOFCHAIN;
  const dataStart = mini ? ENDOFCHAIN : dirSector + 1;

  const fat = new Array<number>(fatSectors * (SECTOR / 4)).fill(FREESECT);
  for (let index = 0; index < fatSectors; index += 1) fat[index] = FATSECT;
  const chain = (start: number, count: number) => {
    for (let index = 0; index < count; index += 1) fat[start + index] = index === count - 1 ? ENDOFCHAIN : start + index + 1;
  };
  chain(dirSector, 1);
  if (mini) {
    chain(miniFatStart, miniFatSectors);
    chain(containerStart, containerSectors);
  } else chain(dataStart, dataSectors);

  const header = new Writer()
    .add([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])
    .add(new Array(16).fill(0))
    .u16(0x003e).u16(0x0003).u16(0xfffe).u16(9).u16(6)
    .add(new Array(6).fill(0))
    .u32(0).u32(fatSectors).u32(dirSector).u32(0).u32(MINI_CUTOFF)
    .u32(miniFatStart).u32(miniFatSectors).u32(ENDOFCHAIN).u32(0);
  for (let index = 0; index < 109; index += 1) header.u32(index < fatSectors ? index : FREESECT);

  const entry = (entryName: string, type: number, child: number, start: number, size: number) => {
    const out = new Writer();
    const chars = charBytes(entryName, true);
    out.add(chars).add(new Array(64 - chars.length).fill(0));
    out.u16(chars.length + 2).u8(type).u8(1).u32(NOSTREAM).u32(NOSTREAM).u32(child);
    out.add(new Array(16 + 4 + 8 + 8).fill(0));
    out.u32(start).u32(size).u32(0);
    return out.done();
  };
  const emptyEntry = () => {
    const out = new Writer().add(new Array(64).fill(0)).u16(0).u8(0).u8(0).u32(NOSTREAM).u32(NOSTREAM).u32(NOSTREAM);
    return out.add(new Array(16 + 4 + 8 + 8).fill(0)).u32(0).u32(0).u32(0).done();
  };
  const directory = concat([
    entry("Root Entry", 5, 1, mini ? containerStart : ENDOFCHAIN, mini ? miniCount * MINI : 0),
    entry(name, 2, NOSTREAM, mini ? 0 : dataStart, stream.length),
    emptyEntry(),
    emptyEntry()
  ]);

  const body = new Uint8Array(SECTOR * (1 + total));
  body.set(header.done(), 0);
  const put = (sector: number, bytes: Uint8Array) => body.set(bytes, SECTOR * (sector + 1));
  const fatBytes = new Writer();
  for (const value of fat) fatBytes.u32(value);
  put(0, fatBytes.done());
  put(dirSector, directory);
  if (mini) {
    const miniFat = new Writer();
    for (let index = 0; index < miniFatSectors * (SECTOR / 4); index += 1) miniFat.u32(index < miniCount ? (index === miniCount - 1 ? ENDOFCHAIN : index + 1) : FREESECT);
    put(miniFatStart, miniFat.done());
    put(containerStart, stream);
  } else put(dataStart, stream);
  return body;
}

/** 시트들 → .xls 파일 바이트 */
export function buildXls(sheets: XlsTestSheet[], options: XlsTestOptions = {}) {
  return compoundFile(buildWorkbookStream(sheets, options), options.streamName ?? "Workbook");
}
