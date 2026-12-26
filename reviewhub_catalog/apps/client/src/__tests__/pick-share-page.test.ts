// 격주 추천 상품(/pick) 카카오톡 링크 미리보기 페이지(2026-12-25).
// 빌드 때 index.html → pick.html(머리글만 바꿈, scripts/pick-share-page.mjs) · vercel.json /pick → /pick.html · og 그림 1200×630.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PICK_GROUP_KEYS, PICK_GROUPS, PICK_PATH } from "@repo/shared/monthly-picks";
import { PICK_SHARE, pickSharePage } from "../../scripts/pick-share-page.mjs";

const clientRoot = path.resolve(__dirname, "../..");
const indexHtml = readFileSync(path.join(clientRoot, "index.html"), "utf8");

function metaContent(html: string, attr: "name" | "property", key: string) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = html.match(new RegExp(`<meta\\s+${attr}="${escaped}"\\s+content="([^"]*)"`));
  return match ? match[1] : null;
}

// JPEG 크기: SOF0~SOF3(0xFFC0~0xFFC3) 칸의 높이·너비.
function jpegSize(bytes: Buffer) {
  expect(bytes[0]).toBe(0xff);
  expect(bytes[1]).toBe(0xd8);
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) throw new Error(`JPEG 칸 표시가 아님: ${at}`);
    const marker = bytes[at + 1];
    const length = bytes.readUInt16BE(at + 2);
    if (marker >= 0xc0 && marker <= 0xc3) {
      return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
    }
    at += 2 + length;
  }
  throw new Error("JPEG 크기 칸을 찾지 못함");
}

