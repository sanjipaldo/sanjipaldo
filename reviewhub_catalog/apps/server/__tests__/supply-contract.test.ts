// 두고푸드 물품 공급 계약서 공용 규칙(2026-12-29): 동의 문구 · 서명 검사 · 거래 조건표 · 내용 확인값 재료 · 계약서 HTML.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  SUPPLIER_CYCLE_LABELS,
  SUPPLIER_WEEK_STARTS,
  SUPPLIER_WEEK_START_DAY_NAMES,
  weeklyWhenText
} from "@repo/shared/supplier-portal";
import {
  SUPPLY_CONTRACT_AGREE_PHRASE,
  SUPPLY_CONTRACT_COMPANY,
  SUPPLY_CONTRACT_VERSION,
  buildSupplyContractHtml,
  cleanContractParties,
  cleanContractRows,
  contractBusinessNumberText,
  contractLineText,
  isAgreePhraseOk,
  normalizeAgreePhrase,
  sameSupplyContractTerms,
  signatureImageProblem,
  supplyContractCanonicalText,
  supplyContractCycleText,
  supplyContractDateTimeText,
  supplyContractDoc,
  supplyContractSignProblem,
  supplyContractTermRows,
  supplyContractTermsOf
} from "@repo/shared/supply-contract";

// 1×1 투명 PNG
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

describe("동의 문구", () => {
  it("띄어쓰기·끝 마침표는 상관없고, 글자가 다르면 안 됩니다", () => {
    expect(isAgreePhraseOk(SUPPLY_CONTRACT_AGREE_PHRASE)).toBe(true);
    expect(isAgreePhraseOk("  이 공급사   계약서에 동의하였습니다.  ")).toBe(true);
    expect(isAgreePhraseOk("이공급사계약서에동의하였습니다")).toBe(true);
    expect(isAgreePhraseOk("이 공급사 계약서에 동의하였습니다。")).toBe(true);
    expect(isAgreePhraseOk("이 공급사 계약서에 동의합니다")).toBe(false);
    expect(isAgreePhraseOk("공급사 계약서에 동의하였습니다")).toBe(false);
    expect(isAgreePhraseOk("")).toBe(false);
    expect(isAgreePhraseOk(null)).toBe(false);
    expect(normalizeAgreePhrase(" 이 공급사  계약서에 동의하였습니다... ")).toBe(SUPPLY_CONTRACT_AGREE_PHRASE);
  });
});

describe("서명 검사", () => {
  const base = { signerName: "홍길동", signerTitle: "대표", signatureType: "draw" as const, signatureImage: PNG, agreePhrase: SUPPLY_CONTRACT_AGREE_PHRASE };

  it("직접 그린 서명은 PNG 그림이어야 합니다", () => {
    expect(supplyContractSignProblem(base)).toBeNull();
    expect(signatureImageProblem("data:image/jpeg;base64,/9j/4AAQ")).not.toBeNull();
    expect(signatureImageProblem("data:image/png;base64,R0lGODlh")).not.toBeNull();
    expect(signatureImageProblem(`${PNG}<script>`)).not.toBeNull();
    expect(signatureImageProblem(`data:image/png;base64,iVBORw0KGgo${"A".repeat(300_000)}`)).toMatch(/너무 커요/);
    expect(supplyContractSignProblem({ ...base, signatureImage: null })).toMatch(/다시 그려/);
  });

  it("이름 입력 서명은 그림 없이도 되고, 이름·직위·동의 문구를 봅니다", () => {
    expect(supplyContractSignProblem({ ...base, signatureType: "typed", signatureImage: null })).toBeNull();
    expect(supplyContractSignProblem({ ...base, signerName: "  " })).toMatch(/이름을 적어/);
    expect(supplyContractSignProblem({ ...base, signerName: "가".repeat(31) })).toMatch(/30자/);
    expect(supplyContractSignProblem({ ...base, signerName: "<b>홍</b>" })).toMatch(/기호/);
    expect(supplyContractSignProblem({ ...base, signerTitle: "가".repeat(31) })).toMatch(/직위/);
    expect(supplyContractSignProblem({ ...base, signatureType: "stamp" as never })).toMatch(/서명 방법/);
    expect(supplyContractSignProblem({ ...base, agreePhrase: "동의" })).toMatch(/그대로 입력/);
  });
});

