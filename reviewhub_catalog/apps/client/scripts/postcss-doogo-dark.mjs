// 다크 모드 색 규칙을 CSS에서 저절로 만드는 PostCSS 플러그인(2026-12-02 관리자 요청 "DB센터 메인 홈·관리자·공개 화면 전부,
// 버튼만 누르면 다크 모드 / 기본 모드로").
//
// 하는 일: CSS 규칙마다 색이 든 칸(color·background·border·box-shadow·fill …)을 다크용 색으로 바꾼 규칙을 하나 더 만들어
// 바로 뒤에 붙입니다. 새 규칙 선택자는 앞에 html[data-theme="dark"]가 붙어(구체성 +0,1,1) 다크 모드에서만, 원래 규칙보다
// 이기고, 다크 규칙끼리는 원래 규칙과 같은 순서·구체성 관계라 화면의 우선순위가 그대로 유지됩니다.
// - 기본 모드(data-theme 없음·light)는 원래 CSS 그대로입니다.
// - 색 바꾸는 방법(OKLCH 밝기 기준): 바탕(밝은 면 → 남색 어두운 면, 진한 버튼 → 한 단계 밝은 면, 선명한 강조 바탕 → 어두운 같은 색),
//   글자(어두운 글자 → 밝은 글자, 색 글자는 같은 색으로 밝게), 선(밝은 선 → 어두운 선), 그림자(검은 그림자 → 더 진하게, 흰 빛 → 약하게).
// - var(--토큰)은 모든 CSS에서 한 값으로만 정의된 토큰이면 그 값으로 풀어서(쓰는 자리 역할대로) 바꿉니다. --토큰 정의 자체도
//   가장 많이 쓰인 역할로 바꿔 둡니다(풀 수 없는 자리용).
// - 손으로 다듬은 다크 규칙은 src/dark-theme.css(이 플러그인이 건너뜀: 선택자에 data-theme가 있는 규칙·.dark 규칙).
import fs from "node:fs";
import path from "node:path";

export const DARK_PREFIX = 'html[data-theme="dark"]';

// ── 색 계산 ─────────────────────────────────────────────────────────

