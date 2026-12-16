// 예전 엑셀(.xls · BIFF8) 읽기 — 홈택스 '전자(세금)계산서 목록 조회' 내려받기처럼 .xls로만 주는 파일을 그대로 올리게(2026-12-16 관리자 요청
// "홈택스에서 바로 다운받은 매입 세금계산서 — xls로 업로드 가능하게"). 외부 패키지 없이 읽어요(SheetJS의 npm 판은 고치지 않은 보안 문제가 있어 쓰지 않음).
//  ① OLE2 복합 문서(섹터 · FAT · DIFAT · 디렉터리 · 작은 스트림) → 'Workbook' 스트림
//  ② BIFF8 레코드 → 시트마다 칸 글자: 공유 문자열 SST(+CONTINUE) · LABELSST · LABEL · RSTRING · NUMBER · RK · MULRK · FORMULA(+STRING) · BOOLERR
//  ③ 숫자 칸은 서식이 날짜면 "YYYY-MM-DD"(시각이 있으면 " HH:MM:SS"), 아니면 숫자 그대로(1,234원 → "1234")
// 망가진 파일·너무 큰 파일에서 멈추지 않게 모든 읽기에 범위 검사 · 섹터 사슬 반복 한도 · 칸 수 한도를 둬요.

export class XlsReadError extends Error {}

const SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const ENDOFCHAIN = 0xfffffffe;
const FREESECT = 0xffffffff;
const MAX_CELLS = 400_000;
const MAX_SST = 300_000;

const broken = () => new XlsReadError("엑셀 파일(.xls)이 손상됐거나 끝까지 받지 못한 파일이에요. 다시 내려받아 올려 주세요.");

/** OLE2 복합 문서(예전 엑셀·워드)인지 — 파일 앞 8바이트 */
export function isXlsFile(bytes: Uint8Array) {
  return bytes.length >= 512 && SIGNATURE.every((value, index) => bytes[index] === value);
}

