// 다크 모드 자동 규칙(scripts/postcss-doogo-dark.mjs)의 색 바꾸기 규칙 몇 가지(2026-12-02).
import { describe, expect, it } from "vitest";
// @ts-expect-error — 빌드 도구용 .mjs(타입 없음)
import { darkDeclarations, darkSelector } from "../../scripts/postcss-doogo-dark.mjs";

const resolveNone = () => undefined;
const roleNone = () => null;

describe("다크 모드 자동 규칙", () => {
  it("밝은 테두리는 어두운 테두리로, 선택자 앞에는 html[data-theme=dark]", () => {
    const [[prop, value]] = darkDeclarations("border", "1px solid #e0e7ef", resolveNone, roleNone);
    expect(prop).toBe("border-color");
    expect(value).not.toBe("#e0e7ef");
    expect(value).not.toBe("currentcolor");
    expect(darkSelector(".ahb-widget > .admin-card")).toBe('html[data-theme="dark"] .ahb-widget > .admin-card');
    expect(darkSelector(":root")).toBe('html[data-theme="dark"]');
  });

  it("테두리 색이 풀 수 없는 var(…)·color-mix(…)면 글자색(currentcolor — 다크에서는 하얀 선)으로 바꾸지 않고 그 색 그대로", () => {
    expect(darkDeclarations("border-bottom", "1px solid var(--ahb-rule)", resolveNone, roleNone)).toEqual([["border-bottom-color", "var(--ahb-rule)"]]);
    const [[prop, value]] = darkDeclarations("border", "1px solid color-mix(in srgb,var(--weather-accent) 42%,#fff)", resolveNone, roleNone);
    expect(prop).toBe("border-color");
    expect(value).toMatch(/^color-mix\(in srgb,var\(--weather-accent\) 42%,#/);
    expect(value).not.toContain("#fff)");
    // 색이 아예 없는 짧은 칸은 예전처럼 currentcolor(브라우저 기본과 같음)
    expect(darkDeclarations("border", "1px solid", resolveNone, roleNone)).toEqual([["border-color", "currentcolor"]]);
  });
});
