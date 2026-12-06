import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";
import Link from "next/link";
import { getSettings } from "@/lib/settings";

export const metadata: Metadata = pageMeta(
  "개인정보처리방침",
  "(주)두고미디어 웹사이트의 개인정보 수집·이용 목적, 보관 기간, 이용자 권리 안내.",
  "/privacy",
);

export default async function PrivacyPage() {
  const s = await getSettings();
  const company = s.company_name || "(주)두고미디어";
  return (
    <>
      <section className="phead">
        <div className="wrap" style={{ maxWidth: 860 }}>
          <Link className="crumb" href="/">
            ← 홈
          </Link>
          <h1 className="h2">개인정보처리방침</h1>
        </div>
      </section>
      <div className="legal">
        <p>
          {company}(이하 ‘회사’)는 「개인정보 보호법」에 따라 이용자의 개인정보를 보호하고 관련 고충을 원활하게 처리할 수 있도록 다음과 같이 개인정보처리방침을 둡니다.
        </p>
        <h2>1. 수집하는 개인정보 항목과 목적</h2>
        <table>
          <thead>
            <tr>
              <th>구분</th>
              <th>수집 항목</th>
              <th>목적</th>
              <th>보유 기간</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>견적 요청</td>
              <td>브랜드명, 이메일, 휴대폰 번호(선택), 참고 링크·첨부 파일(선택)</td>
              <td>견적 안내 및 상담 회신</td>
              <td>상담 종료 후 1년</td>
            </tr>
            <tr>
              <td>견적표 받기</td>
              <td>회사·브랜드명, 이메일</td>
              <td>견적표 발송</td>
              <td>1년</td>
            </tr>
            <tr>
              <td>촬영 예약 요청</td>
              <td>회사명, 담당자명, 이메일, 휴대폰(선택), 요청 내용</td>
              <td>예약 확인 및 일정 안내</td>
              <td>1년</td>
            </tr>
            <tr>
              <td>1:1 문의</td>
              <td>이름, 이메일, 연락처(선택), 회사명(선택), 문의 내용</td>
              <td>문의 답변</td>
              <td>1년</td>
            </tr>
            <tr>
              <td>광고성 정보 수신(선택)</td>
              <td>브랜드명, 이메일</td>
              <td>새 포트폴리오·제안서 메일 발송</td>
              <td>동의 철회 시까지</td>
            </tr>
          </tbody>
        </table>
        <p>요청 시 보유 기간 전이라도 지체 없이 파기해요. 법령에 따라 보관해야 하는 경우에는 해당 기간 동안 보관해요.</p>
        <h2>2. 개인정보의 제3자 제공</h2>
        <p>회사는 이용자의 동의 없이 개인정보를 제3자에게 제공하지 않아요. 다만 법령에 근거가 있는 경우는 예외로 해요.</p>
        <h2>3. 개인정보 처리 위탁</h2>
        <p>원활한 서비스 제공을 위해 메일 발송, 데이터 보관(클라우드 호스팅) 업무를 외부 업체에 위탁할 수 있으며, 위탁 시 관련 법령에 따라 안전하게 관리해요.</p>
        <h2>4. 이용자의 권리</h2>
        <p>이용자는 언제든지 개인정보 열람·정정·삭제·처리정지를 요청할 수 있어요. 아래 연락처로 요청하시면 지체 없이 조치할게요.</p>
        <h2>5. 개인정보의 파기</h2>
        <p>보유 기간이 끝나거나 처리 목적이 달성되면 전자 파일은 복구할 수 없는 방법으로 삭제하고, 종이 문서는 분쇄하거나 소각해요.</p>
        <h2>6. 개인정보 보호책임자</h2>
        <p>
          {company}
          {s.ceo ? ` · 책임자 ${s.ceo}` : ""}
          {s.contact_email ? ` · ${s.contact_email}` : ""}
          {s.contact_phone ? ` · ${s.contact_phone}` : ""}
        </p>
        <h2>7. 시행일</h2>
        <p>이 개인정보처리방침은 2026년 12월 1일부터 적용돼요.</p>
      </div>
    </>
  );
}
