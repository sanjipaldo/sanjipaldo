#!/usr/bin/env node
// 두고푸드 물품 공급 계약서 빈 양식 PDF(A4)를 만듭니다: packages/shared/src/supply-contract.ts의 조항·거래 조건표·HTML
// (buildSupplyContractHtml paper) → Chromium PDF. 공급사가 입점 전에 미리 읽어 보는 계약서이고, 공급사 센터 첫 로그인 서명 창·
// 서명한 계약서 보기와 같은 조항(버전 SUPPLY_CONTRACT_VERSION)을 씁니다.
// 사용: node scripts/render-supply-contract-pdf.mjs [출력 PDF 경로] [--png <쪽 그림 폴더>]
//   --png 를 붙이면 확인용으로 쪽마다 PNG도 저장합니다(pdftoppm이 있을 때).
// 준비: Node 22.18 이상(형식 지우기로 .ts를 바로 불러옴) · Playwright(크로미움). 저장소 의존성이 아니면 PLAYWRIGHT_MODULE=<설치 경로>로
//       알려 줍니다. 글꼴은 Pretendard(SIL OFL)를 씁니다. PRETENDARD_DIR=<Pretendard 글꼴 폴더(패키지의 dist/public/static)>가 없으면
//       npm에서 받아 임시 폴더에 둡니다. TTF(alternative/)를 먼저 씁니다 — OTF는 PDF에 Type 3 글꼴로 들어가 흐려 보일 수 있어요.
// 회사 대표자·사업자등록번호·주소와 공급사 칸·거래 조건은 적는 줄로 둡니다(코드에 넣지 않음).
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const contractModule = path.join(root, "packages/shared/src/supply-contract.ts");
const logoPath = path.join(root, "apps/client/public/assets/brand/doogo-food-logo-color.png");
const args = process.argv.slice(2);
const pngIndex = args.indexOf("--png");
const pngDir = pngIndex >= 0 ? path.resolve(args[pngIndex + 1] || path.join(tmpdir(), "doogo-supply-contract-png")) : null;
const outArg = args.find((arg, index) => !arg.startsWith("--") && (pngIndex < 0 || index !== pngIndex + 1));
const outPdf = path.resolve(outArg || path.join(tmpdir(), "doogo-food-supply-contract.pdf"));
const PRETENDARD_VERSION = "1.3.9";
const FONT_WEIGHTS = [[400, "Regular"], [700, "Bold"], [800, "ExtraBold"]];
// 공급사에게 보이는 문서라 주문 프로그램 이름이 들어가면 멈춥니다(이 파일에도 그 이름을 쓰지 않으려고 글자 번호로 만듦).
const HIDDEN_PROGRAM_NAME = String.fromCharCode(0xbc1c, 0xc8fc, 0xc624, 0xb77c);

function loadPlaywright() {
  for (const id of [process.env.PLAYWRIGHT_MODULE, "playwright"].filter(Boolean)) {
    try {
      return require(id);
    } catch {
      // 다음 후보를 찾습니다.
    }
  }
  throw new Error("playwright를 찾지 못했습니다. PLAYWRIGHT_MODULE=<playwright 설치 경로>로 알려 주세요.");
}

function fontDir() {
  if (process.env.PRETENDARD_DIR) return path.resolve(process.env.PRETENDARD_DIR);
  const cache = path.join(tmpdir(), `doogo-pretendard-${PRETENDARD_VERSION}`);
  const dir = path.join(cache, "package/dist/public/static");
  if (!existsSync(path.join(dir, "Pretendard-Bold.otf"))) {
    mkdirSync(cache, { recursive: true });
    execFileSync("npm", ["pack", `pretendard@${PRETENDARD_VERSION}`, "--silent"], { cwd: cache, stdio: ["ignore", "pipe", "inherit"] });
    execFileSync("tar", ["-xzf", `pretendard-${PRETENDARD_VERSION}.tgz`], { cwd: cache });
  }
  return dir;
}

