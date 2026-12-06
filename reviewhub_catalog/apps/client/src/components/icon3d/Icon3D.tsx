// 관리자·공급사 센터 공용 아이콘.
// 2026-12-03에 화면 아이콘을 모두 3D 그림(Fluent Emoji 3D)으로 바꿨다가, 2026-12-06 관리자 요청("3D로 바꾸고 나서 관리자 페이지가 버벅거리고
// '페이지에서 응답이 없습니다'가 뜬다 — 메뉴 부분만 3D로 두고 나머지는 예전 2D로, 공급사 페이지도 똑같이")으로 화면 안 아이콘은 다시 2D 선 아이콘(lucide)입니다.
// 받침도 그라데이션·그림자·필터 없이 옅은 색 칸 하나(그림자·필터가 휴대폰 화면 그리기를 무겁게 했음 — 로컬 측정에서 그리기 시간이 약 2배).
// 같은 날 두 번째 요청("메뉴 아이콘은 3D 해 줘도 되는데 공개 단가표처럼 그냥 2D로 표현해 줘도 돼 — 고퀄리티 작업이 로딩을 잡아먹는다")으로
// 메뉴도 2D였다가, 멈춤의 진짜 원인(컨테이너 쿼리)을 없앤 뒤 2026-12-06 다섯 번째 요청("속도 괜찮아졌으니 왼쪽 메뉴·하단 메뉴 아이콘만 3D로 —
// 두고푸드와 잘 어울리게, 다른 건 3D 하지 말고")으로 메뉴만 다시 3D 그림입니다: 왼쪽 메뉴·휴대폰 메뉴 서랍(역할 칸 포함)·아래 탭 — MenuIcon3D.
// 화면 안 아이콘(카드 제목·숫자 카드·동기화 버튼 등)은 그대로 2D(Icon3D·Icon2D).
import {
  BarChart3, Bookmark, BookOpen, CalendarDays, CircleCheck, CircleHelp, CircleX, Clapperboard, ClipboardList, Eye, Flame, FolderOpen,
  Handshake, History, Hourglass, House, IdCard, Inbox, KeyRound, Landmark, ListOrdered, Mail, Medal, Megaphone, Moon, NotebookPen, Package,
  PackageCheck, Receipt, RefreshCw, Repeat, Save, Search, Settings, ShieldCheck, ShoppingBag, ShoppingBasket, ShoppingCart, Smartphone, Sparkles,
  Sprout, Store, Sun, Tags, TrendingUp, TriangleAlert, Trophy, Truck, Undo2, UserCog, Wallet, type LucideIcon
} from "lucide-react";
import "./icon3d.css";

export type Icon3DName =
  | "arrows-cycle" | "bank" | "bar-chart" | "basket" | "bookmark" | "calendar" | "card-index-dividers" | "chart-increasing"
  | "check-mark-button" | "clapper-board" | "clipboard" | "convenience-store" | "crescent-moon" | "cross-mark" | "delivery-truck"
  | "e-mail" | "eyes" | "farmer" | "fire" | "floppy-disk" | "gear" | "handshake" | "hourglass" | "house" | "house-garden" | "id-card"
  | "inbox-tray" | "input-numbers" | "key" | "label" | "loudspeaker" | "magnifying-glass" | "mantelpiece-clock" | "medal-1"
  | "medal-2" | "medal-3" | "memo" | "mobile-phone" | "money-bag" | "office-worker" | "open-book" | "package" | "question"
  | "receipt" | "repeat" | "return-arrow" | "shield" | "shopping-bags" | "shopping-cart" | "sparkles" | "sun" | "trophy" | "warning";

/** 칸 색(메뉴 묶음 색과 같음: 홈 초록 · 상품 관리 주황 · 발주오라 도매몰 파랑 · 공급사·입점 보라 · 공지·운영 청록 · 설정 회색).
 *  "page"는 예전 페이지 색 자리 — 지금은 초록과 같음(icon3d.css에 tone-page 규칙이 없어 기본 초록). */
