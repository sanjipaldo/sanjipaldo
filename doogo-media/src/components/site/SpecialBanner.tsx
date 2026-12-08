import Link from "next/link";
import { SPECIAL_PATH } from "@/lib/special";

/** 홈 '4가지 핵심 사업' 아래 · 사업 랜딩 '다른 사업' 아래에 놓는 SPECIAL PROJECT 진입 배너 */
export default function SpecialBanner({ compact = false }: { compact?: boolean }) {
  return (
    <Link href={SPECIAL_PATH} className={`sp-entry${compact ? " compact" : ""}`}>
      <span className="sp-entry-visual" aria-hidden="true">
        <span>DOOGO MEDIA ORIGINAL</span>
        <strong>
          다해줘!
          <br />
          <em>자사몰!</em>
        </strong>
        <small>BRAND MAKEOVER PROJECT</small>
      </span>
      <span className="sp-entry-copy">
        <span className="tag">SPECIAL PROJECT · 선별형</span>
        <strong className="t">브랜드는 만들었는데, 어떻게 팔아야 할지 모르겠다면.</strong>
        <span className="d">브랜드 기획부터 자사몰, 상세페이지, 촬영, 콘텐츠, 광고까지. 두고미디어가 함께 성장할 브랜드를 직접 선정합니다.</span>
        <b>프로젝트 소개 및 사연 신청 →</b>
      </span>
      <span className="sp-entry-arrow" aria-hidden="true">
        ↗
      </span>
    </Link>
  );
}