const le16 = (bytes: Uint8Array, at: number) => {
  if (at < 0 || at + 2 > bytes.length) throw broken();
  return bytes[at] | (bytes[at + 1] << 8);
};
const le32 = (bytes: Uint8Array, at: number) => {
  if (at < 0 || at + 4 > bytes.length) throw broken();
  return (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
};
const leF64 = (bytes: Uint8Array, at: number) => {
  if (at < 0 || at + 8 > bytes.length) throw broken();
  return new DataView(bytes.buffer, bytes.byteOffset + at, 8).getFloat64(0, true);
};

/** 1바이트 글자(압축된 BIFF8 문자열 — ISO-8859-1) */
function latin1(bytes: Uint8Array) {
  let text = "";
  for (let at = 0; at < bytes.length; at += 4096) text += String.fromCharCode(...bytes.subarray(at, at + 4096));
  return text;
}

function utf16(bytes: Uint8Array) {
  let text = "";
  for (let at = 0; at + 1 < bytes.length; at += 2) text += String.fromCharCode(bytes[at] | (bytes[at + 1] << 8));
  return text;
}

// ── ① 복합 문서 → 스트림 ───────────────────────────────────────────────────────

type DirEntry = { name: string; type: number; start: number; size: number };

function readCompound(bytes: Uint8Array) {
  if (!(bytes.length >= 8 && SIGNATURE.every((value, index) => bytes[index] === value))) throw new XlsReadError("엑셀(.xls) 파일이 아니에요.");
  if (bytes.length < 512) throw broken();
  const sectorShift = le16(bytes, 0x1e);
  if (sectorShift !== 9 && sectorShift !== 12) throw broken();
  const sectorSize = 1 << sectorShift;
  const miniShift = le16(bytes, 0x20);
  if (miniShift !== 6) throw broken();
  const miniSize = 1 << miniShift;
  const fatCount = le32(bytes, 0x2c);
  const dirStart = le32(bytes, 0x30);
  const miniCutoff = le32(bytes, 0x38);
  const miniFatStart = le32(bytes, 0x3c);
  const totalSectors = Math.ceil((bytes.length - sectorSize) / sectorSize);
  if (totalSectors <= 0 || fatCount === 0 || fatCount > totalSectors) throw broken();
  const offsetOf = (sector: number) => (sector + 1) * sectorSize;

  // FAT 섹터 목록: 머리의 DIFAT 109칸 + DIFAT 섹터 사슬
  const fatSectors: number[] = [];
  for (let index = 0; index < 109 && fatSectors.length < fatCount; index += 1) fatSectors.push(le32(bytes, 0x4c + index * 4));
  let difat = le32(bytes, 0x44);
  let guard = 0;
  while (fatSectors.length < fatCount && difat !== ENDOFCHAIN && difat !== FREESECT) {
    if (guard++ > totalSectors || difat >= totalSectors) throw broken();
    const base = offsetOf(difat);
    const per = sectorSize / 4 - 1;
    for (let index = 0; index < per && fatSectors.length < fatCount; index += 1) fatSectors.push(le32(bytes, base + index * 4));
    difat = le32(bytes, base + per * 4);
  }
  const perSector = sectorSize / 4;
  const fat = new Uint32Array(fatSectors.length * perSector);
  fatSectors.forEach((sector, index) => {
    if (sector >= totalSectors) throw broken();
    const base = offsetOf(sector);
    for (let item = 0; item < perSector; item += 1) fat[index * perSector + item] = base + item * 4 + 4 <= bytes.length ? le32(bytes, base + item * 4) : FREESECT;
  });

  const chainOf = (start: number, table: Uint32Array, limit: number) => {
    const list: number[] = [];
    const seen = new Set<number>();
    let sector = start;
    while (sector !== ENDOFCHAIN) {
      if (sector >= table.length || sector >= limit || seen.has(sector)) throw broken();
      seen.add(sector);
      list.push(sector);
      sector = table[sector];
    }
    return list;
  };
  const readChain = (start: number, size: number | null) => {
    if (start === ENDOFCHAIN || start === FREESECT) return new Uint8Array(0);
    const sectors = chainOf(start, fat, totalSectors);
    const out = new Uint8Array(sectors.length * sectorSize);
    sectors.forEach((sector, index) => {
      const from = offsetOf(sector);
      out.set(bytes.subarray(from, Math.min(from + sectorSize, bytes.length)), index * sectorSize);
    });
    return size === null ? out : out.subarray(0, Math.min(size, out.length));
  };

  const dir = readChain(dirStart, null);
  const entries: DirEntry[] = [];
  for (let at = 0; at + 128 <= dir.length; at += 128) {
    const nameLength = le16(dir, at + 0x40);
    entries.push({
      name: utf16(dir.subarray(at, at + Math.max(0, Math.min(64, nameLength) - 2))),
      type: dir[at + 0x42],
      start: le32(dir, at + 0x74),
      size: le32(dir, at + 0x78)
    });
  }
  const root = entries[0];
  if (!root || root.type !== 5) throw broken();

  const stream = (entry: DirEntry) => {
    if (entry.size >= miniCutoff) return readChain(entry.start, entry.size);
    // 작은 스트림(4,096바이트 아래): 루트가 가진 작은 스트림 안의 64바이트 조각 사슬
    const miniStream = readChain(root.start, root.size);
    const miniFatBytes = readChain(miniFatStart, null);
    const miniFat = new Uint32Array(Math.floor(miniFatBytes.length / 4));
    for (let index = 0; index < miniFat.length; index += 1) miniFat[index] = le32(miniFatBytes, index * 4);
    const sectors = chainOf(entry.start, miniFat, Math.floor(miniStream.length / miniSize));
    const out = new Uint8Array(sectors.length * miniSize);
    sectors.forEach((sector, index) => out.set(miniStream.subarray(sector * miniSize, sector * miniSize + miniSize), index * miniSize));
    return out.subarray(0, Math.min(entry.size, out.length));
  };
  return { entries, stream };
}

// ── ② BIFF8 레코드 ─────────────────────────────────────────────────────────────

/** CONTINUE로 이어진 조각들을 하나처럼 읽기(문자열 글자가 조각을 넘으면 새 조각 첫 바이트가 글자 폭 표시) */
class Pieces {
  private index = 0;
  private at = 0;
  constructor(private readonly parts: Uint8Array[]) {}
  private ensure() {
    while (this.index < this.parts.length && this.at >= this.parts[this.index].length) {
      this.index += 1;
      this.at = 0;
    }
    if (this.index >= this.parts.length) throw broken();
  }
  u8() {
    this.ensure();
    return this.parts[this.index][this.at++];
  }
  u16() {
    return this.u8() | (this.u8() << 8);
  }
  u32() {
    return (this.u16() | (this.u16() << 16)) >>> 0;
  }
  skip(count: number) {
    let left = count;
    while (left > 0) {
      this.ensure();
      const take = Math.min(left, this.parts[this.index].length - this.at);
      this.at += take;
      left -= take;
    }
  }
  chars(count: number, wide: boolean) {
    let text = "";
    let left = count;
    let high = wide;
    while (left > 0) {
      if (this.index >= this.parts.length) throw broken();
      const part = this.parts[this.index];
      if (this.at >= part.length) {
        this.index += 1;
        this.at = 0;
        if (this.index >= this.parts.length) throw broken();
        high = (this.parts[this.index][this.at++] & 0x01) === 0x01;
        continue;
      }
      const width = high ? 2 : 1;
      const take = Math.min(left, Math.floor((part.length - this.at) / width));
      if (take <= 0) throw broken();
      const slice = part.subarray(this.at, this.at + take * width);
      text += high ? utf16(slice) : latin1(slice);
      this.at += take * width;
      left -= take;
    }
    return text;
  }
}

/** XLUnicodeString(LABEL · STRING · FORMAT) · XLUnicodeRichExtendedString(SST) 둘 다 */
function unicodeString(pieces: Pieces) {
  const count = pieces.u16();
  const flags = pieces.u8();
  const runs = flags & 0x08 ? pieces.u16() : 0;
  const ext = flags & 0x04 ? pieces.u32() : 0;
  const text = pieces.chars(count, (flags & 0x01) === 0x01);
  if (runs) pieces.skip(runs * 4);
  if (ext) pieces.skip(ext);
  return text;
}

function rkNumber(rk: number) {
  let value: number;
  if (rk & 0x02) value = (rk | 0) >> 2;
  else {
    const view = new DataView(new ArrayBuffer(8));
    view.setUint32(0, 0, true);
    view.setUint32(4, (rk & 0xfffffffc) >>> 0, true);
    value = view.getFloat64(0, true);
  }
  return rk & 0x01 ? value / 100 : value;
}

// 엑셀 기본 날짜 서식 번호(한글 엑셀의 27~36 · 50~58 포함)
const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);