export type Icon3DTone = "green" | "amber" | "blue" | "violet" | "teal" | "rose" | "slate" | "page";
/** 메뉴 색("page" 제외) — lib/section-icons.ts */
export type PageTone = Exclude<Icon3DTone, "page">;

/** 그림 이름 → 같은 뜻의 2D 선 아이콘 */
export const ICON_2D: Record<Icon3DName, LucideIcon> = {
  "arrows-cycle": RefreshCw, bank: Landmark, "bar-chart": BarChart3, basket: ShoppingBasket, bookmark: Bookmark, calendar: CalendarDays,
  "card-index-dividers": FolderOpen, "chart-increasing": TrendingUp, "check-mark-button": CircleCheck, "clapper-board": Clapperboard,
  clipboard: ClipboardList, "convenience-store": Store, "crescent-moon": Moon, "cross-mark": CircleX, "delivery-truck": Truck, "e-mail": Mail,
  eyes: Eye, farmer: Sprout, fire: Flame, "floppy-disk": Save, gear: Settings, handshake: Handshake, hourglass: Hourglass, house: House,
  "house-garden": PackageCheck, "id-card": IdCard, "inbox-tray": Inbox, "input-numbers": ListOrdered, key: KeyRound, label: Tags,
  loudspeaker: Megaphone, "magnifying-glass": Search, "mantelpiece-clock": History, "medal-1": Medal, "medal-2": Medal, "medal-3": Medal,
  memo: NotebookPen, "mobile-phone": Smartphone, "money-bag": Wallet, "office-worker": UserCog, "open-book": BookOpen, package: Package,
  question: CircleHelp, receipt: Receipt, repeat: Repeat, "return-arrow": Undo2, shield: ShieldCheck, "shopping-bags": ShoppingBag,
  "shopping-cart": ShoppingCart, sparkles: Sparkles, sun: Sun, trophy: Trophy, warning: TriangleAlert
};

/** 메뉴 3D 그림 주소 — public/assets/icons3d/<이름>.webp(96px, Microsoft Fluent Emoji 3D, MIT — 같은 폴더 LICENSE.txt) */
export const icon3dSrc = (name: Icon3DName) => `/assets/icons3d/${name}.webp`;

/** 메뉴 3D 그림 하나 — 왼쪽 메뉴·휴대폰 메뉴 서랍(역할 칸 포함)·아래 탭에서만 씁니다. 옆 글자가 메뉴 이름이라 화면 읽기에서는 숨김.
 *  서랍은 닫혀 있어도 그려져 있어 미리 받아 둡니다(loading=lazy를 쓰면 서랍을 열 때 그림이 늦게 뜸). */
export function MenuIcon3D({ name, size = 22, className }: { name: Icon3DName; size?: number; className?: string }) {
  return <img className={`menu-3d${className ? ` ${className}` : ""}`} src={icon3dSrc(name)} alt="" aria-hidden="true" width={size} height={size} decoding="async" draggable={false} />;
}

const PIXELS = { sm: 17, md: 20, lg: 24 } as const;

/** 2D 선 아이콘 하나(받침 없이) — 버튼·칩 안에서 씁니다. */
export function Icon2D({ name, size = 18, className }: { name: Icon3DName; size?: number; className?: string }) {
  const Icon = ICON_2D[name] ?? Package;
  return <Icon size={size} strokeWidth={2} className={className} aria-hidden="true" />;
}

/** 옅은 색 칸 + 2D 선 아이콘(카드 제목·숫자 카드·빈 화면 자리). 이름(Icon3D)은 쓰는 곳을 그대로 두려고 남겼습니다. */
export function Icon3D({ name, tone = "green", size = "md", bare = false, className }: {
  name: Icon3DName;
  tone?: Icon3DTone;
  size?: "sm" | "md" | "lg";
  /** 칸 없이 아이콘만 */
  bare?: boolean;
  className?: string;
}) {
  return (
    <span className={`icon3d is-${size} tone-${tone}${bare ? " is-bare" : ""}${className ? ` ${className}` : ""}`} aria-hidden="true">
      <Icon2D name={name} size={PIXELS[size]} />
    </span>
  );
}
