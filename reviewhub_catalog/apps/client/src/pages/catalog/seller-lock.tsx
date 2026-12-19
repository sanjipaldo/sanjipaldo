// 백과사전 회원 잠금(2026-12-19 네 번째 요청 "로그인이 되기 전에는 … 키워드 분석이라든지 백과사전이라든지 볼 수 없게끔").
// 백과사전 자료(품목·원료)는 화면 파일에 들어 있어 서버가 막을 수 없습니다. 그래서 주소마다 백과사전 화면을 그리기 전에
// 셀러 상태(/api/seller-auth/me의 canReadEncyclopedia)를 보고, 로그인 전이면 백과사전 파일을 받지 않고 이 잠금 화면을 그립니다.
// 카카오 키가 아직 없거나 관리자가 '셀러 회원' 화면에서 '백과사전은 로그인한 셀러만'을 끄면 서버가 canReadEncyclopedia = true를 줘
// 그대로 열립니다. 상태를 받지 못하면(네트워크) 열어 둡니다.
import { use, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { ShieldCheck } from "lucide-react";
import { KakaoSymbol } from "@/components/seller/SellerAuth";
import { Public3D, type Public3DName } from "@/components/public-nav/Public3D";
import { openSellerLogin, useSellerStatus, waitForSellerStatus } from "@/lib/seller-session";
import type { SellerStatusView } from "@repo/shared/keyword-analysis";
import { PageFrame } from "./PublicCatalog";
import "./seller-lock.css";

export function EncyclopediaGate({ children }: { children: ReactNode }) {
  const { status, failed } = useSellerStatus();
  // 상태를 받기 전에는 화면을 잠깐 멈춰 둡니다 — 바깥 LazyPage의 '화면을 여는 중'이 그대로 보여 깜빡이지 않습니다.
  if (!status && !failed) use(waitForSellerStatus());
  if (status?.canReadEncyclopedia === false) return <EncyclopediaLocked status={status} />;
  return <>{children}</>;
}

type LockKind = "produce" | "health";
type LockCopy = {
  name: string;
  lead: string;
  floats: Public3DName[];
  features: Array<{ icon: Public3DName; title: string; text: string }>;
};

const LOCK_COPY: Record<LockKind, LockCopy> = {
  produce: {
    name: "농축수산 백과사전",
    lead: "이달의 제철 품목·산지·시즌 캘린더를 카카오 회원에게만 열어 드려요.",
    floats: ["red-apple", "leafy-green", "fish", "cut-of-meat"],
    features: [
      { icon: "seedling", title: "이달의 제철", text: "지금 팔기 좋은 농축수산 품목" },
      { icon: "calendar", title: "시즌 캘린더", text: "품목마다 출하·제철 시기를 한눈에" },
      { icon: "magnifying-glass", title: "맞춤 추천", text: "조건에 맞는 품목을 골라 드려요" }
    ]
  },
  health: {
    name: "건강식품 백과사전",
    lead: "고민별 원료·원료 사전·판매 전 체크를 카카오 회원에게만 열어 드려요.",
    floats: ["pill", "herb", "honey-pot", "blueberries"],
    features: [
      { icon: "light-bulb", title: "고민별 찾기", text: "고민마다 맞는 원료와 상품" },
      { icon: "books", title: "원료 사전", text: "원료별 기능과 쓸 수 있는 문구" },
      { icon: "clipboard", title: "판매 전 체크", text: "광고 문구·표시 기준 확인" }
    ]
  }
};

function EncyclopediaLocked({ status }: { status: SellerStatusView }) {
  const { pathname } = useLocation();
  const kind: LockKind = pathname.startsWith("/encyclopedia/health") ? "health" : "produce";
  const copy = LOCK_COPY[kind];
  const other = LOCK_COPY[kind === "health" ? "produce" : "health"].name;
  const pending = Boolean(status.member && !status.member.consented);
  return (
    <PageFrame>
      <main className={`content-page enc-lock-page is-${kind}`}>
        <section className="enc-lock" aria-labelledby="enc-lock-title">
          <div className="enc-lock-art" aria-hidden="true">
            <span className="enc-lock-glow" />
            {copy.floats.map((name, index) => <Public3D key={name} name={name} size={52} className={`enc-lock-float is-${index + 1}`} low />)}
            <Public3D name="books" size={108} className="enc-lock-main" />
            <span className="enc-lock-badge"><Public3D name="locked" size={40} /></span>
          </div>
          <span className="enc-lock-eyebrow">{copy.name} · 카카오 회원 전용</span>
          <h1 id="enc-lock-title">
            {pending ? <>가입 마무리만 하면<br />바로 볼 수 있어요</> : <>{copy.name}은<br />카카오 회원만 볼 수 있어요</>}
          </h1>
          <p className="enc-lock-lead">
            {copy.lead} 카카오로 <b>1초 만에 회원가입</b>하면 {other}·공급가·키워드 분석까지 모두 열려요.
          </p>
          <ul className="enc-lock-features">
            {copy.features.map((item) => (
              <li key={item.title}>
                <Public3D name={item.icon} size={40} />
                <span><b>{item.title}</b><small>{item.text}</small></span>
              </li>
            ))}
          </ul>
          {pending ? (
            <button type="button" className="enc-lock-button is-pending" onClick={() => openSellerLogin("encyclopedia")}>
              <ShieldCheck size={20} aria-hidden="true" /> <span>가입 마무리하기</span>
            </button>
          ) : (
            <button type="button" className="kakao-login-button enc-lock-button" onClick={() => openSellerLogin("encyclopedia")}>
              <KakaoSymbol size={20} /> <span>카카오로 1초 회원가입·로그인</span>
            </button>
          )}
          <p className="enc-lock-note">{pending ? "동의 한 번이면 끝나요." : "처음이면 가입, 이미 가입했으면 바로 로그인돼요. 아이디·비밀번호는 만들지 않아요."}</p>
          <nav className="enc-lock-links" aria-label="다른 화면 보기">
            <Link to="/">상품 단가표</Link>
            <Link to="/margin">마진계산기</Link>
            <Link to="/guide">공지사항</Link>
          </nav>
        </section>
      </main>
    </PageFrame>
  );
}
