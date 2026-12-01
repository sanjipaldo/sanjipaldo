import { Moon, Sun } from "lucide-react";
import { toggleTheme, useTheme } from "@/lib/theme";
import "./theme-toggle.css";

// 다크 모드 / 기본 모드 버튼(2026-12-02 관리자 요청, Sellio 위 줄 달·해 버튼처럼): 기본 모드에서는 달, 다크 모드에서는 해.
export function ThemeToggle({ className }: { className?: string }) {
  const theme = useTheme();
  const dark = theme === "dark";
  const label = dark ? "기본 모드로 보기" : "다크 모드로 보기";
  return (
    <button
      type="button"
      className={`theme-toggle${dark ? " is-dark" : ""}${className ? ` ${className}` : ""}`}
      onClick={toggleTheme}
      aria-label={label}
      aria-pressed={dark}
      title={label}
    >
      {dark ? <Sun size={18} strokeWidth={2.1} aria-hidden="true" /> : <Moon size={18} strokeWidth={2.1} aria-hidden="true" />}
    </button>
  );
}
