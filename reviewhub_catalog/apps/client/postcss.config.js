import tailwindcss from "@tailwindcss/postcss";
import doogoDark from "./scripts/postcss-doogo-dark.mjs";

// doogoDark: 다크 모드(2026-12-02) — CSS 규칙마다 html[data-theme="dark"]용 색 규칙을 저절로 만듭니다(scripts/postcss-doogo-dark.mjs).
export default {
  plugins: [tailwindcss(), doogoDark()],
}