function isDateFormat(id: number, formats: Map<number, string>) {
  if (BUILTIN_DATE_FORMATS.has(id)) return true;
  const code = formats.get(id);
  if (!code) return false;
  const bare = code.replace(/"[^"]*"/g, "").replace(/\\./g, "").replace(/\[[^\]]*\]/g, "").replace(/[_*]./g, "");
  return !/general/i.test(bare) && /[ymdhs]/i.test(bare);
}

const two = (value: number) => String(value).padStart(2, "0");

function serialDateText(serial: number, date1904: boolean) {
  const days = Math.floor(serial);
  const seconds = Math.round((serial - days) * 86400);
  const base = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const value = new Date(base + days * 86_400_000 + seconds * 1000);
  const date = `${value.getUTCFullYear()}-${two(value.getUTCMonth() + 1)}-${two(value.getUTCDate())}`;
  return seconds ? `${date} ${two(value.getUTCHours())}:${two(value.getUTCMinutes())}:${two(value.getUTCSeconds())}` : date;
}

export type XlsSheet = { name: string; hidden: boolean; grid: string[][] };

/**
 * .xls 파일 → 시트마다 칸 글자(보이는 시트 먼저, 시트 순서대로). maxRows·maxCols를 넘는 칸은 버려요.
 * 읽지 못하면 XlsReadError(관리자에게 보여 줄 문장).
 */
