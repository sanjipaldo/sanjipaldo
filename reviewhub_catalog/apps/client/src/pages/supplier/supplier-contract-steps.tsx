// 입점 마무리 단계 표시(2026-12-29): ① 입점 정보 등록 → ② 공급 계약서 서명.
// 입점 정보 창(supplier-onboarding.tsx)과 계약서 서명 창(supplier-contract-sign.tsx)이 같이 씁니다.
// 가입 링크에서 입점 정보를 이미 적은 공급사(prefilledAt)는 첫 단계 이름이 '입점 정보 확인'이에요(`infoLabel`).
// 계약서 글(공용 규칙)은 무거워 서명 창을 열 때만 불러오므로, 단계 표시는 이 작은 파일에 따로 둡니다.
import { Check } from "lucide-react";
import "./supplier-contract-sign.css";

/** ① 입점 정보 등록(또는 확인) → ② 공급 계약서 서명 */
export function ContractSteps({ current, infoLabel = "입점 정보 등록" }: { current: "info" | "contract"; infoLabel?: string }) {
  const infoDone = current === "contract";
  return (
    <ol className="scs-steps" aria-label="입점 마무리 단계">
      <li className={infoDone ? "is-done" : "is-now"} aria-current={infoDone ? undefined : "step"}>
        <span className="scs-step-no" aria-hidden="true">{infoDone ? <Check size={13} /> : "1"}</span>
        {infoLabel}{infoDone && <span className="sr-only"> (마침)</span>}
      </li>
      <li className={infoDone ? "is-now" : undefined} aria-current={infoDone ? "step" : undefined}>
        <span className="scs-step-no" aria-hidden="true">2</span>
        공급 계약서 서명
      </li>
    </ol>
  );
}