const NAMED = {
  aliceblue: "#f0f8ff", antiquewhite: "#faebd7", aqua: "#00ffff", aquamarine: "#7fffd4", azure: "#f0ffff", beige: "#f5f5dc", bisque: "#ffe4c4",
  black: "#000000", blanchedalmond: "#ffebcd", blue: "#0000ff", blueviolet: "#8a2be2", brown: "#a52a2a", burlywood: "#deb887", cadetblue: "#5f9ea0",
  chartreuse: "#7fff00", chocolate: "#d2691e", coral: "#ff7f50", cornflowerblue: "#6495ed", cornsilk: "#fff8dc", crimson: "#dc143c", cyan: "#00ffff",
  darkblue: "#00008b", darkcyan: "#008b8b", darkgoldenrod: "#b8860b", darkgray: "#a9a9a9", darkgreen: "#006400", darkgrey: "#a9a9a9", darkkhaki: "#bdb76b",
  darkmagenta: "#8b008b", darkolivegreen: "#556b2f", darkorange: "#ff8c00", darkorchid: "#9932cc", darkred: "#8b0000", darksalmon: "#e9967a",
  darkseagreen: "#8fbc8f", darkslateblue: "#483d8b", darkslategray: "#2f4f4f", darkslategrey: "#2f4f4f", darkturquoise: "#00ced1", darkviolet: "#9400d3",
  deeppink: "#ff1493", deepskyblue: "#00bfff", dimgray: "#696969", dimgrey: "#696969", dodgerblue: "#1e90ff", firebrick: "#b22222", floralwhite: "#fffaf0",
  forestgreen: "#228b22", fuchsia: "#ff00ff", gainsboro: "#dcdcdc", ghostwhite: "#f8f8ff", gold: "#ffd700", goldenrod: "#daa520", gray: "#808080",
  green: "#008000", greenyellow: "#adff2f", grey: "#808080", honeydew: "#f0fff0", hotpink: "#ff69b4", indianred: "#cd5c5c", indigo: "#4b0082",
  ivory: "#fffff0", khaki: "#f0e68c", lavender: "#e6e6fa", lavenderblush: "#fff0f5", lawngreen: "#7cfc00", lemonchiffon: "#fffacd", lightblue: "#add8e6",
  lightcoral: "#f08080", lightcyan: "#e0ffff", lightgoldenrodyellow: "#fafad2", lightgray: "#d3d3d3", lightgreen: "#90ee90", lightgrey: "#d3d3d3",
  lightpink: "#ffb6c1", lightsalmon: "#ffa07a", lightseagreen: "#20b2aa", lightskyblue: "#87cefa", lightslategray: "#778899", lightslategrey: "#778899",
  lightsteelblue: "#b0c4de", lightyellow: "#ffffe0", lime: "#00ff00", limegreen: "#32cd32", linen: "#faf0e6", magenta: "#ff00ff", maroon: "#800000",
  mediumaquamarine: "#66cdaa", mediumblue: "#0000cd", mediumorchid: "#ba55d3", mediumpurple: "#9370db", mediumseagreen: "#3cb371", mediumslateblue: "#7b68ee",
  mediumspringgreen: "#00fa9a", mediumturquoise: "#48d1cc", mediumvioletred: "#c71585", midnightblue: "#191970", mintcream: "#f5fffa", mistyrose: "#ffe4e1",
  moccasin: "#ffe4b5", navajowhite: "#ffdead", navy: "#000080", oldlace: "#fdf5e6", olive: "#808000", olivedrab: "#6b8e23", orange: "#ffa500",
  orangered: "#ff4500", orchid: "#da70d6", palegoldenrod: "#eee8aa", palegreen: "#98fb98", paleturquoise: "#afeeee", palevioletred: "#db7093",
  papayawhip: "#ffefd5", peachpuff: "#ffdab9", peru: "#cd853f", pink: "#ffc0cb", plum: "#dda0dd", powderblue: "#b0e0e6", purple: "#800080",
  rebeccapurple: "#663399", red: "#ff0000", rosybrown: "#bc8f8f", royalblue: "#4169e1", saddlebrown: "#8b4513", salmon: "#fa8072", sandybrown: "#f4a460",
  seagreen: "#2e8b57", seashell: "#fff5ee", sienna: "#a0522d", silver: "#c0c0c0", skyblue: "#87ceeb", slateblue: "#6a5acd", slategray: "#708090",
  slategrey: "#708090", snow: "#fffafa", springgreen: "#00ff7f", steelblue: "#4682b4", tan: "#d2b48c", teal: "#008080", thistle: "#d8bfd8",
  tomato: "#ff6347", turquoise: "#40e0d0", violet: "#ee82ee", wheat: "#f5deb3", white: "#ffffff", whitesmoke: "#f5f5f5", yellow: "#ffff00",
  yellowgreen: "#9acd32"
};

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function parseHex(text) {
  let hex = text.slice(1);
  if (hex.length === 3 || hex.length === 4) hex = hex.split("").map((char) => char + char).join("");
  if (hex.length !== 6 && hex.length !== 8) return null;
  const number = (index) => parseInt(hex.slice(index, index + 2), 16) / 255;
  return { r: number(0), g: number(2), b: number(4), a: hex.length === 8 ? number(6) : 1 };
}

function splitArgs(inner) {
  // "1 2 3 / .5" · "1, 2, 3, .5"
  const [main, alpha] = inner.split("/");
  const parts = main.trim().split(/[\s,]+/).filter(Boolean);
  if (alpha !== undefined) parts.push(alpha.trim());
  return parts;
}

function num(part, scale = 1) {
  if (part === undefined) return null;
  const text = String(part).trim();
  if (text === "none") return 0;
  if (text.endsWith("%")) return (parseFloat(text) / 100) * scale;
  const value = parseFloat(text);
  return Number.isFinite(value) ? value : null;
}

