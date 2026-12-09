import Link from "next/link";
import type { Metadata } from "next";
import { PASSWORD_MIN, resetTokenValid } from "@/lib/auth";
import AuthShell from "@/components/admin/AuthShell";
import ResetForm from "./ResetForm";

export const metadata: Metadata = { title: "비밀번호 재설정", referrer: "no-referrer" };

export default async function ResetPage({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
  const sp = await searchParams;
  const token = typeof sp.token === "string" ? sp.token : "";
  const valid = token ? await resetTokenValid(token) : false;
  if (!valid) {
    return (
      <AuthShell icon="key" title="링크를 쓸 수 없어요" desc="재설정 링크가 만료됐거나 이미 사용됐어요.">
        <div className="lg-done">
          <p className="t">재설정 링크는 메일을 받은 뒤 정해진 시간 안에 한 번만 쓸 수 있어요. 비밀번호 찾기를 다시 진행해 주세요.</p>
          <Link href="/admin/forgot" className="lg-btn as-link">
            비밀번호 찾기 다시 하기
          </Link>
          <p className="lg-links">
            <Link href="/admin/login">로그인 화면으로</Link>
          </p>
        </div>
      </AuthShell>
    );
  }
  return (
    <AuthShell icon="key" title="새 비밀번호 설정" desc={`영문과 숫자를 섞어 ${PASSWORD_MIN}자 이상으로 정해 주세요.`}>
      <ResetForm token={token} min={PASSWORD_MIN} />
    </AuthShell>
  );
}
