// 카카오 1초 회원가입·로그인(2026-12-19) — 카카오 로그인 REST API(인가 코드 → 토큰 → 사용자 정보).
// 관리자 로그인(apps/server/_core/auth.ts, Better Auth)은 건드리지 않고 이 파일과 routes/seller-auth.route.ts가 따로 합니다.
// 키는 Vercel 환경 변수에만 둡니다(코드·문서·로그·DB에 넣지 않음):
//   KAKAO_REST_API_KEY(필수) · KAKAO_CLIENT_SECRET(카카오 디벨로퍼스 > 보안에서 '사용함'이면) ·
//   KAKAO_REDIRECT_URI(선택, 없으면 접속한 주소 + /api/seller-auth/kakao/callback) ·
//   KAKAO_CHANNEL_ID(선택, 두고푸드 카카오톡 채널 공개 ID '_abcd' — 친구 추가 링크·친구 관계 확인) ·
//   KAKAO_ADMIN_KEY(선택, 회원 탈퇴 때 카카오 연결 끊기)
// 카카오가 넘겨 주는 값(닉네임·이메일·이름·전화번호·성별·연령대)은 카카오 디벨로퍼스 [동의항목]에 켠 것만 옵니다 —
// 그래서 scope를 따로 보내지 않고(설정하지 않은 항목을 보내면 카카오가 KOE205로 거절), 받은 값만 저장합니다.
import { koreanPhone } from "@repo/shared/keyword-analysis";

type Env = Record<string, string | undefined>;
type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

export const KAKAO_AUTH_HOST = "https://kauth.kakao.com";
export const KAKAO_API_HOST = "https://kapi.kakao.com";
export const KAKAO_CALLBACK_PATH = "/api/seller-auth/kakao/callback";
const KAKAO_TIMEOUT_MS = 8_000;

export function kakaoConfig(env: Env = process.env) {
  const read = (name: string) => env[name]?.trim() ?? "";
  const restKey = read("KAKAO_REST_API_KEY");
  return {
    ready: Boolean(restKey),
    restKey,
    clientSecret: read("KAKAO_CLIENT_SECRET"),
    redirectUri: read("KAKAO_REDIRECT_URI"),
    channelId: read("KAKAO_CHANNEL_ID"),
    adminKey: read("KAKAO_ADMIN_KEY")
  };
}
export type KakaoConfig = ReturnType<typeof kakaoConfig>;

// 비어 있는 필수 환경 변수 이름(값은 보여 주지 않음)
export function missingKakaoEnv(env: Env = process.env) {
  return ["KAKAO_REST_API_KEY"].filter((name) => !env[name]?.trim());
}

// 두고푸드 카카오톡 채널 친구 추가 주소(채널 공개 ID가 있을 때만)
export function kakaoChannelUrl(config: KakaoConfig) {
  const id = config.channelId.replace(/[^A-Za-z0-9_]/g, "");
  return id ? `https://pf.kakao.com/${id}/friend` : null;
}

// 카카오가 돌려보낼 주소: 환경 변수가 있으면 그것, 없으면 지금 접속한 주소(https)
export function kakaoRedirectUri(config: KakaoConfig, origin: string) {
  return config.redirectUri || `${origin.replace(/\/+$/, "")}${KAKAO_CALLBACK_PATH}`;
}

export function kakaoAuthorizeUrl(config: KakaoConfig, redirectUri: string, state: string, options: { prompt?: "login" } = {}) {
  const params = new URLSearchParams({ client_id: config.restKey, redirect_uri: redirectUri, response_type: "code", state });
  if (options.prompt) params.set("prompt", options.prompt);
  return `${KAKAO_AUTH_HOST}/oauth/authorize?${params.toString()}`;
}

export class KakaoLoginError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
  }
}

async function callKakao(fetcher: Fetcher, url: string, init: RequestInit) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), KAKAO_TIMEOUT_MS);
  try {
    return await fetcher(url, { ...init, signal: controller.signal });
  } catch {
    throw new KakaoLoginError("카카오 서버에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.", "KAKAO_UNREACHABLE");
  } finally {
    clearTimeout(timer);
  }
}

// 카카오 오류 응답에서 코드·설명만(토큰·키 값은 응답에 없음)
async function kakaoErrorCode(response: Response) {
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  const code = [body.error_code, body.error, body.code].find((value) => typeof value === "string" || typeof value === "number");
  return String(code ?? response.status).slice(0, 40);
}