describe("격주 추천 상품 카카오톡 미리보기(pick.html)", () => {
  const page = pickSharePage(indexHtml);

  it("index.html의 머리글을 모두 찾아 바꾼다(빠진 것 없음)", () => {
    expect(page.missing).toEqual([]);
    expect(PICK_SHARE.path).toBe(PICK_PATH);
    expect(page.html).toContain(`<title>${PICK_SHARE.title}</title>`);
    expect(metaContent(page.html, "name", "description")).toBe(PICK_SHARE.description);
    expect(page.html).toContain(`<link rel="canonical" href="https://doogofood.site/pick"`);
  });

  it("og·트위터 머리글은 추천 상품용(그림 1200×630)", () => {
    expect(metaContent(page.html, "property", "og:title")).toBe(PICK_SHARE.title);
    expect(metaContent(page.html, "property", "og:description")).toBe(PICK_SHARE.description);
    // 그림 주소 끝 ?v= 숫자는 그림을 바꿀 때 올림(카카오톡이 예전 그림을 기억하지 않게)
    expect(PICK_SHARE.image).toMatch(/^https:\/\/doogofood\.site\/og-pick\.jpg\?v=\d+$/);
    expect(PICK_SHARE.title).toBe("두고푸드 PICK · 격주 추천 상품");
    expect(metaContent(page.html, "property", "og:image")).toBe(PICK_SHARE.image);
    expect(metaContent(page.html, "property", "og:image:secure_url")).toBe(PICK_SHARE.image);
    expect(metaContent(page.html, "property", "og:image:width")).toBe("1200");
    expect(metaContent(page.html, "property", "og:image:height")).toBe("630");
    expect(metaContent(page.html, "property", "og:image:alt")).toBe(PICK_SHARE.imageAlt);
    expect(metaContent(page.html, "name", "twitter:title")).toBe(PICK_SHARE.title);
    expect(metaContent(page.html, "name", "twitter:description")).toBe(PICK_SHARE.description);
    expect(metaContent(page.html, "name", "twitter:image")).toBe(PICK_SHARE.image);
    // 나머지 og 칸(사이트 이름·종류·그림 형식)은 그대로
    for (const key of ["og:type", "og:site_name", "og:locale", "og:image:type"]) {
      expect(metaContent(page.html, "property", key), key).toBe(metaContent(indexHtml, "property", key));
    }
  });

  it("설명·그림 설명에 묶음 셋(농·축·수산물 · 가공식품 · 건강식품)이 모두 — 회원 전용은 넣지 않음(관리자가 켜고 끔)", () => {
    expect(PICK_GROUP_KEYS).toEqual(["fresh", "processed", "health"]);
    for (const key of PICK_GROUP_KEYS) {
      expect(PICK_SHARE.description, key).toContain(PICK_GROUPS[key].label);
      expect(PICK_SHARE.imageAlt, key).toContain(PICK_GROUPS[key].label);
    }
    expect(PICK_SHARE.description).not.toContain("가공·건강식품");
    expect(PICK_SHARE.description).not.toContain("회원");
    expect(PICK_SHARE.image).toBe("https://doogofood.site/og-pick.jpg?v=4");
  });

  it("og:url은 뺀다 — 카톡 미리보기를 누르면 단톡방 링크의 회차(?set=)를 그대로 연다", () => {
    expect(metaContent(indexHtml, "property", "og:url")).toBe("https://doogofood.site/");
    expect(page.html).not.toContain('property="og:url"');
  });

  it("검색 사이트 소유 확인·구조화 데이터·스크립트·본문은 index.html과 같다", () => {
    for (const key of ["naver-site-verification", "google-site-verification"]) {
      const value = metaContent(indexHtml, "name", key);
      expect(value, key).toBeTruthy();
      expect(metaContent(page.html, "name", key), key).toBe(value);
    }
    const jsonLd = (html: string) => html.match(/<script id="structured-data-jsonld"[\s\S]*?<\/script>/)?.[0];
    expect(jsonLd(page.html)).toBe(jsonLd(indexHtml));
    const scripts = (html: string) => html.match(/<script\b/g)?.length ?? 0;
    expect(scripts(page.html)).toBe(scripts(indexHtml));
    const body = (html: string) => html.slice(html.indexOf("<body"));
    expect(body(page.html)).toBe(body(indexHtml));
    // 바꾼 줄 말고는 그대로(빠진 줄 = og:url 한 줄)
    expect(page.html.split("\n").length).toBe(indexHtml.split("\n").length - 1);
  });

  it("글자는 HTML로 안전하게, $ 글자도 그대로 들어간다", () => {
    const result = pickSharePage(indexHtml, {
      ...PICK_SHARE,
      title: '두고 "PICK" <12월> $& $1',
      description: "A & B",
      imageAlt: "그림 $'"
    });
    expect(result.missing).toEqual([]);
    expect(result.html).toContain("<title>두고 &quot;PICK&quot; &lt;12월&gt; $&amp; $1</title>");
    expect(metaContent(result.html, "property", "og:title")).toBe("두고 &quot;PICK&quot; &lt;12월&gt; $&amp; $1");
    expect(metaContent(result.html, "name", "description")).toBe("A &amp; B");
    expect(metaContent(result.html, "property", "og:image:alt")).toBe("그림 $'");
  });

  it("머리글이 없는 HTML이면 찾지 못한 이름을 알려 준다(빌드는 계속)", () => {
    const result = pickSharePage("<html><head></head><body></body></html>");
    expect(result.html).toBe("<html><head></head><body></body></html>");
    expect(result.missing).toEqual(
      expect.arrayContaining(["title", "name=description", "canonical", "property=og:url", "property=og:image", "name=twitter:image"])
    );
  });

  it("og 그림 public/og-pick.jpg는 1200×630 JPEG", () => {
    const bytes = readFileSync(path.join(clientRoot, "public/og-pick.jpg"));
    expect(jpegSize(bytes)).toEqual({ width: PICK_SHARE.imageWidth, height: PICK_SHARE.imageHeight });
    expect(bytes.length).toBeLessThan(300 * 1024);
  });

  it("vercel.json은 /pick을 pick.html로(전체 화면 규칙보다 먼저) · 빌드 설정은 pick.html을 만든다", () => {
    const vercel = JSON.parse(readFileSync(path.resolve(clientRoot, "../../vercel.json"), "utf8")) as {
      rewrites: Array<{ source: string; destination: string }>;
    };
    const pick = vercel.rewrites.findIndex((rule) => rule.source === "/pick" && rule.destination === "/pick.html");
    const catchAll = vercel.rewrites.findIndex((rule) => rule.destination === "/index.html");
    expect(pick).toBeGreaterThanOrEqual(0);
    expect(catchAll).toBeGreaterThan(pick);
    expect(PICK_SHARE.file).toBe("pick.html");
    const viteConfig = readFileSync(path.join(clientRoot, "vite.config.ts"), "utf8");
    expect(viteConfig).toContain("pickSharePagePlugin(),");
  });
});