function alphaOf(part) {
  if (part === undefined) return 1;
  const text = String(part).trim();
  if (text.endsWith("%")) return clamp(parseFloat(text) / 100, 0, 1);
  const value = parseFloat(text);
  return Number.isFinite(value) ? clamp(value, 0, 1) : 1;
}

function hslToRgb(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const f = (n) => l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return { r: f(0), g: f(8), b: f(4) };
}

const toLinear = (value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
const fromLinear = (value) => (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055);

function rgbToOklch({ r, g, b }) {
  const lr = toLinear(r), lg = toLinear(g), lb = toLinear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const C = Math.sqrt(A * A + B * B);
  let H = (Math.atan2(B, A) * 180) / Math.PI;
  if (H < 0) H += 360;
  return { L, C, H };
}

function oklchToLinearRgb(L, C, H) {
  const hr = (H * Math.PI) / 180;
  const A = C * Math.cos(hr), B = C * Math.sin(hr);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return {
    r: 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    g: -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    b: -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s
  };
}

const inGamut = ({ r, g, b }) => r >= -0.0005 && r <= 1.0005 && g >= -0.0005 && g <= 1.0005 && b >= -0.0005 && b <= 1.0005;

/** OKLCH → sRGB(0~1), 화면 밖 색이면 채도를 줄여 맞춥니다. */
function oklchToRgb(L, C, H) {
  L = clamp(L, 0, 1);
  let linear = oklchToLinearRgb(L, C, H);
  if (!inGamut(linear)) {
    let low = 0, high = C;
    for (let step = 0; step < 24; step += 1) {
      const mid = (low + high) / 2;
      if (inGamut(oklchToLinearRgb(L, mid, H))) low = mid; else high = mid;
    }
    linear = oklchToLinearRgb(L, low, H);
  }
  return { r: clamp(fromLinear(clamp(linear.r, 0, 1)), 0, 1), g: clamp(fromLinear(clamp(linear.g, 0, 1)), 0, 1), b: clamp(fromLinear(clamp(linear.b, 0, 1)), 0, 1) };
}

/** 색 글자 하나 → {L, C, H, a} (모르는 모양이면 null) */
export function parseColor(text) {
  const value = text.trim().toLowerCase();
  if (value === "transparent") return { L: 0, C: 0, H: 0, a: 0, keyword: true };
  if (value.startsWith("#")) {
    const rgb = parseHex(value);
    return rgb ? { ...rgbToOklch(rgb), a: rgb.a } : null;
  }
  if (NAMED[value]) return { ...rgbToOklch(parseHex(NAMED[value])), a: 1 };
  const fn = /^([a-z]+)\((.*)\)$/s.exec(value);
  if (!fn) return null;
  const [, name, inner] = fn;
  if (inner.includes("var(") || inner.includes("calc(") || inner.includes("from ")) return null;
  const parts = splitArgs(inner);
  if (name === "rgb" || name === "rgba") {
    if (parts.length < 3) return null;
    const channel = (part) => (String(part).trim().endsWith("%") ? num(part, 1) : num(part) / 255);
    const rgb = { r: channel(parts[0]), g: channel(parts[1]), b: channel(parts[2]) };
    if ([rgb.r, rgb.g, rgb.b].some((item) => item === null || !Number.isFinite(item))) return null;
    return { ...rgbToOklch({ r: clamp(rgb.r, 0, 1), g: clamp(rgb.g, 0, 1), b: clamp(rgb.b, 0, 1) }), a: alphaOf(parts[3]) };
  }
  if (name === "hsl" || name === "hsla") {
    if (parts.length < 3) return null;
    const h = parseFloat(parts[0]);
    const s = num(parts[1].endsWith("%") ? parts[1] : `${parts[1]}%`, 1);
    const l = num(parts[2].endsWith("%") ? parts[2] : `${parts[2]}%`, 1);
    if (![h, s, l].every(Number.isFinite)) return null;
    return { ...rgbToOklch(hslToRgb(((h % 360) + 360) % 360, s, l)), a: alphaOf(parts[3]) };
  }
  if (name === "oklch") {
    if (parts.length < 3) return null;
    const L = String(parts[0]).endsWith("%") ? num(parts[0], 1) : num(parts[0]);
    const C = String(parts[1]).endsWith("%") ? num(parts[1], 0.4) : num(parts[1]);
    const H = parseFloat(parts[2]);
    if (![L, C].every((item) => item !== null && Number.isFinite(item))) return null;
    return { L, C, H: Number.isFinite(H) ? H : 0, a: alphaOf(parts[3]) };
  }
  return null;
}

function hex2(value) {
  return Math.round(clamp(value, 0, 1) * 255).toString(16).padStart(2, "0");
}

export function formatColor({ L, C, H, a }) {
  const rgb = oklchToRgb(L, Math.max(0, C), H);
  if (a >= 0.999) return `#${hex2(rgb.r)}${hex2(rgb.g)}${hex2(rgb.b)}`;
  return `rgba(${Math.round(rgb.r * 255)}, ${Math.round(rgb.g * 255)}, ${Math.round(rgb.b * 255)}, ${Math.round(a * 1000) / 1000})`;
}

// ── 역할마다 색 바꾸기 ──────────────────────────────────────────────

// 다크 모드 바탕은 Sellio처럼 남색 톤(관리자 참고 화면): 무채색(회색·흰색·먹색)은 남색 기운을 조금 넣고, 색이 있는 면은 그 색을 지킵니다.
const NAVY_HUE = 258;
const neutral = (C) => C < 0.02;

/** 바탕: 밝은 면 → 남색 어두운 면(흰색 = 카드 면 #121a26 근처), 진한 면 → 한 단계 밝은 면, 선명한 밝은 강조색 → 어두운 같은 색 */
export function darkBackground(color) {
  const { L, C, H, a } = color;
  if (a === 0) return color;
  if (L < 0.3 && a < 1) {
    if (a >= 0.3) return color; // 어둡게 덮는 막(모달 뒤 등)은 그대로
    return { L: 0.93, C: 0.012, H: NAVY_HUE, a: a * 0.9 }; // 살짝 어둡게 하던 면 → 살짝 밝게
  }
  if (L >= 0.6) {
    if (C >= 0.1) return { L: clamp(0.4 + (L - 0.6) * 0.15, 0.4, 0.46), C: C * 0.8, H, a };
    const L2 = 0.222 + (1 - L) * 0.42;
    return neutral(C) ? { L: L2, C: 0.024, H: NAVY_HUE, a } : { L: L2, C: Math.min(C, 0.05) * 0.9, H, a };
  }
  if (L >= 0.45 && C >= 0.1) return { L: Math.min(L, 0.56), C, H, a };
  const L2 = 0.3 + L * 0.35;
  return neutral(C) ? { L: L2, C: 0.026, H: NAVY_HUE, a } : { L: L2, C, H, a };
}

/** 글자: 어두운 글자 → 밝은 글자(색 글자는 같은 색으로 밝게), 이미 밝은 글자(색 바탕 위 흰 글자 등)는 그대로 */
export function darkText(color) {
  const { L, C, H, a } = color;
  if (a === 0 || L >= 0.82) return color;
  const L2 = 0.97 - L * 0.45;
  if (C >= 0.04) return { L: Math.max(L2, 0.76), C, H, a };
  return { L: L2, C: neutral(C) ? 0.014 : C, H: neutral(C) ? NAVY_HUE : H, a };
}

/** 선: 밝은 선 → 어두운 선, 진한 선(먹색 테두리) → 밝은 선, 반투명 검은 선 → 반투명 흰 선 */
export function darkBorder(color) {
  const { L, C, H, a } = color;
  if (a === 0) return color;
  if (L < 0.3 && a < 1) return { L: 0.95, C: 0.012, H: NAVY_HUE, a: Math.min(1, a * 0.7 + 0.05) };
  if (L >= 0.6) {
    if (C >= 0.1) return { L: clamp(L * 0.62, 0.42, 0.62), C: C * 0.8, H, a };
    const L2 = 0.29 + (1 - L) * 0.5;
    return neutral(C) ? { L: L2, C: 0.026, H: NAVY_HUE, a } : { L: L2, C: Math.min(C, 0.05), H, a };
  }
  const L2 = 0.9 - L * 0.4;
  if (C >= 0.04) return { L: Math.max(L2, 0.7), C, H, a };
  return { L: L2, C: 0.016, H: NAVY_HUE, a };
}

/** 그림자: 검은 그림자 → 더 진하게, 색 빛(강조 그림자·포커스 테)은 그대로, 흰 빛 → 아주 약하게 */
export function darkShadow(color) {
  const { L, C, H, a } = color;
  if (a === 0) return color;
  if (L < 0.35) return { L: 0, C: 0, H, a: Math.min(0.85, a * 1.8 + 0.06) };
  if (C >= 0.06) return color;
  return { L: 1, C: 0, H, a: a * 0.1 };
}

const TRANSFORMS = { bg: darkBackground, fg: darkText, border: darkBorder, shadow: darkShadow };

// ── 값 안의 색 찾기 ─────────────────────────────────────────────────

const COLOR_FN = /^(rgba?|hsla?|oklch)$/i;

/** 괄호 짝을 맞춰 함수 끝 위치를 찾습니다. */
function closeIndex(text, open) {
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    const char = text[index];
    if (char === "(") depth += 1;
    else if (char === ")") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

/**
 * 값 안의 색을 바꿉니다. resolve(name) = 토큰 값(풀 수 없으면 null). 반환: { value, changed, colors, unresolved }
 */
export function mapColors(value, transform, resolve, depth = 0) {
  let out = "";
  let changed = false;
  let colors = 0;
  let unresolved = 0;
  let index = 0;
  while (index < value.length) {
    const rest = value.slice(index);
    // url(...)은 건드리지 않음
    const url = /^url\(/i.exec(rest);
    if (url) {
      const end = closeIndex(value, index + 3);
      const stop = end < 0 ? value.length : end + 1;
      out += value.slice(index, stop);
      index = stop;
      continue;
    }
    const fn = /^([a-zA-Z-]+)\(/.exec(rest);
    if (fn) {
      const name = fn[1];
      const open = index + name.length;
      const end = closeIndex(value, open);
      if (end < 0) {
        out += rest;
        break;
      }
      const whole = value.slice(index, end + 1);
      if (COLOR_FN.test(name)) {
        const color = parseColor(whole);
        if (color) {
          const next = transform(color);
          const text = next === color ? whole : formatColor(next);
          if (text !== whole) changed = true;
          out += text;
          colors += 1;
        } else {
          out += whole;
          if (/var\(/.test(whole)) unresolved += 1;
        }
        index = end + 1;
        continue;
      }
      if (name.toLowerCase() === "var") {
        const inner = value.slice(open + 1, end);
        const comma = inner.indexOf(",");
        const tokenName = (comma < 0 ? inner : inner.slice(0, comma)).trim();
        const fallback = comma < 0 ? null : inner.slice(comma + 1).trim();
        let source = null;
        if (depth < 8) {
          const resolved = resolve(tokenName);
          if (typeof resolved === "string") source = resolved;
          else if (resolved === undefined && fallback !== null) source = fallback;
        }
        if (source !== null) {
          const inner2 = mapColors(source, transform, resolve, depth + 1);
          if (inner2.colors > 0 && inner2.unresolved === 0) {
            out += inner2.value;
            changed = true;
            colors += inner2.colors;
            index = end + 1;
            continue;
          }
          if (inner2.colors === 0 && inner2.unresolved === 0) {
            // 색이 없는 토큰(숫자 등)은 그대로
            out += whole;
            index = end + 1;
            continue;
          }
        }
        unresolved += 1;
        out += whole;
        index = end + 1;
        continue;
      }
      // 다른 함수(linear-gradient·drop-shadow·calc …): 안쪽만 바꿈
      const inner = mapColors(value.slice(open + 1, end), transform, resolve, depth);
      out += `${name}(${inner.value})`;
      if (inner.changed) changed = true;
      colors += inner.colors;
      unresolved += inner.unresolved;
      index = end + 1;
      continue;
    }
    const hex = /^#[0-9a-fA-F]{3,8}\b/.exec(rest);
    if (hex && (index === 0 || /[\s,(/]/.test(value[index - 1]))) {
      const color = parseColor(hex[0]);
      if (color) {
        const next = transform(color);
        const text = next === color ? hex[0] : formatColor(next);
        if (text !== hex[0]) changed = true;
        out += text;
        colors += 1;
      } else out += hex[0];
      index += hex[0].length;
      continue;
    }
    const word = /^[a-zA-Z-]+/.exec(rest);
    if (word) {
      const lower = word[0].toLowerCase();
      const before = index === 0 ? " " : value[index - 1];
      if (NAMED[lower] && /[\s,(/]/.test(before)) {
        const color = parseColor(lower);
        const next = transform(color);
        const text = next === color ? word[0] : formatColor(next);
        if (text !== word[0]) changed = true;
        out += text;
        colors += 1;
      } else out += word[0];
      index += word[0].length;
      continue;
    }
    out += value[index];
    index += 1;
  }
  return { value: out, changed, colors, unresolved };
}

// ── 칸(속성)마다 할 일 ──────────────────────────────────────────────

const BORDER_SIDES = /^border(-(top|right|bottom|left|block|inline|block-start|block-end|inline-start|inline-end))?$/;
const BORDER_COLOR = /^border(-(top|right|bottom|left|block|inline|block-start|block-end|inline-start|inline-end))?-color$/;

export function roleOf(prop) {
  const name = prop.toLowerCase();
  if (name === "color" || name === "-webkit-text-fill-color" || name === "caret-color" || name === "fill" || name === "stroke") return "fg";
  if (name === "background" || name === "background-color" || name === "background-image" || name === "stop-color" || name === "flood-color") return "bg";
  if (BORDER_SIDES.test(name) || BORDER_COLOR.test(name) || name === "outline" || name === "outline-color" || name === "column-rule" || name === "column-rule-color"
    || name === "text-decoration" || name === "text-decoration-color" || name === "accent-color" || name === "scrollbar-color") return "border";
  if (name === "box-shadow" || name === "text-shadow" || name === "-webkit-box-shadow" || name === "filter") return "shadow";
  return null;
}

function splitTopLevel(value, separator) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    if (char === "(") depth += 1;
    else if (char === ")") depth -= 1;
    else if (char === separator && depth === 0) {
      parts.push(value.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(value.slice(start));
  return parts;
}

/** 공백으로 나누되 괄호 안은 그대로 */
function splitSpaces(value) {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const char of value) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (/\s/.test(char) && depth === 0) {
      if (current) parts.push(current);
      current = "";
    } else current += char;
  }
  if (current) parts.push(current);
  return parts;
}

function isColorToken(token, resolve) {
  if (/^#[0-9a-f]{3,8}$/i.test(token)) return true;
  const lower = token.toLowerCase();
  if (NAMED[lower] || lower === "transparent" || lower === "currentcolor") return true;
  if (/^(rgba?|hsla?|oklch)\(/i.test(token)) return true;
  const variable = /^var\(\s*(--[\w-]+)/.exec(token);
  if (variable) {
    const resolved = resolve(variable[1]);
    if (resolved) return splitSpaces(resolved.trim()).length === 1 && isColorToken(resolved.trim(), resolve);
    return /(color|bg|background|ink|line|border|text|mute|body|canvas|soft|primary|accent|surface|tint|fg|fill)/i.test(variable[1]);
  }
  return false;
}

/** 풀 수 있는 var(--토큰)을 값으로 바꿉니다(여러 값으로 정의된 토큰은 그대로). */
export function substituteVars(value, resolve, depth = 0) {
  if (depth > 8 || !value.includes("var(")) return value;
  let out = "";
  let index = 0;
  while (index < value.length) {
    const start = value.indexOf("var(", index);
    if (start < 0) {
      out += value.slice(index);
      break;
    }
    out += value.slice(index, start);
    const end = closeIndex(value, start + 3);
    if (end < 0) {
      out += value.slice(start);
      break;
    }
    const inner = value.slice(start + 4, end);
    const comma = inner.indexOf(",");
    const name = (comma < 0 ? inner : inner.slice(0, comma)).trim();
    const fallback = comma < 0 ? null : inner.slice(comma + 1).trim();
    const resolved = resolve(name);
    if (typeof resolved === "string") out += substituteVars(resolved, resolve, depth + 1);
    else if (resolved === undefined && fallback !== null) out += substituteVars(fallback, resolve, depth + 1);
    else out += value.slice(start, end + 1);
    index = end + 1;
  }
  return out;
}

const IMAGE_TOKEN = /^(url|linear-gradient|radial-gradient|conic-gradient|repeating-linear-gradient|repeating-radial-gradient|repeating-conic-gradient|image-set|-webkit-image-set|-webkit-linear-gradient|-webkit-radial-gradient)\(/i;

/**
 * 다크 칸 목록(속성·값). 짧게 쓴 칸(background·border …)은 색 칸만 따로 써서 다른 칸(굵기·위치 등)의 우선순위를 건드리지 않습니다.
 */
export function darkDeclarations(prop, value, resolve, tokenRole) {
  const name = prop.toLowerCase();
  if (name.startsWith("--")) {
    const role = tokenRole(prop) ?? (/gradient\(/i.test(value) ? "bg" : null);
    if (!role) return [];
    const mapped = mapColors(value, TRANSFORMS[role], resolve);
    return mapped.colors > 0 && mapped.changed ? [[prop, mapped.value]] : [];
  }
  const role = roleOf(name);
  if (!role) return [];
  const transform = TRANSFORMS[role];
  const map = (text) => mapColors(text, transform, resolve).value;
  if (name === "background") {
    const keyword0 = value.trim().toLowerCase();
    if (["inherit", "initial", "unset", "revert", "revert-layer"].includes(keyword0)) return [["background-color", keyword0], ["background-image", keyword0]];
    const plain = substituteVars(value, resolve);
    // 풀 수 없는 토큰이 남으면 짧은 칸 그대로(토큰 정의를 다크로 바꿔 둠)
    if (plain.includes("var(")) return [[prop, map(value)]];
    const layers = splitTopLevel(plain, ",");
    let color = "transparent";
    const images = layers.map((layer, index) => {
      const tokens = splitSpaces(layer.trim());
      const image = tokens.find((token) => IMAGE_TOKEN.test(token) || token === "none");
      if (index === layers.length - 1) {
        const found = tokens.find((token) => isColorToken(token, resolve));
        if (found) color = found;
      }
      return image ?? "none";
    });
    return [["background-color", map(color)], ["background-image", images.map((image) => (image === "none" ? "none" : map(image))).join(", ")]];
  }
  if (BORDER_SIDES.test(name) || name === "outline" || name === "column-rule" || name === "text-decoration") {
    const keyword = value.trim().toLowerCase();
    const target = name === "outline" ? "outline-color" : name === "column-rule" ? "column-rule-color" : name === "text-decoration" ? "text-decoration-color" : `${name}-color`;
    if (["inherit", "initial", "unset", "revert", "revert-layer"].includes(keyword)) return [[target, keyword]];
    const found = splitSpaces(substituteVars(value.trim(), resolve)).find((token) => isColorToken(token, resolve));
    if (found) return [[target, map(found)]];
    // 풀 수 없는 토큰(여러 곳에서 다른 값으로 정의된 var)이나 color-mix(…)로 쓴 색은 currentcolor(다크에서는 밝은 글자색 →
    // 하얀 선)로 바꾸지 않고 그 색 그대로 두되 안에 든 색 값만 다크로 바꿉니다(토큰 정의는 정의한 곳에서 따로 다크로 바뀜).
    const colorish = splitSpaces(value.trim()).find((token) => /^(var|color-mix)\(/i.test(token));
    return [[target, colorish ? map(colorish) : "currentcolor"]];
  }
  return [[prop, map(value)]];
}

// ── 토큰(--이름) 표 ──────────────────────────────────────────────────

function listCssFiles(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listCssFiles(full));
    else if (entry.name.endsWith(".css")) files.push(full);
  }
  return files;
}

/** src 아래 모든 CSS에서 --토큰 값과 쓰이는 역할을 셉니다(가벼운 글자 읽기 — 주석은 지움). */
export function scanTokens(srcDir) {
  const values = new Map();
  const roles = new Map();
  for (const file of listCssFiles(srcDir)) {
    const text = fs.readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const match of text.matchAll(/(--[\w-]+)\s*:\s*([^;{}]+)[;}]/g)) {
      const [, name, raw] = match;
      const value = raw.replace(/!important/i, "").trim().replace(/\s+/g, " ");
      if (!values.has(name)) values.set(name, new Set());
      values.get(name).add(value);
    }
    for (const match of text.matchAll(/(^|[;{\s])([a-zA-Z-]+)\s*:\s*([^;{}]*var\(--[^;{}]*)[;}]/g)) {
      const prop = match[2];
      const role = roleOf(prop);
      if (!role) continue;
      for (const used of match[3].matchAll(/var\(\s*(--[\w-]+)/g)) {
        const name = used[1];
        if (!roles.has(name)) roles.set(name, { bg: 0, fg: 0, border: 0, shadow: 0 });
        roles.get(name)[role] += 1;
      }
    }
  }
  return { values, roles };
}

export function createResolver(table) {
  return (name) => {
    const set = table.values.get(name);
    if (!set) return undefined;
    if (set.size !== 1) return null;
    return [...set][0];
  };
}

export function createTokenRole(table) {
  return (name) => {
    const counts = table.roles.get(name);
    if (!counts) return null;
    const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    return best && best[1] > 0 ? best[0] : null;
  };
}

// ── 선택자 ───────────────────────────────────────────────────────────

export function darkSelector(selector) {
  const text = selector.trim();
  if (/^:root\b/.test(text)) return `${DARK_PREFIX}${text.slice(5)}`;
  if (/^html\b/.test(text)) return `${DARK_PREFIX}${text.slice(4)}`;
  return `${DARK_PREFIX} ${text}`;
}

function skipRule(rule) {
  const selector = rule.selector || "";
  if (!selector || selector.includes("data-theme") || /(^|[\s,>+~(])\.dark\b/.test(selector) || selector.includes("&")) return true;
  for (let parent = rule.parent; parent; parent = parent.parent) {
    if (parent.type === "rule") return true; // 중첩 규칙은 건너뜀
    if (parent.type === "atrule" && /keyframes|font-face|page|property|counter-style/i.test(parent.name)) return true;
  }
  return false;
}

// ── PostCSS 플러그인 ────────────────────────────────────────────────

export default function doogoDark(options = {}) {
  const srcDir = options.srcDir ?? path.resolve(path.dirname(new URL(import.meta.url).pathname), "../src");
  let table = null;
  let resolve = null;
  let tokenRole = null;
  const load = () => {
    table = scanTokens(srcDir);
    resolve = createResolver(table);
    tokenRole = createTokenRole(table);
  };
  return {
    postcssPlugin: "postcss-doogo-dark",
    Once(root) {
      const file = root.source?.input?.file ?? "";
      if (!file || file.includes("node_modules") || !file.startsWith(srcDir)) return;
      if (file.endsWith("dark-theme.css")) return;
      // 개발 서버에서 CSS를 고치면 토큰 표도 새로 읽습니다(파일마다 한 번 — 가벼움).
      load();
      root.walkRules((rule) => {
        if (skipRule(rule)) return;
        const out = [];
        rule.each((node) => {
          if (node.type !== "decl") return;
          for (const [prop, value] of darkDeclarations(node.prop, node.value, resolve, tokenRole)) {
            out.push(node.clone({ prop, value, important: node.important }));
          }
        });
        if (out.length === 0) return;
        const dark = rule.clone({ selectors: rule.selectors.map(darkSelector) });
        dark.removeAll();
        for (const decl of out) dark.append(decl);
        rule.after(dark);
      });
    }
  };
}
doogoDark.postcss = true;