export async function exchangeKakaoCode(config: KakaoConfig, code: string, redirectUri: string, fetcher: Fetcher = fetch) {
  const body = new URLSearchParams({ grant_type: "authorization_code", client_id: config.restKey, redirect_uri: redirectUri, code });
  if (config.clientSecret) body.set("client_secret", config.clientSecret);
  const response = await callKakao(fetcher, `${KAKAO_AUTH_HOST}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" },
    body: body.toString()
  });
  if (!response.ok) {
    const code = await kakaoErrorCode(response);
    throw new KakaoLoginError(`카카오 로그인을 마치지 못했어요(${code}). 다시 시도해 주세요.`, `KAKAO_TOKEN_${code}`);
  }
  const data = (await response.json().catch(() => ({}))) as { access_token?: string };
  if (!data.access_token) throw new KakaoLoginError("카카오가 로그인 정보를 주지 않았어요. 다시 시도해 주세요.", "KAKAO_TOKEN_EMPTY");
  return data.access_token;
}

export type KakaoProfile = {
  id: string;
  nickname: string | null;
  name: string | null;
  email: string | null;
  phone: string | null;
  gender: string | null;
  ageRange: string | null;
  birthyear: string | null;
  profileImage: string | null;
};

const text = (value: unknown, max = 120) => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null);

// /v2/user/me 응답 → 저장할 값(동의하지 않았거나 없는 값은 null)
export function parseKakaoProfile(data: unknown): KakaoProfile | null {
  const body = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const id = typeof body.id === "number" || typeof body.id === "string" ? String(body.id) : "";
  if (!/^\d{1,30}$/.test(id)) return null;
  const account = (body.kakao_account && typeof body.kakao_account === "object" ? body.kakao_account : {}) as Record<string, unknown>;
  const profile = (account.profile && typeof account.profile === "object" ? account.profile : {}) as Record<string, unknown>;
  const properties = (body.properties && typeof body.properties === "object" ? body.properties : {}) as Record<string, unknown>;
  const email = text(account.email, 200);
  const image = text(profile.thumbnail_image_url, 500) ?? text(properties.thumbnail_image, 500);
  const gender = account.gender === "female" || account.gender === "male" ? account.gender : null;
  return {
    id,
    nickname: text(profile.nickname, 60) ?? text(properties.nickname, 60),
    name: text(account.name, 60),
    email: email && account.is_email_valid !== false ? email : null,
    phone: koreanPhone(text(account.phone_number, 40)),
    gender,
    ageRange: text(account.age_range, 20),
    birthyear: text(account.birthyear, 4),
    profileImage: image && /^https?:\/\//.test(image) && profile.is_default_image !== true ? image.replace(/^http:\/\//, "https://") : null
  };
}

export async function fetchKakaoProfile(accessToken: string, fetcher: Fetcher = fetch) {
  const response = await callKakao(fetcher, `${KAKAO_API_HOST}/v2/user/me?secure_resource=true`, {
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" }
  });
  if (!response.ok) {
    const code = await kakaoErrorCode(response);
    throw new KakaoLoginError(`카카오 회원 정보를 받지 못했어요(${code}). 다시 시도해 주세요.`, `KAKAO_ME_${code}`);
  }
  const profile = parseKakaoProfile(await response.json().catch(() => null));
  if (!profile) throw new KakaoLoginError("카카오 회원 번호를 받지 못했어요. 다시 시도해 주세요.", "KAKAO_ME_EMPTY");
  return profile;
}

// 두고푸드 카카오톡 채널 친구 관계(ADDED·BLOCKED·NONE). 채널 ID가 없거나 확인할 수 없으면 null(로그인은 그대로).
export async function fetchKakaoChannelRelation(config: KakaoConfig, accessToken: string, fetcher: Fetcher = fetch) {
  if (!config.channelId) return null;
  try {
    const response = await callKakao(fetcher, `${KAKAO_API_HOST}/v2/api/talk/channels`, { headers: { Authorization: `Bearer ${accessToken}` } });
    if (!response.ok) return null;
    const body = (await response.json().catch(() => ({}))) as { channels?: Array<{ channel_public_id?: string; relation?: string }> };
    const found = (body.channels ?? []).find((channel) => channel.channel_public_id === config.channelId);
    const relation = found?.relation ?? "NONE";
    return ["ADDED", "BLOCKED", "NONE"].includes(relation) ? relation : null;
  } catch {
    return null;
  }
}

// 회원 탈퇴: 어드민 키가 있으면 카카오와 두고푸드 연결도 끊습니다(없거나 실패해도 두고푸드 쪽 탈퇴는 그대로).
export async function unlinkKakaoUser(config: KakaoConfig, kakaoId: string, fetcher: Fetcher = fetch) {
  if (!config.adminKey || !/^\d+$/.test(kakaoId)) return false;
  try {
    const response = await callKakao(fetcher, `${KAKAO_API_HOST}/v1/user/unlink`, {
      method: "POST",
      headers: { Authorization: `KakaoAK ${config.adminKey}`, "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" },
      body: new URLSearchParams({ target_id_type: "user_id", target_id: kakaoId }).toString()
    });
    return response.ok;
  } catch {
    return false;
  }
}
