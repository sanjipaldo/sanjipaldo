import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { useEffect } from "react"
import { useTheme } from "@/lib/theme"
import { releaseCancelledToastTouch } from "@/lib/toast-touch"
import { Toaster as Sonner, type ToasterProps } from "sonner"

const Toaster = ({ ...props }: ToasterProps) => {
  // 알림 창 색도 DB센터 다크 모드 / 기본 모드를 따릅니다(2026-12-02, 예전: 휴대폰 시스템 설정).
  const theme = useTheme()
  // 휴대폰에서 알림을 누른 손가락이 취소되면 알림이 멈춰 주변 탭을 막는 sonner 문제를 풉니다(2026-12-06, lib/toast-touch.ts).
  useEffect(() => releaseCancelledToastTouch(), [])

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      className="toaster group"
      icons={{
        success: <CircleCheckIcon className="size-4" />,
        info: <InfoIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4" />,
        error: <OctagonXIcon className="size-4" />,
        loading: <Loader2Icon className="size-4 animate-spin" />,
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
        } as React.CSSProperties
      }
      {...props}
    />
  )
}

export { Toaster }
