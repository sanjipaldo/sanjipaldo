// 예전 엑셀(.xls · BIFF8) 읽기(2026-12-16 관리자 "홈택스에서 바로 받은 매입 세금계산서 — xls로 업로드 가능하게"). 진짜 홈택스 파일 대신 가짜 자료로
// 만든 .xls(_test/xls-writer.ts)로 시험합니다:
//  · 홈택스 매입 목록 모양(우리 사업자 줄 · 합계 줄 · 제목 줄 · 머리 줄 · 날짜 글자 · 금액 숫자) — '세금계산서' 시트 먼저 · 숨긴 시트는 뒤
//  · 글자 표(SST)가 CONTINUE로 끊김(글자 사이 — 새 조각 첫 바이트가 글자 폭 · 한글 → 영문 · 글자와 글자 사이)
//  · 작은 파일(4,096바이트 아래 — 작은 스트림) · 큰 파일(512바이트 섹터 여러 개)
//  · 숫자: NUMBER · RK(정수 · ×100) · MULRK · 날짜 서식(기본 14 · 직접 만든 yyyy-mm-dd · 1904 날짜) · 수식 결과(글자 · 숫자 · 참거짓) · LABEL · 참거짓 칸
//  · 읽지 못하는 파일: 엑셀 95(BIFF5) · 암호 · 끝까지 받지 못한 파일 · 다른 파일 · 'Workbook'이 없는 복합 문서
import { describe, expect, it } from "vitest";
import { parseReconcileImport } from "@repo/shared/reconcile-import";
import { buildWorkbookStream, buildXls, compoundFile } from "../_test/xls-writer";
import { XlsReadError, isXlsFile, xlsSheets } from "../services/xls-grid";

// 홈택스 '매입 전자(수정) 세금계산서 목록조회' 엑셀과 같은 줄 순서(가짜 사업자·가짜 승인번호)
const HOMETAX_ROWS = [
  ["사업자등록번호", "111-22-33333", "상호", "가짜두고"],
  [],
  ["합계금액", 1_100_000, "공급가액", 1_000_000, "세액", 100_000],
  [],
  ["매입 전자(수정) 세금계산서 목록조회"],
  ["작성일자", "승인번호", "발급일자", "전송일자", "공급자사업자등록번호", "종사업장번호", "상호", "대표자명", "공급받는자사업자등록번호", "합계금액", "공급가액", "세액", "전자세금계산서 분류", "전자세금계산서종류", "품목명"],
  ["2026-01-02", "20260102-10000000-0000a1b2", "2026-01-02", "2026-01-03", "220-81-00001", "", "가짜농원", "김가짜", "111-22-33333", 550_000, 500_000, 50_000, "일반", "일반", "사과"],
  ["2026-02-27", "20260227-10000000-0000c3d4", "2026-02-27", "2026-02-28", "333-81-00002", "", "가짜상회", "이가짜", "111-22-33333", 550_000, 500_000, 50_000, "수정", "일반", "배"]
];

