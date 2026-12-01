// 정확한 날짜 범위 글자(2026-12-02 관리자 요청 "이번 달 매출이면 12월 1일 ~ 12월 31일처럼 정확하게")
import { describe, expect, it } from "vitest";
import { dashboardPeriodRange, displayRange, koreanDate, koreanRange, monthEndKey, shiftDateKey } from "@/lib/date-range-text";

describe("날짜 범위 글자", () => {
  it("이번달은 1일 ~ 마지막 날, 하루는 요일까지", () => {
    expect(koreanRange("2026-12-01", "2026-12-31", { year: true })).toBe("2026년 12월 1일 ~ 12월 31일");
    expect(koreanRange("2026-12-01", "2026-12-31")).toBe("12월 1일 ~ 12월 31일");
    expect(koreanRange("2026-12-02", "2026-12-02", { year: true })).toBe("2026년 12월 2일 (수)");
    expect(koreanRange("2026-11-25", "2026-12-01")).toBe("11월 25일 ~ 12월 1일");
    expect(koreanRange("2025-12-28", "2026-01-03")).toBe("2025년 12월 28일 ~ 2026년 1월 3일");
    expect(koreanDate("2026-12-01", { weekday: true })).toBe("12월 1일 (화)");
    expect(koreanRange("", "2026-12-01")).toBe("");
  });

  it("발주오라 기간별 매출 네 기간(읽은 날 기준) · 달 끝 · 윤년", () => {
    expect(dashboardPeriodRange("today", "2026-12-02")).toEqual({ from: "2026-12-02", to: "2026-12-02" });
    expect(dashboardPeriodRange("yesterday", "2026-12-01")).toEqual({ from: "2026-11-30", to: "2026-11-30" });
    expect(dashboardPeriodRange("thisMonth", "2026-12-02")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(dashboardPeriodRange("lastMonth", "2026-12-02")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(dashboardPeriodRange("lastMonth", "2026-01-15")).toEqual({ from: "2025-12-01", to: "2025-12-31" });
    expect(monthEndKey("2028-02-10")).toBe("2028-02-29");
    expect(monthEndKey("2027-02-10")).toBe("2027-02-28");
    expect(shiftDateKey("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("매출처 TOP·상품별 매출: 이번달·저번달은 그 달 전체, 직접 고른 기간은 그대로", () => {
    expect(displayRange("thisMonth", "2026-12-01", "2026-12-02")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(displayRange("lastMonth", "2026-11-01", "2026-11-30")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(displayRange("custom", "2026-11-10", "2026-11-20")).toEqual({ from: "2026-11-10", to: "2026-11-20" });
  });
});