// TrueType(.ttf, 패키지 alternative 폴더)를 먼저 씁니다. 크로미움은 .otf(CFF) 글꼴을 Type 3로 넣어 PDF 뷰어에서 글자가 흐리게 보일 수 있습니다.
function fontFile(dir, name) {
  const candidates = [path.join(dir, "alternative", `Pretendard-${name}.ttf`), path.join(dir, `Pretendard-${name}.ttf`), path.join(dir, `Pretendard-${name}.otf`)];
  const found = candidates.find((file) => existsSync(file));
  if (!found) throw new Error(`Pretendard-${name} 글꼴 파일을 찾지 못했습니다(${dir}).`);
  return found;
}

const contract = await import(pathToFileURL(contractModule).href);
const { SUPPLY_CONTRACT_AGREE_PHRASE, SUPPLY_CONTRACT_TITLE, SUPPLY_CONTRACT_VERSION, buildSupplyContractHtml } = contract;
const fonts = fontDir();
const fontFaceCss = FONT_WEIGHTS
  .map(([weight, name]) => `@font-face { font-family: "Pretendard"; font-weight: ${weight}; src: url("${pathToFileURL(fontFile(fonts, name)).href}"); }`)
  .join("\n");
const logoSrc = `data:image/png;base64,${readFileSync(logoPath).toString("base64")}`;
const guideNote = "입점 전에 미리 확인하실 수 있도록 드리는 표준 계약서입니다. 입점이 확정되면 공급사 센터에 처음 로그인할 때 같은 내용의 계약서에 "
  + `전자서명(직접 그린 서명 또는 이름 입력)하고 '${SUPPLY_CONTRACT_AGREE_PHRASE}'를 입력하면 입점이 마무리됩니다. `
  + "공급사별 거래 형태·판매 수수료율·정산 주기는 끝의 [별표] 거래 조건표에 적습니다.";
// PDF에만 더하는 꾸밈: 쪽 아래 문서 이름·쪽 번호(인쇄 창에는 브라우저가 따로 붙이므로 공용 CSS에 넣지 않음) · 안내 칸은 차분한 회색 ·
// 로고 조금 크게 · [별표] 거래 조건표는 새 쪽에서 시작해 표와 서명 칸이 한 쪽에 모이게(표가 두 쪽으로 갈라지지 않음).
const pdfCss = `
@page {
  @bottom-left { content: "${SUPPLY_CONTRACT_TITLE} · 버전 ${SUPPLY_CONTRACT_VERSION}"; font-family: Pretendard, sans-serif; font-size: 7.5pt; color: #8a958d; }
  @bottom-right { content: counter(page) " / " counter(pages); font-family: Pretendard, sans-serif; font-size: 7.5pt; color: #8a958d; }
}
.draft { border-color: #d7ded8; background: #f6f8f7; color: #36443a; }
.head img { height: 34px; }
.schedule { break-before: page; margin-top: 0; }
`;
const html = buildSupplyContractHtml({ version: SUPPLY_CONTRACT_VERSION, paper: true, logoSrc, fontFaceCss, draftNote: guideNote })
  .replace("</head>", `<style>${pdfCss}</style></head>`);