describe("거래 조건", () => {
  it("정산 설정을 계약 조건으로(모르는 값은 기본값)", () => {
    expect(supplyContractTermsOf(null)).toEqual({ type: "commission", commissionRate: 10, cycle: "weekly", weekStart: "mon", commissionVatIncluded: true });
    expect(supplyContractTermsOf({ type: "wholesale", commissionRate: 7.25, cycle: "monthly", weekStart: "zzz" }, false)).toEqual({
      type: "wholesale",
      commissionRate: 7.3,
      cycle: "monthly",
      weekStart: "mon",
      commissionVatIncluded: false
    });
    expect(supplyContractTermsOf({ commissionRate: 120 }).commissionRate).toBe(10);
  });

  it("주 정산 글은 공급사 센터 정산 안내와 같은 요일입니다(7가지)", () => {
    for (const ws of SUPPLIER_WEEK_STARTS) {
      const text = supplyContractCycleText("weekly", ws);
      const day = SUPPLIER_WEEK_START_DAY_NAMES[ws];
      // weeklyWhenText = "화요일~월요일 판매분을 다음 주 화요일에"
      const [range] = weeklyWhenText(ws).split(" 판매분");
      expect(text).toBe(`${SUPPLIER_CYCLE_LABELS.weekly}: ${range} 발주분을 다음 주 ${day}에 지급`);
    }
    expect(supplyContractCycleText("monthly")).toContain(SUPPLIER_CYCLE_LABELS.monthly);
    expect(supplyContractCycleText("daily")).toContain(SUPPLIER_CYCLE_LABELS.daily);
  });

  it("같은 계약 조건인지(계약서 글에 안 나오는 칸은 보지 않음)", () => {
    const a = supplyContractTermsOf({ type: "wholesale", cycle: "monthly", weekStart: "tue", commissionRate: 10 });
    expect(sameSupplyContractTerms(a, { ...a, weekStart: "wed", commissionRate: 30, commissionVatIncluded: false })).toBe(true);
    expect(sameSupplyContractTerms(a, { ...a, type: "commission" })).toBe(false);
    const b = supplyContractTermsOf({ type: "commission", cycle: "weekly", weekStart: "tue", commissionRate: 10 });
    expect(sameSupplyContractTerms(b, { ...b, weekStart: "wed" })).toBe(false);
    expect(sameSupplyContractTerms(b, { ...b, commissionRate: 12 })).toBe(false);
    expect(sameSupplyContractTerms(b, { ...b, commissionVatIncluded: false })).toBe(false);
    expect(sameSupplyContractTerms(b, null)).toBe(false);
  });

  it("거래 조건표: 공급사 값 · 빈 계약서(고르는 네모·적는 줄)", () => {
    const filled = supplyContractTermRows(supplyContractTermsOf({ type: "commission", commissionRate: 12.5, cycle: "weekly", weekStart: "thu" }));
    const text = Object.fromEntries(filled.map((row) => [row.key, row.lines.map(contractLineText).join(" / ")]));
    expect(text.type).toBe("판매수수료형");
    expect(text.rate).toBe("물품 대금(배송비 제외)의 12.5%");
    expect(text.cycle).toBe("주 정산: 목요일~수요일 발주분을 다음 주 목요일에 지급");
    expect(text.payout).toBe("물품 대금(판매가 기준) 100% + 배송비");
    const wholesale = Object.fromEntries(supplyContractTermRows(supplyContractTermsOf({ type: "wholesale" })).map((row) => [row.key, row.lines.map(contractLineText).join(" / ")]));
    expect(wholesale.rate).toBe("없음(매입형)");
    expect(wholesale.payout).toBe("물품 대금(공급가 기준) + 배송비");
    const blank = supplyContractTermRows(null);
    expect(blank.find((row) => row.key === "type")?.lines[0].filter((part) => typeof part === "object" && "box" in part)).toHaveLength(2);
    expect(blank.find((row) => row.key === "cycle")?.lines).toHaveLength(3);
    expect(cleanContractRows(JSON.parse(JSON.stringify(filled)))).toEqual(filled);
    expect(cleanContractRows(JSON.parse(JSON.stringify(blank)))).toEqual(blank);
    expect(cleanContractRows("x")).toEqual([]);
    expect(cleanContractRows([{ key: 1 }, null, { key: "a", label: "b", lines: [[{ fill: 999 }, { box: true }, { evil: 1 }, 3]] }])).toEqual([{ key: "a", label: "b", lines: [[{ fill: 40 }, { box: true }]] }]);
  });
});

