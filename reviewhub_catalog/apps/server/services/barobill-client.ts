// 바로빌 SOAP 호출(2026-12-10, 공용 규칙 packages/shared/src/barobill.ts · 화면 pages/admin/tax-invoice-barobill.tsx).
// 바로빌 API는 SOAP 1.1(ASMX)입니다. 따로 라이브러리(soap 패키지)를 쓰지 않고, 바로빌 시험 서버 WSDL(TI.asmx?WSDL, 2026-12-10 확인)의
// 요소 순서 그대로 요청 XML을 만들어 보냅니다(ASMX는 순서가 다른 칸을 기본값으로 읽을 수 있어 순서가 중요).
//  · 이름공간 http://ws.baroservice.com/ · SOAPAction "http://ws.baroservice.com/<메서드>"(문서 예시의 https://testws… 는 WSDL과 다름)
//  · 시험 서버 https://testws.baroservice.com · 운영 서버 https://ws.baroservice.com (서비스마다 /TI.asmx 등)
//  · 연동인증키는 요청 본문에만 들어가고 기록·오류 문구에 남기지 않습니다.
import type { BarobillEnv } from "@repo/shared/barobill";

export const BAROBILL_NAMESPACE = "http://ws.baroservice.com/";
export const BAROBILL_HOSTS: Record<BarobillEnv, string> = { test: "https://testws.baroservice.com", live: "https://ws.baroservice.com" };
/** TI = 전자세금계산서(홈택스 매입매출 조회 포함) · BANKACCOUNT = 계좌조회(2026-12-14 통장 출금 대조) */
export type BarobillService = "TI" | "BANKACCOUNT";

/** 요청 칸: 이름과 값(순서대로). 값이 undefined면 칸을 넣지 않음(minOccurs 0). 묶음 칸은 [이름, 칸 목록]. */
export type SoapValue = string | number | boolean | undefined | null | SoapFields;
export type SoapFields = Array<[string, SoapValue]>;

export type BarobillTransport = (url: string, init: { method: "POST"; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ status: number; text(): Promise<string> }>;

const defaultTransport: BarobillTransport = (url, init) => fetch(url, init);
let transport: BarobillTransport = defaultTransport;

/** 테스트에서 가짜 바로빌로 바꿈(null이면 원래대로) */
export function setBarobillTransportForTest(next: BarobillTransport | null) {
  transport = next ?? defaultTransport;
}

export class BarobillHttpError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "BarobillHttpError";
  }
}

export function xmlEscape(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

/** 바로빌은 값에 줄바꿈 같은 제어 문자가 있으면 요청을 거절할 수 있어 공백으로 바꿈 */
function cleanText(value: string) {
  let out = "";
  for (const char of value) {
    const code = char.charCodeAt(0);
    out += code < 0x20 || code === 0x7f ? " " : char;
  }
  return out;
}

function renderFields(fields: SoapFields): string {
  let out = "";
  for (const [name, value] of fields) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      out += `<${name}>${renderFields(value)}</${name}>`;
    } else if (typeof value === "boolean") {
      out += `<${name}>${value ? "true" : "false"}</${name}>`;
    } else if (typeof value === "number") {
      out += `<${name}>${Number.isFinite(value) ? String(value) : "0"}</${name}>`;
    } else {
      out += `<${name}>${xmlEscape(cleanText(value))}</${name}>`;
    }
  }
  return out;
}

export function soapEnvelope(method: string, fields: SoapFields) {
  return `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><${method} xmlns="${BAROBILL_NAMESPACE}">${renderFields(fields)}</${method}></soap:Body></soap:Envelope>`;
}

