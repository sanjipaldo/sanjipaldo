// 카카오 1초 회원가입·로그인(2026-12-19) — 카카오 로그인 REST API(인가 코드 → 토큰 → 사용자 정보).
// 관리자 로그인(apps/server/_core/auth.ts, Better Auth)은 건드리지 않고 이 파일과 routes/seller-auth.route.ts가 따로 합니다.
// 키는 Vercel 환경 변수에만 둡니다(코드·문서·로그·DB에 넣지 않음):
//   KAKAO_REST_API_KEY(필수, [앱] > [플랫폼 키] > [REST API 키]) ·
//   KAKAO_CLIENT_SECRET(필수, 같은 화면 [클라이언트 시크릿] — 카카오가 REST API 키마다 기본으로 켜 두어 토큰을 받을 때 꼭 보내야 함) ·
//   KAKAO_REDIRECT_URI(선택, 없으면 접속한 주소 + /api/seller-auth/kakao/callback) ·
//   KAKAO_CHANNEL_ID(선택, 두고푸드 카카오톡 채널 프로필 ID '_abcd' — 친구 추가 링크·친구 관계 확인) ·
//   KAKAO_ADMIN_KEY(선택, [앱] > [어드민 키]의 대표 키 — 회원 탈퇴 때 카카오 연결 끊기 · 채널 웹훅 확인 · 채널 친구 다시 확인)
// 카카오가 넘겨 주는 값(닉네임·이메일·이름·전화번호·성별·연령대)은 카카오 디벨로퍼스 [동의항목]에 켠 것만 옵니다 —
// 그래서 scope를 따로 보내지 않고(설정하지 않은 항목을 보내면 카카오가 KOE205로 거절), 받은 값만 저장합니다.
//
// 가입 순간 두고푸드 채널 친구(2026-12-20 관리자 요청 "1초 회원가입을 하는 순간 두고푸드 카카오 채널 친구가 자동으로"):
// 카카오 디벨로퍼스에서 앱에 두고푸드 채널(비즈니스 채널)을 연결하고 [카카오 로그인] > [동의항목] > [대표 채널]로 고르면
// 카카오 동의 화면에 '카카오톡 채널 추가' 항목이 나오고, 사용자가 동의하면 가입과 함께 채널 친구가 됩니다(카카오 공식 문서
// '카카오톡 채널 > 이해하기'). 채널 추가는 사용자가 고르는 항목이라 서버가 대신 친구로 만들 수는 없습니다.
// 서버는 ① 가입·로그인 때 친구 관계를 읽어 저장하고(fetchKakaoChannelRelation — [카카오톡 채널 추가 상태 및 내역(plusfriends)] 동의 필요)
// ② 나중에 채널을 추가·차단하면 카카오가 보내는 '카카오톡 채널 웹훅'으로 바로 고치고(parseKakaoChannelWebhook)
// ③ 관리자가 '채널 친구 다시 확인'을 누르면 어드민 키로 여러 회원을 한 번에 다시 읽습니다(fetchKakaoChannelRelations).
import { createHash, timingSafeEqual } from "node:crypto";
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
  const clientSecret = read("KAKAO_CLIENT_SECRET");
  return {
    // 카카오가 클라이언트 시크릿을 기본으로 켜 두어(끄지 않으면 토큰을 받을 때 꼭 필요) 두 키가 모두 있어야 버튼을 켭니다.
    ready: Boolean(restKey && clientSecret),
    restKey,
    clientSecret,
    redirectUri: read("KAKAO_REDIRECT_URI"),
    channelId: read("KAKAO_CHANNEL_ID"),
    adminKey: read("KAKAO_ADMIN_KEY")
  };
}
export type KakaoConfig = ReturnType<typeof kakaoConfig>;

// 비어 있는 필수 환경 변수 이름(값은 보여 주지 않음)
export const KAKAO_REQUIRED_ENV = ["KAKAO_REST_API_KEY", "KAKAO_CLIENT_SECRET"] as const;
export function missingKakaoEnv(env: Env = process.env) {
  return KAKAO_REQUIRED_ENV.filter((name) => !env[name]?.trim());
}

// 두고푸드 채널 프로필 ID('_abcd' — 채널 URL https://pf.kakao.com/_abcd 의 뒷자리)만 남김
export function kakaoChannelPublicId(config: KakaoConfig) {
  return config.channelId.replace(/[^A-Za-z0-9_]/g, "");
}

// 두고푸드 카카오톡 채널 친구 추가 주소(채널 공개 ID가 있을 때만)
export function kakaoChannelUrl(config: KakaoConfig) {
  const id = kakaoChannelPublicId(config);
  return id ? `https://pf.kakao.com/${id}/friend` : null;
}