if (html.includes(HIDDEN_PROGRAM_NAME)) throw new Error("공급사에게 보이는 계약서에는 주문 프로그램 이름을 쓰지 않습니다.");
// 그라데이션은 일부 PDF 뷰어(휴대폰 등)가 분홍색으로 잘못 그립니다(설명서 PDF와 같은 규칙). 단색·선으로만 꾸밉니다.
if (/gradient\(/i.test(html)) throw new Error("계약서에는 그라데이션(linear/radial-gradient)을 쓰지 않습니다. 단색으로 바꿔 주세요.");
const workDir = path.join(tmpdir(), "doogo-supply-contract-render");
mkdirSync(workDir, { recursive: true });
const htmlPath = path.join(workDir, "supply-contract.html");
writeFileSync(htmlPath, html);

const { chromium } = loadPlaywright();
const browser = await chromium.launch();
try {
  // A4 폭(210mm)에서 좌우 여백(15mm씩)을 뺀 글 칸 폭 = 180mm ≈ 681px. 인쇄 모양으로 넘침을 확인합니다.
  const page = await browser.newPage({ viewport: { width: 681, height: 960 } });
  const failed = [];
  page.on("requestfailed", (request) => failed.push(request.url().slice(0, 120)));
  await page.emulateMedia({ media: "print" });
  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "load" });
  await page.evaluate(async (weights) => {
    await Promise.all(weights.map((weight) => document.fonts.load(`${weight} 12px Pretendard`, "가")));
    await document.fonts.ready;
  }, FONT_WEIGHTS.map(([weight]) => weight));
  if (failed.length) throw new Error(`불러오지 못한 파일: ${failed.join(", ")}`);
  const check = await page.evaluate(() => {
    const doc = document.querySelector(".doc");
    const box = doc.getBoundingClientRect();
    const text = document.body.innerText;
    return {
      missingFonts: [...document.fonts].filter((font) => font.status !== "loaded").map((font) => `${font.family} ${font.weight}`),
      brokenImages: [...document.images].filter((img) => !img.complete || img.naturalWidth === 0).length,
      overflow: [...doc.querySelectorAll("*")].filter((el) => el.getBoundingClientRect().right > box.right + 0.5).map((el) => el.className || el.tagName).slice(0, 8),
      badText: ["undefined", "NaN", "[object Object]", "null"].filter((word) => text.includes(word)),
      articles: document.querySelectorAll(".article").length,
      termRows: document.querySelectorAll("table.terms tr").length
    };
  });
  if (check.missingFonts.length) throw new Error(`글꼴을 불러오지 못했습니다: ${check.missingFonts.join(", ")}`);
  if (check.brokenImages) throw new Error("로고 그림을 불러오지 못했습니다.");
  if (check.badText.length) throw new Error(`계약서 글에 빈 값 표시가 있습니다: ${check.badText.join(", ")}`);
  if (check.overflow.length) throw new Error(`글 칸 밖으로 넘친 요소: ${check.overflow.join(", ")}`);
  mkdirSync(path.dirname(outPdf), { recursive: true });
  await page.pdf({ path: outPdf, preferCSSPageSize: true, printBackground: true });
  const bytes = readFileSync(outPdf);
  const raw = bytes.toString("latin1");
  const shadings = (raw.match(/\/ShadingType/g) ?? []).length;
  if (shadings) throw new Error(`PDF에 그라데이션(shading) ${shadings}개가 들어 있습니다. 일부 뷰어에서 분홍색으로 보이니 없애 주세요.`);
  const pages = (raw.match(/\/Type\s*\/Page(?![a-zA-Z])/g) ?? []).length;
  console.log(`PDF ${pages}쪽 · 조항 ${check.articles}개 · 거래 조건 ${check.termRows}줄 · ${(bytes.length / 1024).toFixed(0)}KB · 그라데이션 없음 → ${outPdf}`);
  if (pngDir) {
    mkdirSync(pngDir, { recursive: true });
    try {
      execFileSync("pdftoppm", ["-r", "110", "-png", outPdf, path.join(pngDir, "page")], { stdio: ["ignore", "ignore", "pipe"] });
      const files = readdirSync(pngDir).filter((name) => name.startsWith("page") && name.endsWith(".png"));
      console.log(`쪽 그림 ${files.length}장 → ${pngDir}`);
    } catch {
      console.warn("pdftoppm이 없어 쪽 그림을 건너뜁니다(PDF는 만들었습니다).");
    }
  }
} finally {
  await browser.close();
}
