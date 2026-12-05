import { redirect } from "next/navigation";
import { adminConfig, getSession } from "@/lib/auth";
import LoginForm from "./LoginForm";

export const metadata = { title: "로그인" };

export default async function LoginPage() {
  if (await getSession()) redirect("/admin");
  const cfg = adminConfig();
  return (
    <div className="ad-login">
      <div className="box">
        <div className="brand">
          <img className="s" src="/brand/symbol-color.webp" alt="" />
          <img className="w" src="/brand/wordmark-black.webp" alt="DOOGO MEDIA" />
        </div>
        <h1>관리자 로그인</h1>
        <p className="d">예약·문의 확인과 사이트 관리를 할 수 있어요.</p>
        {!cfg.configured ? (
          <div className="ad-alert red" style={{ marginBottom: 0 }}>
            관리자 계정이 설정되지 않았어요. 서버 환경 변수 <code>ADMIN_USERNAME</code>, <code>ADMIN_PASSWORD</code>, <code>AUTH_SECRET</code>을 넣은 뒤
            다시 배포해 주세요.
          </div>
        ) : (
          <LoginForm />
        )}
        {cfg.usingDevDefault && (
          <p className="note">
            개발용 기본 계정: <code>admin</code> / <code>doogo1234</code>
            <br />
            배포할 때는 환경 변수로 꼭 바꿔 주세요. (배포 환경에서는 기본 계정이 막혀요)
          </p>
        )}
      </div>
    </div>
  );
}
