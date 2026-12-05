"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export type NavCounts = { bookings: number; inquiries: number };

const ITEMS = [
  { href: "/admin", label: "대시보드", exact: true },
  { href: "/admin/bookings", label: "예약 관리", count: "bookings" as const },
  { href: "/admin/inquiries", label: "문의 관리", count: "inquiries" as const },
  { href: "/admin/schedule", label: "촬영 일정" },
  { href: "/admin/portfolio", label: "포트폴리오" },
  { href: "/admin/settings", label: "사이트 설정" },
];

export default function AdminNav({ counts, variant }: { counts: NavCounts; variant: "side" | "top" }) {
  const path = usePathname();
  const isOn = (href: string, exact?: boolean) => (exact ? path === href : path === href || path.startsWith(`${href}/`));
  return (
    <>
      {ITEMS.map((it) => {
        const n = it.count ? counts[it.count] : 0;
        return (
          <Link key={it.href} href={it.href} className={isOn(it.href, it.exact) ? "on" : ""} aria-current={isOn(it.href, it.exact) ? "page" : undefined}>
            <span>{variant === "top" && it.label === "대시보드" ? "홈" : it.label}</span>
            {n > 0 && (
              <span className="cnt" aria-label={`새 항목 ${n}건`}>
                {n}
              </span>
            )}
          </Link>
        );
      })}
    </>
  );
}
