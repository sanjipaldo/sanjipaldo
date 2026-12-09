import Link from "next/link";
import { redirect } from "next/navigation";
import { adminConfig, getAccount, getSession, loginReady } from "@/lib/auth";
import AuthShell from "@/components/admin/AuthShell";
import LoginForm from "./LoginForm";

export const metadata = { title: "로그인" };

export default async function LoginPage() {
  if (await getSession()) redirect("/admin");
  const ready = await loginReady();
  const devNote = adminConfig().usingDevDefault && !(await getAccount()).hasStoredPassword;
  return (
    <AuthShell title="관리자 로그인" desc="마스터 관리자 계정으로 로그인해 주세요.">
      {!ready ? (
        <div className="ad-alert red" style={{ marginBottom: 0 }}>
          관리자 계정이 설정되지 않았어요. 서버 환경 변수 <code>ADMIN_USERNAME</code>, <code>ADMIN_PASSWORD</code>, <code>AUTH_SECRET</code>을 넣은 뒤 다시
          배포해 주세요.
        </div>
      ) : (
        <>
          <LoginForm />
          <p className="lg-links">
            <Link href="/admin/forgot">비밀번호를 잊으셨나요?</Link>
          </p>
        </>
      )}
      {devNote && (
        <p className="note">
          개발용 기본 계정: <code>admin</code> / <code>admin</code>
          <br />
          배포 환경에서는 이 안내가 보이지 않아요.
        </p>
      )}
    </AuthShell>
  );
}
