import { Moon, Sun } from "lucide-react";
import { icon3dSrc } from "@/components/icon3d/Icon3D";
import { toggleTheme, useTheme } from "@/lib/theme";
import "./theme-toggle.css";

// 다크 모드 / 기본 모드 버튼(2026-12-02 관리자 요청, Sellio 위 줄 달·해 버튼처럼): 기본 모드에서는 달, 다크 모드에서는 해.
// look="3d"(2026-12-03 관리자·공급사 센터 위 줄): 옆 버튼(발주오라·마스터 관리자)과 같은 칩 모양 + 3D 달·해 그림
// (components/navigation/topbar-tools.css). 공개 화면 위 줄은 지금처럼 선 아이콘(look 없음).
export function ThemeToggle({ className, look = "line" }: { className?: string; look?: "line" | "3d" }) {
  const theme = useTheme();
  const dark = theme === "dark";
  const label = dark ? "기본 모드로 보기" : "다크 모드로 보기";
  const base = look === "3d" ? "topbar-tool is-icon is-theme" : "theme-toggle";
  return (
    <button
      type="button"
      className={`${base}${dark ? " is-dark" : ""}${className ? ` ${className}` : ""}`}
      onClick={toggleTheme}
      aria-label={label}
      aria-pressed={dark}
      title={label}
    >
      {look === "3d"
        ? <img className="topbar-tool-3d" src={icon3dSrc(dark ? "sun" : "crescent-moon")} alt="" width="22" height="22" decoding="async" draggable={false} aria-hidden="true" />
        : dark ? <Sun size={18} strokeWidth={2.1} aria-hidden="true" /> : <Moon size={18} strokeWidth={2.1} aria-hidden="true" />}
    </button>
  );
}
