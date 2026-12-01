// 발주오라 동기화 화면 접기 칸('처음 한 번: 책갈피 만들기'·'자세히') 레이아웃(2026-12-02 관리자 신고 "펼치면 디자인 레이아웃이 다 깨진다").
// 원인: 예전 '발주오라 연동' 화면의 .bj-more { display: flex } 규칙(wise-theme.css)이 같은 이름의 새 접기 칸에 겹쳐,
// 펼치면 제목줄(summary)과 내용이 좌우로 갈라지고 휴대폰에서 가로로 넘쳤습니다. 이름을 bj-fold로 바꾸고 block으로 둡니다.
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const src = path.resolve(__dirname, "..");

// 주석은 빼고 규칙만 봅니다
const rules = (file: string) => readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return name === "__tests__" ? [] : cssFiles(full);
    return name.endsWith(".css") ? [full] : [];
  });
}

describe("동기화 화면 접기 칸(bj-fold)", () => {
  it("접기 칸은 bj-fold 이름만 쓰고, 그 규칙은 baljuora-simple-sync.css 한 곳에만 있어요(display: block)", () => {
    const page = readFileSync(path.join(src, "pages/admin/BaljuoraSyncAdmin.tsx"), "utf8");
    expect(page).toContain('<details className="bj-fold bj-guide"');
    expect(page).toContain('<details className="bj-fold bj-advanced"');
    expect(page).not.toMatch(/bj-more/);
    const owners = cssFiles(src).filter((file) => /\.bj-fold\b/.test(rules(file))).map((file) => path.relative(src, file));
    expect(owners).toEqual([path.join("pages", "admin", "baljuora-simple-sync.css")]);
    const css = readFileSync(path.join(src, "pages/admin/baljuora-simple-sync.css"), "utf8");
    expect(css).toMatch(/\.bj-fold \{ display: block;/);
  });

  it("예전 화면의 .bj-more(display:flex) 규칙은 남아 있지 않아요", () => {
    for (const file of cssFiles(src)) expect(rules(file), path.relative(src, file)).not.toMatch(/\.bj-more\b/);
  });
});
