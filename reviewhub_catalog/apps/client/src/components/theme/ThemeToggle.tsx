import { Moon, Sun } from "lucide-react";
import { toggleTheme, useTheme } from "@/lib/theme";
import "./theme-toggle.css";

// 다크 모드 / 기본 모드 버튼(2026-12-02 관리자 요청, Sellio 위 줄 달·해 버튼처럼): 기본 모드에서는 달, 다크 모드에서는 해.
// look="chip"(2026-12-03 관리자·공급사 센터 위 줄): 옆 버튼(발주오라·마스터 관리자)과 같은 칩 모양(components/navigation/topbar-tools.css).
// 2026-12-03에는 칩 안이 3D 달·해 그림이었고 2026-12-06 관리자 요청("메뉴만 3D, 나머지는 예전 2D로")으로 선 아이콘. 공개 화면 위 줄은 look 없음.
export function ThemeToggle({ className, look = "line" }: { className?: string; look?: "line" | "chip" }) {
  const theme = useTheme();
  const dark = theme === "dark";
  const label = dark ? "기본 모드로 보기" : "다크 모드로 보기";
  const base = look === "chip" ? "topbar-tool is-icon is-theme" : "theme-toggle";
  return (
    <button
      type="button"
      className={`${base}${dark ? " is-dark" : ""}${className ? ` ${className}` : ""}`}
      onClick={toggleTheme}
      aria-label={label}
      aria-pressed={dark}
      title={label}
    >
      {dark
        ? <Sun size={18} strokeWidth={2.1} className={look === "chip" ? "topbar-tool-icon" : undefined} aria-hidden="true" />
        : <Moon size={18} strokeWidth={2.1} className={look === "chip" ? "topbar-tool-icon" : undefined} aria-hidden="true" />}
    </button>
  );
}