// 카카오톡 채널 웹훅을 받을 주소([앱] > [웹훅] > [카카오톡 채널 웹훅]에 넣는 값) — 카카오는 https·443만 받습니다.
export const KAKAO_CHANNEL_WEBHOOK_PATH = "/api/seller-auth/kakao/channel-webhook";
export function kakaoChannelWebhookUrl(origin: string) {
  return `${origin.replace(/\/+$/, "")}${KAKAO_CHANNEL_WEBHOOK_PATH}`;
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

async function callKakao(fetcher: Fetcher, url: string, init: RequestInit, timeoutMs = KAKAO_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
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

export const KAKAO_CHANNEL_RELATIONS = ["ADDED", "BLOCKED", "NONE"] as const;
export type KakaoChannelRelation = (typeof KAKAO_CHANNEL_RELATIONS)[number];
const isRelation = (value: unknown): value is KakaoChannelRelation => typeof value === "string" && (KAKAO_CHANNEL_RELATIONS as readonly string[]).includes(value);

type ChannelRelationItem = { channel_public_id?: unknown; relation?: unknown };

// 응답의 채널 목록에서 두고푸드 채널을 고릅니다: 채널 ID를 넣었으면 그 채널(목록에 없으면 친구 아님 NONE),
// 아직 넣지 않았으면 앱에 연결된 첫 채널(두고푸드 앱에는 두고푸드 채널 하나만 연결).
function relationFromChannels(channels: unknown, channelId: string): KakaoChannelRelation | null {
  const list = Array.isArray(channels) ? (channels as ChannelRelationItem[]) : [];
  const found = channelId ? list.find((channel) => channel?.channel_public_id === channelId) : list[0];
  if (!found) return channelId ? "NONE" : null;
  return isRelation(found.relation) ? found.relation : null;
}

function channelQuery(config: KakaoConfig): Record<string, string> {
  const id = kakaoChannelPublicId(config);
  return id ? { channel_ids: id, channel_id_type: "channel_public_id" } : {};
}

// 두고푸드 카카오톡 채널 친구 관계(ADDED·BLOCKED·NONE) — 로그인한 사용자의 토큰으로 읽습니다(GET /v2/api/talk/channels).
// 앱에 채널이 연결되지 않았거나 사용자가 [카카오톡 채널 추가 상태 및 내역]에 동의하지 않았으면 카카오가 오류를 주므로 null(로그인은 그대로).
export async function fetchKakaoChannelRelation(config: KakaoConfig, accessToken: string, fetcher: Fetcher = fetch) {
  try {
    const query = new URLSearchParams(channelQuery(config)).toString();
    const response = await callKakao(fetcher, `${KAKAO_API_HOST}/v2/api/talk/channels${query ? `?${query}` : ""}`, { headers: { Authorization: `Bearer ${accessToken}` } });
    if (!response.ok) return null;
    const body = (await response.json().catch(() => ({}))) as { channels?: unknown };
    return relationFromChannels(body.channels, kakaoChannelPublicId(config));
  } catch {
    return null;
  }
}

// 여러 회원의 채널 친구 관계를 어드민 키로 한 번에(GET /v2/api/talk/channels/multi, 한 번에 200명).
// 카카오가 확인하지 못한 회원(채널 상태 동의를 하지 않은 회원 등)은 결과에 없습니다.
export const KAKAO_MULTI_RELATION_LIMIT = 200;
export async function fetchKakaoChannelRelations(config: KakaoConfig, kakaoIds: string[], fetcher: Fetcher = fetch) {
  if (!config.adminKey) throw new KakaoLoginError("어드민 키(KAKAO_ADMIN_KEY)가 없어 카카오에 물어볼 수 없어요.", "KAKAO_ADMIN_KEY_MISSING");
  const ids = [...new Set(kakaoIds.filter((id) => /^\d{1,30}$/.test(id)))];
  const result = new Map<string, KakaoChannelRelation>();
  for (let start = 0; start < ids.length; start += KAKAO_MULTI_RELATION_LIMIT) {
    const chunk = ids.slice(start, start + KAKAO_MULTI_RELATION_LIMIT);
    const query = new URLSearchParams({ target_id_type: "user_id", target_ids: chunk.join(","), ...channelQuery(config) }).toString();
    const response = await callKakao(fetcher, `${KAKAO_API_HOST}/v2/api/talk/channels/multi?${query}`, {
      headers: { Authorization: `KakaoAK ${config.adminKey}`, "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" }
    });
    if (!response.ok) {
      const code = await kakaoErrorCode(response);
      const hint = code === "-3"
        ? "어드민 키의 [사용 가능 API]에 카카오톡 채널 관계 조회가 빠져 있어요"
        : code === "-401"
          ? "어드민 키가 맞지 않아요([앱] > [어드민 키]의 대표 키인지 확인)"
          : "앱에 두고푸드 채널이 연결됐는지·[카카오톡 채널 추가 상태 및 내역] 동의항목을 켰는지 확인해 주세요";
      throw new KakaoLoginError(`카카오가 채널 친구 관계를 알려 주지 않았어요(${code}) — ${hint}.`, `KAKAO_CHANNELS_${code}`);
    }
    const body = (await response.json().catch(() => [])) as unknown;
    for (const item of Array.isArray(body) ? (body as Array<{ user_id?: unknown; channels?: unknown }>) : []) {
      const userId = typeof item?.user_id === "number" || typeof item?.user_id === "string" ? String(item.user_id) : "";
      const relation = relationFromChannels(item?.channels, kakaoChannelPublicId(config));
      if (userId && relation) result.set(userId, relation);
    }
  }
  return result;
}

// 카카오톡 채널 웹훅이 맞는지: 카카오는 Authorization 머리에 'KakaoAK {대표 어드민 키}'를 넣어 보냅니다.
// 길이가 달라도 같은 시간에 비교하도록 SHA-256끼리 견줍니다(키 값은 기록하지 않음).
export function kakaoWebhookAuthorized(config: KakaoConfig, header: string | undefined | null) {
  if (!config.adminKey || !header) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(header.trim()), digest(`KakaoAK ${config.adminKey}`));
}

export type KakaoChannelWebhookEvent = {
  event: "added" | "blocked";
  relation: "ADDED" | "BLOCKED";
  // 카카오 회원 번호 — [카카오톡 채널 추가 상태 및 내역]에 동의한 회원만(id_type app_user_id). 동의하지 않은 회원(open_id)은 누군지 알 수 없어 null.
  kakaoId: string | null;
  idType: "app_user_id" | "open_id";
  channelPublicId: string;
  // 관계가 바뀐 시각(ISO, UTC)
  at: string;
};

// 카카오톡 채널 웹훅 본문 { event: added|blocked, id, id_type, channel_public_id, channel_uuid, updated_at } → 쓸 값(모양이 다르면 null).
// 예전 칸(plus_friend_public_id · timestamp ms)도 받습니다.
export function parseKakaoChannelWebhook(data: unknown, now = new Date()): KakaoChannelWebhookEvent | null {
  const body = (data && typeof data === "object" ? data : null) as Record<string, unknown> | null;
  if (!body) return null;
  const event = body.event === "added" || body.event === "blocked" ? body.event : null;
  const idType = body.id_type === "app_user_id" || body.id_type === "open_id" ? body.id_type : null;
  const rawId = typeof body.id === "number" || typeof body.id === "string" ? String(body.id).trim() : "";
  const channelPublicId = String(body.channel_public_id ?? body.plus_friend_public_id ?? "").trim();
  if (!event || !idType || !rawId || rawId.length > 120 || !/^_?[A-Za-z0-9_]{1,40}$/.test(channelPublicId)) return null;
  const stamp = typeof body.updated_at === "string" ? Date.parse(body.updated_at) : typeof body.timestamp === "number" ? body.timestamp : Number.NaN;
  const at = Number.isFinite(stamp) && stamp > 0 ? new Date(Math.min(stamp, now.getTime())).toISOString() : now.toISOString();
  return {
    event,
    relation: event === "added" ? "ADDED" : "BLOCKED",
    kakaoId: idType === "app_user_id" && /^\d{1,30}$/.test(rawId) ? rawId : null,
    idType,
    channelPublicId,
    at
  };
}

// 연결 해제 웹훅(2026-12-21 관리자 요청 "카카오 1초 회원가입은 최대한 여기서 마무리") — 회원이 카카오계정 › 연결된 서비스 관리에서
// 두고푸드 연결을 끊거나 카카오계정을 탈퇴하면 카카오가 [앱] > [웹훅] > [연결 해제 웹훅]에 넣은 이 주소로 알려 줍니다(카카오 공식 문서
// '카카오 로그인 > 웹훅 > 연결 해제 웹훅': GET/POST · Authorization 'KakaoAK {대표 어드민 키}' · app_id·user_id·referrer_type ·
// 3초 안에 200, 회원이 없거나 오류여도 200). 두고푸드가 탈퇴 때 부르는 연결 끊기 API로 끊은 경우에는 오지 않습니다.
export const KAKAO_UNLINK_WEBHOOK_PATH = "/api/seller-auth/kakao/unlink-webhook";
export function kakaoUnlinkWebhookUrl(origin: string) {
  return `${origin.replace(/\/+$/, "")}${KAKAO_UNLINK_WEBHOOK_PATH}`;
}

// 카카오가 알려 주는 연결 해제 경로(문서의 값 · 모르는 값은 OTHER)
export const KAKAO_UNLINK_REFERRERS = ["ACCOUNT_DELETE", "FORCED_ACCOUNT_DELETE", "UNLINK_FROM_ADMIN", "UNLINK_FROM_APPS", "INCOMPLETE_SIGN_UP"] as const;
export type KakaoUnlinkReferrer = (typeof KAKAO_UNLINK_REFERRERS)[number] | "OTHER";
export type KakaoUnlinkWebhookEvent = { kakaoId: string; appId: string | null; referrer: KakaoUnlinkReferrer };

// GET 쿼리·POST 본문(폼 또는 JSON)에서 읽은 값 → 쓸 값(회원 번호가 숫자가 아니면 null)
export function parseKakaoUnlinkWebhook(params: Record<string, unknown>): KakaoUnlinkWebhookEvent | null {
  const value = (name: string) => {
    const raw = params[name];
    return typeof raw === "string" || typeof raw === "number" ? String(raw).trim() : "";
  };
  const kakaoId = value("user_id");
  if (!/^\d{1,30}$/.test(kakaoId)) return null;
  const appId = value("app_id");
  const referrer = value("referrer_type").toUpperCase();
  return {
    kakaoId,
    appId: /^\d{1,20}$/.test(appId) ? appId : null,
    referrer: (KAKAO_UNLINK_REFERRERS as readonly string[]).includes(referrer) ? (referrer as KakaoUnlinkReferrer) : "OTHER"
  };
}

// 그 카카오 회원이 아직 두고푸드 앱과 이어져 있는지 카카오에 다시 묻습니다(어드민 키 · GET /v2/user/me?target_id_type=user_id).
// [도구] > [웹훅 테스트]는 알림만 보내고 실제 연결은 끊지 않으므로(카카오 문서), 시험 알림으로 회원이 탈퇴되지 않게 하려는 것입니다.
//   linked = 카카오가 그 회원을 알려 줌(아직 이어져 있음 — 웹훅 테스트 등) · unlinked = -101(앱과 연결되지 않은 사용자)·-103(휴면·없는 계정)
//   unknown = 어드민 키 없음·시간 초과·그 밖의 오류(확인하지 못함). 웹훅은 3초 안에 답해야 해서 기본 2초까지만 기다립니다.
export type KakaoLinkState = "linked" | "unlinked" | "unknown";
export async function kakaoUserLinkState(config: KakaoConfig, kakaoId: string, fetcher: Fetcher = fetch, timeoutMs = 2_000): Promise<KakaoLinkState> {
  if (!config.adminKey || !/^\d{1,30}$/.test(kakaoId)) return "unknown";
  try {
    const query = new URLSearchParams({ target_id_type: "user_id", target_id: kakaoId }).toString();
    const response = await callKakao(fetcher, `${KAKAO_API_HOST}/v2/user/me?${query}`, {
      headers: { Authorization: `KakaoAK ${config.adminKey}`, "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" }
    }, timeoutMs);
    if (response.ok) {
      const body = (await response.json().catch(() => ({}))) as { id?: unknown };
      return String(body.id ?? "") === kakaoId ? "linked" : "unknown";
    }
    const code = await kakaoErrorCode(response);
    return code === "-101" || code === "-103" ? "unlinked" : "unknown";
  } catch {
    return "unknown";
  }
}

// 웹훅을 거절할 때 서버 기록에 남길 요청 모양(값·키는 남기지 않음) — 2026-12-21 '계정 상태 변경 웹훅'(SET, application/secevent+jwt)이
// 채널 웹훅 주소로 와서 401이 이어졌는데, 기록만으로는 어떤 웹훅인지 알 수 없었던 것을 고침.
export function webhookRequestKind(method: string, contentType: string | undefined | null, authorization: string | undefined | null) {
  const type = String(contentType ?? "").toLowerCase();
  const auth = String(authorization ?? "").trim();
  return {
    method: method.toUpperCase().slice(0, 8),
    type: !type ? "none" : type.includes("secevent+jwt") ? "secevent+jwt" : type.includes("x-www-form-urlencoded") ? "form" : type.includes("json") ? "json" : "other",
    scheme: !auth ? "none" : /^KakaoAK\s/i.test(auth) ? "KakaoAK" : /^Bearer\s/i.test(auth) ? "Bearer" : "other",
    // 계정 상태 변경 웹훅(SET)은 채널·연결 해제 웹훅과 모양이 달라 여기서 받지 않음 — 카카오 디벨로퍼스에서 지우면 됨
    hint: type.includes("secevent+jwt") ? "account-status-webhook" : undefined
  };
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