export function xmlDecode(value: string) {
  return value
    .replace(/&#x([0-9a-fA-F]+);/g, (_match, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_match, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}

function tagPattern(tag: string) {
  return new RegExp(`<(?:[A-Za-z0-9_]+:)?${tag}(?:\\s[^>]*)?(?:/>|>([\\s\\S]*?)</(?:[A-Za-z0-9_]+:)?${tag}>)`);
}

/** 처음 나오는 <tag>…</tag> 안쪽(없으면 null, <tag/>면 "") — 글자 그대로(풀지 않음) */
export function xmlInner(xml: string, tag: string): string | null {
  const match = tagPattern(tag).exec(xml);
  if (!match) return null;
  return match[1] ?? "";
}

/** 처음 나오는 <tag>의 글자(풀어서) */
export function xmlText(xml: string, tag: string): string | null {
  const inner = xmlInner(xml, tag);
  return inner === null ? null : xmlDecode(inner.trim());
}

/** 같은 이름의 <tag>…</tag> 모두(안쪽 글자 그대로) */
export function xmlBlocks(xml: string, tag: string): string[] {
  const pattern = new RegExp(`<(?:[A-Za-z0-9_]+:)?${tag}(?:\\s[^>]*)?(?:/>|>([\\s\\S]*?)</(?:[A-Za-z0-9_]+:)?${tag}>)`, "g");
  const blocks: string[] = [];
  for (const match of xml.matchAll(pattern)) blocks.push(match[1] ?? "");
  return blocks;
}

const TIMEOUT_MS = 25_000;

/**
 * 바로빌 메서드를 불러 <메서드Result> 안쪽 XML을 돌려줍니다(풀지 않은 글자 — 숫자·글자는 xmlText로, 묶음은 xmlBlocks로 읽음).
 * HTTP 오류·SOAP Fault·시간 초과는 BarobillHttpError(연동인증키 없는 문구).
 */
export async function callBarobill(env: BarobillEnv, service: BarobillService, method: string, fields: SoapFields, timeoutMs = TIMEOUT_MS): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let status = 0;
  let body = "";
  try {
    const response = await transport(`${BAROBILL_HOSTS[env]}/${service}.asmx`, {
      method: "POST",
      headers: { "Content-Type": "text/xml; charset=utf-8", SOAPAction: `"${BAROBILL_NAMESPACE}${method}"` },
      body: soapEnvelope(method, fields),
      signal: controller.signal
    });
    status = response.status;
    body = await response.text();
  } catch (error) {
    const aborted = controller.signal.aborted || (error instanceof Error && error.name === "AbortError");
    throw new BarobillHttpError(aborted ? `바로빌 서버가 ${Math.round(timeoutMs / 1000)}초 안에 답하지 않았어요. 잠시 뒤 다시 해 주세요.` : "바로빌 서버에 연결하지 못했어요. 잠시 뒤 다시 해 주세요.", 0);
  } finally {
    clearTimeout(timer);
  }
  const result = xmlInner(body, `${method}Result`);
  if (status >= 200 && status < 300 && result !== null) return result;
  if (status >= 200 && status < 300 && xmlInner(body, `${method}Response`) !== null) return "";
  // 오류 문구에 연동인증키 모양(UUID)이 섞여 있으면 가림 — 화면·기록에 키가 남지 않게
  const fault = xmlText(body, "faultstring")?.replace(/[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}/g, "(가림)");
  throw new BarobillHttpError(`바로빌 응답 오류(HTTP ${status || "-"})${fault ? `: ${fault.slice(0, 200)}` : ""}`, status);
}

/** 정수 결과(실패는 음수) */
export async function callBarobillInt(env: BarobillEnv, method: string, fields: SoapFields, service: BarobillService = "TI") {
  const value = Number.parseInt(xmlDecode((await callBarobill(env, service, method, fields)).trim()), 10);
  return Number.isFinite(value) ? value : -10000;
}

/** 글자 결과(실패는 "-NNNNN" 모양 글자) */
export async function callBarobillString(env: BarobillEnv, method: string, fields: SoapFields, service: BarobillService = "TI") {
  return xmlDecode((await callBarobill(env, service, method, fields)).trim());
}

/** "-26001"처럼 음수 5자리 숫자 글자면 그 코드 */
export function barobillCodeOf(value: string | null | undefined): number | null {
  const text = String(value ?? "").trim();
  return /^-\d{5}$/.test(text) ? Number(text) : null;
}
