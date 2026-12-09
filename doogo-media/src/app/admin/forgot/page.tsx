import { redirect } from "next/navigation";
import { RESET_MINUTES, getSession } from "@/lib/auth";
import AuthShell from "@/components/admin/AuthShell";
import ForgotForm from "./ForgotForm";

export const metadata = { title: "비밀번호 찾기" };

export default async function ForgotPage() {
  if (await getSession()) redirect("/admin/account");
  return (
    <AuthShell
      icon="key"
      title="비밀번호 찾기"
      desc={
        <>
          아이디 또는 등록된 이메일을 입력하면
          <br />
          비밀번호 재설정 링크를 메일로 보내 드려요. ({RESET_MINUTES}분 유효)
        </>
      }
    >
      <ForgotForm />
    </AuthShell>
  );
}