export function xlsSheets(bytes: Uint8Array, options: { maxRows?: number; maxCols?: number } = {}): XlsSheet[] {
  const maxRows = options.maxRows ?? 10_000;
  const maxCols = options.maxCols ?? 256;
  const { entries, stream } = readCompound(bytes);
  const entry = entries.find((item) => item.type === 2 && item.name.toLowerCase() === "workbook")
    ?? entries.find((item) => item.type === 2 && item.name.toLowerCase() === "book");
  if (!entry) throw new XlsReadError("엑셀 통합 문서가 아니에요(.xls 안에 시트가 없음).");
  const data = stream(entry);

  // 레코드 목록(머리 4바이트: 종류 · 길이)
  type Rec = { type: number; offset: number; body: Uint8Array };
  const records: Rec[] = [];
  for (let at = 0; at + 4 <= data.length;) {
    const type = le16(data, at);
    const size = le16(data, at + 2);
    if (at + 4 + size > data.length) break;
    records.push({ type, offset: at, body: data.subarray(at + 4, at + 4 + size) });
    at += 4 + size;
  }
  const first = records[0];
  if (!first || (first.type !== 0x0809 && first.type !== 0x0009 && first.type !== 0x0209 && first.type !== 0x0409)) throw broken();
  if (first.type !== 0x0809 || le16(first.body, 0) !== 0x0600) {
    throw new XlsReadError("너무 오래된 엑셀 형식(엑셀 95 이전)이라 읽지 못해요. 엑셀에서 '다른 이름으로 저장' → 'Excel 통합 문서(.xlsx)'로 저장해 올려 주세요.");
  }

  const sst: string[] = [];
  const formats = new Map<number, string>();
  const xfFormats: number[] = [];
  let date1904 = false;
  const sheets: Array<{ name: string; hidden: boolean; offset: number; cells: Map<number, Map<number, string>>; maxRow: number }> = [];
  let current: (typeof sheets)[number] | null = null;
  let pendingFormula: { row: number; col: number } | null = null;
  let cellCount = 0;

  const put = (row: number, col: number, text: string) => {
    if (!current || row >= maxRows || col >= maxCols || cellCount >= MAX_CELLS) return;
    cellCount += 1;
    let line = current.cells.get(row);
    if (!line) current.cells.set(row, (line = new Map()));
    line.set(col, text);
    current.maxRow = Math.max(current.maxRow, row);
  };
  const numberText = (value: number, xf: number) => {
    const format = xfFormats[xf];
    if (format !== undefined && Number.isFinite(value) && value >= 0 && value < 2_958_466 && isDateFormat(format, formats)) return serialDateText(value, date1904);
    if (!Number.isFinite(value)) return "";
    if (Number.isInteger(value)) return String(value);
    return String(Math.round(value * 1e8) / 1e8);
  };
  const continuesAfter = (index: number) => {
    const parts: Uint8Array[] = [];
    for (let next = index + 1; next < records.length && records[next].type === 0x003c; next += 1) parts.push(records[next].body);
    return parts;
  };

  for (let index = 0; index < records.length; index += 1) {
    const { type, offset, body } = records[index];
    switch (type) {
      case 0x0809: { // BOF — 워크시트 시작이면 그 시트로
        const kind = le16(body, 2);
        current = kind === 0x0010 ? sheets.find((sheet) => sheet.offset === offset) ?? null : null;
        pendingFormula = null;
        break;
      }
      case 0x000a: // EOF
        current = null;
        pendingFormula = null;
        break;
      case 0x002f: // FILEPASS
        throw new XlsReadError("암호가 걸린 엑셀 파일이에요. 엑셀에서 암호를 풀고 저장해 올려 주세요.");
      case 0x0022: // DATEMODE
        date1904 = le16(body, 0) === 1;
        break;
      case 0x0085: { // BOUNDSHEET8: 시트 위치 · 숨김 · 종류 · 이름
        const sheetType = body[5];
        if (sheetType !== 0) break;
        const name = unicodeShort(body.subarray(6));
        sheets.push({ name, hidden: (body[4] & 0x03) !== 0, offset: le32(body, 0), cells: new Map(), maxRow: -1 });
        break;
      }
      case 0x041e: { // FORMAT
        try {
          formats.set(le16(body, 0), unicodeString(new Pieces([body.subarray(2)])));
        } catch {
          // 서식 이름을 못 읽으면 그 서식은 날짜가 아닌 것으로
        }
        break;
      }
      case 0x00e0: // XF — 순서대로 서식 번호
        xfFormats.push(le16(body, 2));
        break;
      case 0x00fc: { // SST(+CONTINUE)
        const pieces = new Pieces([body.subarray(8), ...continuesAfter(index)]);
        const unique = Math.min(le32(body, 4), MAX_SST);
        for (let item = 0; item < unique; item += 1) {
          try {
            sst.push(unicodeString(pieces));
          } catch {
            break;
          }
        }
        break;
      }
      case 0x00fd: // LABELSST
        put(le16(body, 0), le16(body, 2), sst[le32(body, 6)] ?? "");
        break;
      case 0x0204: // LABEL
      case 0x00d6: // RSTRING
        put(le16(body, 0), le16(body, 2), unicodeString(new Pieces([body.subarray(6)])));
        break;
      case 0x0203: // NUMBER
        put(le16(body, 0), le16(body, 2), numberText(leF64(body, 6), le16(body, 4)));
        break;
      case 0x027e: // RK
        put(le16(body, 0), le16(body, 2), numberText(rkNumber(le32(body, 6)), le16(body, 4)));
        break;
      case 0x00bd: { // MULRK
        const row = le16(body, 0);
        const colFirst = le16(body, 2);
        const count = Math.floor((body.length - 6) / 6);
        for (let item = 0; item < count; item += 1) put(row, colFirst + item, numberText(rkNumber(le32(body, 6 + item * 6)), le16(body, 4 + item * 6)));
        break;
      }
      case 0x0205: // BOOLERR
        put(le16(body, 0), le16(body, 2), body[7] ? "" : body[6] ? "TRUE" : "FALSE");
        break;
      case 0x0006: { // FORMULA: 계산된 값만
        const row = le16(body, 0);
        const col = le16(body, 2);
        pendingFormula = null;
        if (le16(body, 12) === 0xffff) {
          const kind = body[6];
          if (kind === 0) pendingFormula = { row, col };
          else if (kind === 1) put(row, col, body[8] ? "TRUE" : "FALSE");
          else put(row, col, "");
        } else put(row, col, numberText(leF64(body, 6), le16(body, 4)));
        break;
      }
      case 0x0207: // STRING(바로 앞 FORMULA의 글자 값)
        if (pendingFormula) {
          try {
            put(pendingFormula.row, pendingFormula.col, unicodeString(new Pieces([body, ...continuesAfter(index)])));
          } catch {
            // 글자 값을 못 읽으면 빈 칸
          }
          pendingFormula = null;
        }
        break;
      default:
        break;
    }
  }

  const ordered = [...sheets.filter((sheet) => !sheet.hidden), ...sheets.filter((sheet) => sheet.hidden)];
  return ordered.map((sheet) => {
    const grid: string[][] = [];
    for (let row = 0; row <= sheet.maxRow; row += 1) {
      const line = sheet.cells.get(row);
      if (!line) {
        grid.push([]);
        continue;
      }
      const width = Math.max(...line.keys()) + 1;
      grid.push(Array.from({ length: width }, (_, col) => (line.get(col) ?? "").trim()));
    }
    return { name: sheet.name, hidden: sheet.hidden, grid };
  });
}

/** ShortXLUnicodeString(시트 이름: 글자 수 1바이트) */
function unicodeShort(bytes: Uint8Array) {
  if (bytes.length < 2) return "";
  const count = bytes[0];
  const wide = (bytes[1] & 0x01) === 0x01;
  const chars = bytes.subarray(2, 2 + count * (wide ? 2 : 1));
  return wide ? utf16(chars) : latin1(chars);
}