describe("예전 엑셀(.xls) 읽기 — 가짜 자료로 만든 BIFF8", () => {
  it("홈택스 매입 목록 모양: 보이는 시트 먼저(숨긴 시트는 뒤) · 날짜는 글자 그대로 · 금액은 숫자 · 출금 대조 칸 읽기까지", () => {
    const bytes = buildXls([
      { name: "숨긴 시트", hidden: true, rows: [["안 보이는 시트"]] },
      { name: "세금계산서", rows: HOMETAX_ROWS },
      { name: "품목", rows: [["품목일자", "품목명"], ["2026-01-02", "사과"]] }
    ]);
    expect(isXlsFile(bytes)).toBe(true);
    const sheets = xlsSheets(bytes);
    expect(sheets.map((sheet) => [sheet.name, sheet.hidden])).toEqual([["세금계산서", false], ["품목", false], ["숨긴 시트", true]]);
    const grid = sheets[0].grid;
    expect(grid[1]).toEqual([]);
    expect(grid[2]).toEqual(["합계금액", "1100000", "공급가액", "1000000", "세액", "100000"]);
    expect(grid[6]).toEqual(["2026-01-02", "20260102-10000000-0000a1b2", "2026-01-02", "2026-01-03", "220-81-00001", "", "가짜농원", "김가짜", "111-22-33333", "550000", "500000", "50000", "일반", "일반", "사과"]);
    const parsed = parseReconcileImport(grid, { ourCorpNum: "1112233333" });
    expect(parsed.kind).toBe("invoices");
    expect(parsed.headerLine).toBe(6);
    expect(parsed.rows.map((row) => [row.line, "approvalNo" in row ? row.approvalNo : "", "total" in row ? row.total : 0])).toEqual([
      [7, "20260102100000000000a1b2", 550_000],
      [8, "20260227100000000000c3d4", 550_000]
    ]);
  });

  it("글자 표(SST)가 CONTINUE로 끊김: 한글 글자 사이에서 끊기고 남은 글자는 영문 폭 · 남은 한글을 넓은 폭으로 · 글자와 글자 사이에서 끊김", () => {
    const rows = [["(주)가짜유통ABC", "가짜농원 사과 10kg", "끝 글자"]];
    // 1) 첫 글자 '(주)가짜유통' 뒤에서 끊고 남은 'ABC'는 1바이트 폭
    const narrow = xlsSheets(buildXls([{ name: "Sheet1", rows }], { sstSplit: { string: 0, chars: 7, secondWide: false } }))[0].grid;
    expect(narrow[0]).toEqual(["(주)가짜유통ABC", "가짜농원 사과 10kg", "끝 글자"]);
    // 2) 둘째 글자 '가짜' 뒤에서 끊고 남은 '농원 사과 10kg'은 2바이트 폭
    const wide = xlsSheets(buildXls([{ name: "Sheet1", rows }], { sstSplit: { string: 1, chars: 2 } }))[0].grid;
    expect(wide[0]).toEqual(["(주)가짜유통ABC", "가짜농원 사과 10kg", "끝 글자"]);
    // 3) 셋째 글자 앞에서 끊김(새 조각이 글자 머리로 시작 — 폭 바이트 없음)
    const between = xlsSheets(buildXls([{ name: "Sheet1", rows }], { sstBreakBefore: 2 }))[0].grid;
    expect(between[0]).toEqual(["(주)가짜유통ABC", "가짜농원 사과 10kg", "끝 글자"]);
  });

  it("작은 파일(작은 스트림 · 64바이트 조각)과 큰 파일(512바이트 섹터 여러 개) 모두", () => {
    const small = buildWorkbookStream([{ name: "작은", rows: [["가"], [1]] }]);
    expect(small.length).toBeLessThan(4096);
    expect(xlsSheets(compoundFile(small))[0].grid).toEqual([["가"], ["1"]]);
    const rows = Array.from({ length: 900 }, (_, index) => [`줄${index}`, index * 1000 + 0.5]);
    const big = buildWorkbookStream([{ name: "큰", rows }]);
    expect(big.length).toBeGreaterThan(4096 * 4);
    const grid = xlsSheets(compoundFile(big))[0].grid;
    expect(grid).toHaveLength(900);
    expect(grid[899]).toEqual(["줄899", "899000.5"]);
    // 줄 수 제한
    expect(xlsSheets(compoundFile(big), { maxRows: 10 })[0].grid).toHaveLength(10);
  });

  it("숫자·날짜·수식: NUMBER · RK(정수 · ×100) · MULRK · 기본 날짜 서식(14) · 직접 만든 yyyy-mm-dd · 1904 날짜 · 수식 결과 · LABEL · 참거짓", () => {
    const rows = [
      [1_098_499, 12.34, -5, 0.1],
      [{ date: "2026-08-31" }, { date: "2026-01-02", format: "custom" as const }, { label: "옛 글자 칸" }, { bool: true }],
      [{ formula: "수식 글자" }, { formula: 3_000 }, { formula: true }, "끝"]
    ];
    for (const numbers of ["number", "rk", "mulrk"] as const) {
      const grid = xlsSheets(buildXls([{ name: "칸", rows }], { numbers }))[0].grid;
      expect(grid, numbers).toEqual([
        ["1098499", "12.34", "-5", "0.1"],
        ["2026-08-31", "2026-01-02", "옛 글자 칸", "TRUE"],
        ["수식 글자", "3000", "TRUE", "끝"]
      ]);
    }
    const mac = xlsSheets(buildXls([{ name: "칸", rows: [[{ date: "2026-08-31" }]] }], { date1904: true }))[0].grid;
    expect(mac).toEqual([["2026-08-31"]]);
  });

  it("읽지 못하는 파일: 엑셀 95(BIFF5) · 암호 · 끝까지 받지 못한 파일 · 엑셀이 아닌 파일 · 시트가 없는 복합 문서", () => {
    const message = (bytes: Uint8Array) => {
      try {
        xlsSheets(bytes);
        return "읽음";
      } catch (error) {
        expect(error).toBeInstanceOf(XlsReadError);
        return (error as Error).message;
      }
    };
    expect(message(buildXls([{ name: "옛날", rows: [["가"]] }], { biff5: true }))).toContain("엑셀 95 이전");
    expect(message(buildXls([{ name: "암호", rows: [["가"]] }], { encrypted: true }))).toContain("암호가 걸린");
    const whole = buildXls([{ name: "잘림", rows: [["가"]] }]);
    expect(message(whole.subarray(0, 300))).toContain("손상");
    expect(message(whole.subarray(0, 10))).toContain("손상");
    expect(message(new TextEncoder().encode("거래일시,출금\n2026-01-01,1000"))).toContain("엑셀(.xls) 파일이 아니에요");
    expect(message(buildXls([{ name: "시트", rows: [["가"]] }], { streamName: "Other" }))).toContain("시트가 없음");
    expect(isXlsFile(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]))).toBe(false);
  });
});