describe("계약서 글", () => {
  it("조항은 25개이고 공급사에게 보내는 글에 쓰면 안 되는 낱말이 없습니다", () => {
    const doc = supplyContractDoc(SUPPLY_CONTRACT_VERSION);
    expect(doc?.articles).toHaveLength(25);
    expect(doc?.articles.map((article) => article.no)).toEqual(Array.from({ length: 25 }, (_, index) => index + 1));
    expect(supplyContractDoc("1999-01-01")).toBeNull();
    // 공급사 문서에는 다른 회사 시스템 이름을 쓰지 않습니다(설명서 PDF와 같은 규칙)
    const banned = String.fromCharCode(0xbc1c, 0xc8fc, 0xc624, 0xb77c);
    expect(JSON.stringify(doc)).not.toContain(banned);
    expect(buildSupplyContractHtml({ logoSrc: "x.png", paper: true })).not.toContain(banned);
  });

  it("내용 확인값 재료: 조건·당사자가 바뀌면 달라지고, 같으면 같습니다", () => {
    const parties = cleanContractParties({ company: { representative: "김대표", businessNumber: "1234567890", address: "서울" }, supplier: { name: "봄날농원", businessNumber: ["111", "22", "33333"].join("-") } });
    expect(parties.company.name).toBe(SUPPLY_CONTRACT_COMPANY);
    // 숫자 10자리 → "000-00-00000" 모양(시험용 숫자 — 실제 업체 번호 아님)
    expect(parties.company.businessNumber).toMatch(/^\d{3}-\d{2}-\d{5}$/);
    expect(parties.company.businessNumber.replace(/-/g, "")).toBe("1234567890");
    const rows = supplyContractTermRows(supplyContractTermsOf({ type: "commission", commissionRate: 10 }));
    const hash = (value: string | null) => createHash("sha256").update(value ?? "").digest("hex");
    const one = supplyContractCanonicalText({ version: SUPPLY_CONTRACT_VERSION, rows, parties });
    expect(one).toContain("제25조 (기타)");
    expect(one).toContain("봄날농원");
    expect(hash(one)).toBe(hash(supplyContractCanonicalText({ version: SUPPLY_CONTRACT_VERSION, rows: JSON.parse(JSON.stringify(rows)), parties: cleanContractParties(JSON.parse(JSON.stringify(parties))) })));
    const otherRows = supplyContractTermRows(supplyContractTermsOf({ type: "commission", commissionRate: 11 }));
    expect(hash(supplyContractCanonicalText({ version: SUPPLY_CONTRACT_VERSION, rows: otherRows, parties }))).not.toBe(hash(one));
    expect(hash(supplyContractCanonicalText({ version: SUPPLY_CONTRACT_VERSION, rows, parties: { ...parties, supplier: { ...parties.supplier, name: "봄날농원2" } } }))).not.toBe(hash(one));
    expect(supplyContractCanonicalText({ version: "1999-01-01", rows, parties })).toBeNull();
    expect(contractBusinessNumberText("12-3")).toBe("12-3");
  });

  it("HTML: 이름·서명 글자는 안전하게 바꾸고, 서명 그림과 확인값을 넣습니다", () => {
    const parties = cleanContractParties({ supplier: { name: "<img src=x onerror=alert(1)>농원" } });
    const html = buildSupplyContractHtml({
      logoSrc: "https://doogofood.site/assets/brand/doogo-food-logo-color.png",
      rows: supplyContractTermRows(supplyContractTermsOf(null)),
      parties,
      toolbar: true,
      signature: {
        signerName: "홍\"길동",
        signerTitle: null,
        signatureType: "draw",
        signatureImage: PNG,
        signatureText: null,
        agreePhrase: SUPPLY_CONTRACT_AGREE_PHRASE,
        signedAt: "2026-12-29T05:03:00.000Z",
        contentHash: "a".repeat(64)
      }
    });
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;농원");
    expect(html).toContain("홍&quot;길동");
    expect(html).toContain(`src="${PNG}"`);
    expect(html).toContain("a".repeat(64));
    expect(html).toContain("2026년 12월 29일");
    expect(html).toContain("window.print()");
    expect(html).not.toContain("gradient(");
    expect(supplyContractDateTimeText("2026-12-29T15:30:00.000Z")).toBe("2026년 12월 30일 00:30");
    const paper = buildSupplyContractHtml({ logoSrc: "x.png", paper: true });
    expect(paper).toContain("기명날인");
    expect(paper).toContain("(서명 또는 인)");
    expect(paper).not.toContain("toolbar\"><div>");
  });
});
