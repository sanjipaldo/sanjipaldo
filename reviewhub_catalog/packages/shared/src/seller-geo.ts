// 셀러 회원 가입·접속 지역(2026-12-21 관리자 요청 "IP 추적 기능을 넣어서, 어느 지역에 가입했는지 알 수 있게 — 회원 목록에 칸 하나").
// 서버가 가입·로그인 요청의 접속 IP와 Vercel 위치 머리글(x-vercel-ip-country · x-vercel-ip-country-region(ISO 3166-2 지역 부분) ·
// x-vercel-ip-city)을 그대로 적어 두고, 화면에는 이 파일의 규칙으로 "경기 성남시"처럼 한글 이름을 붙여 보여 줍니다.
// - IP로 짐작한 지역이라 휴대폰 데이터(LTE·5G)·회사망·VPN은 실제 위치와 다를 수 있습니다(통신사 장비가 있는 서울·경기로 나오는 일이 많음).
// - 외부 위치 조회 서비스에 IP를 보내지 않습니다(Vercel이 요청에 붙여 주는 값만 씀).

export type SellerGeoEntry = {
  ip: string | null;
  // ISO 3166-1 두 글자(KR·US …)
  country: string | null;
  // ISO 3166-2 지역 부분(한국: 11 서울 · 41 경기 …)
  region: string | null;
  // 영어 도시 이름(Vercel이 준 그대로, 예: "Seongnam-si")
  city: string | null;
  at: string;
};

export type SellerGeoView = SellerGeoEntry & {
  // 화면에 보일 이름(예: "경기 성남시" · "서울" · "미국" · "지역 모름")
  label: string;
  // 한국 안인지(해외 접속 표시용)
  domestic: boolean;
};

export type SellerMemberGeo = {
  // 가입할 때(이 기능 전에 가입한 회원은 null)
  signup: SellerGeoView | null;
  // 마지막으로 로그인할 때
  last: SellerGeoView | null;
  // 가입 IP가 같은 다른 회원 수(탈퇴 회원 제외) — 한 사람이 여러 계정을 만드는지 볼 때
  sameIp: number;
};

// 가입 지역별 회원 수(관리자 목록 위 한 줄) — unknown = 가입 지역 기록이 없는 회원(이 기능 전 가입 등)
export type SellerGeoSummary = { items: Array<{ key: string; label: string; count: number }>; unknown: number };

// ISO 3166-2:KR — 2023년 강원특별자치도(51)·2024년 전북특별자치도(52) 새 번호도 같은 이름
const KR_REGIONS: Record<string, string> = {
  "11": "서울", "26": "부산", "27": "대구", "28": "인천", "29": "광주", "30": "대전", "31": "울산", "50": "세종",
  "41": "경기", "42": "강원", "51": "강원", "43": "충북", "44": "충남", "45": "전북", "52": "전북", "46": "전남",
  "47": "경북", "48": "경남", "49": "제주"
};

// 광역·특별시는 도시 이름이 시·도 이름과 같으면 한 번만(예: 서울 + Seoul → "서울")
const METRO_CITY: Record<string, string> = { "11": "seoul", "26": "busan", "27": "daegu", "28": "incheon", "29": "gwangju", "30": "daejeon", "31": "ulsan", "50": "sejong" };

// 영어 도시 이름(뒤 -si·-gu·-gun·-dong·City를 떼고 소문자) → 한글. 서울·광역시의 구, 경기·도 지역 시·군, 자주 나오는 이름.
// 같은 이름의 구(중구·동구 …)는 시·도 이름과 함께 보여 "부산 중구"처럼 구분됩니다.
const CITY_NAMES: Record<string, string> = {
  // 서울 구
  jongno: "종로구", jung: "중구", yongsan: "용산구", seongdong: "성동구", gwangjin: "광진구", dongdaemun: "동대문구", jungnang: "중랑구",
  seongbuk: "성북구", gangbuk: "강북구", dobong: "도봉구", nowon: "노원구", eunpyeong: "은평구", seodaemun: "서대문구", mapo: "마포구",
  yangcheon: "양천구", gangseo: "강서구", guro: "구로구", geumcheon: "금천구", yeongdeungpo: "영등포구", dongjak: "동작구", gwanak: "관악구",
  seocho: "서초구", gangnam: "강남구", songpa: "송파구", gangdong: "강동구",
  // 광역시 구·군
  dong: "동구", seo: "서구", nam: "남구", buk: "북구", haeundae: "해운대구", suyeong: "수영구", busanjin: "부산진구", dongnae: "동래구",
  saha: "사하구", sasang: "사상구", geumjeong: "금정구", yeonje: "연제구", gijang: "기장군", yeongdo: "영도구", namdong: "남동구",
  bupyeong: "부평구", gyeyang: "계양구", yeonsu: "연수구", michuhol: "미추홀구", ganghwa: "강화군", ongjin: "옹진군", suseong: "수성구",
  dalseo: "달서구", dalseong: "달성군", yuseong: "유성구", daedeok: "대덕구", gwangsan: "광산구", ulju: "울주군",
  // 경기
  suwon: "수원시", seongnam: "성남시", bundang: "성남시 분당구", goyang: "고양시", ilsan: "고양시 일산", yongin: "용인시", suji: "용인시 수지구",
  giheung: "용인시 기흥구", bucheon: "부천시", ansan: "안산시", anyang: "안양시", namyangju: "남양주시", hwaseong: "화성시", dongtan: "화성시 동탄",
  pyeongtaek: "평택시", uijeongbu: "의정부시", siheung: "시흥시", paju: "파주시", gimpo: "김포시", gwangmyeong: "광명시", gunpo: "군포시",
  hanam: "하남시", osan: "오산시", icheon: "이천시", anseong: "안성시", uiwang: "의왕시", yangju: "양주시", pocheon: "포천시", yeoju: "여주시",
  dongducheon: "동두천시", gwacheon: "과천시", guri: "구리시", yangpyeong: "양평군", gapyeong: "가평군", yeoncheon: "연천군",
  // 큰 시의 구(일반구)
  ilsandong: "고양시 일산동구", ilsanseo: "고양시 일산서구", deogyang: "고양시 덕양구", sujeong: "성남시 수정구", jungwon: "성남시 중원구",
  danwon: "안산시 단원구", sangnok: "안산시 상록구", manan: "안양시 만안구", dongan: "안양시 동안구", jangan: "수원시 장안구",
  gwonseon: "수원시 권선구", paldal: "수원시 팔달구", yeongtong: "수원시 영통구", cheoin: "용인시 처인구", wonmi: "부천시 원미구",
  sosa: "부천시 소사구", ojeong: "부천시 오정구", heungdeok: "청주시 흥덕구", seowon: "청주시 서원구", sangdang: "청주시 상당구",
  cheongwon: "청주시 청원구", dongnam: "천안시 동남구", seobuk: "천안시 서북구", wansan: "전주시 완산구", deokjin: "전주시 덕진구",
  uichang: "창원시 의창구", seongsan: "창원시 성산구", masanhappo: "창원시 마산합포구", masanhoewon: "창원시 마산회원구",
  // 강원
  chuncheon: "춘천시", wonju: "원주시", gangneung: "강릉시", donghae: "동해시", taebaek: "태백시", sokcho: "속초시", samcheok: "삼척시",
  hongcheon: "홍천군", hoengseong: "횡성군", pyeongchang: "평창군", jeongseon: "정선군", cheorwon: "철원군", hwacheon: "화천군",
  yanggu: "양구군", inje: "인제군", goseong: "고성군", yangyang: "양양군", yeongwol: "영월군",
  // 충북
  cheongju: "청주시", chungju: "충주시", jecheon: "제천시", boeun: "보은군", okcheon: "옥천군", yeongdong: "영동군", jincheon: "진천군",
  goesan: "괴산군", eumseong: "음성군", danyang: "단양군", jeungpyeong: "증평군",
  // 충남
  cheonan: "천안시", asan: "아산시", gongju: "공주시", boryeong: "보령시", seosan: "서산시", nonsan: "논산시", gyeryong: "계룡시",
  dangjin: "당진시", geumsan: "금산군", buyeo: "부여군", seocheon: "서천군", cheongyang: "청양군", hongseong: "홍성군", yesan: "예산군", taean: "태안군",
  // 전북
  jeonju: "전주시", gunsan: "군산시", iksan: "익산시", jeongeup: "정읍시", namwon: "남원시", gimje: "김제시", wanju: "완주군", jinan: "진안군",
  muju: "무주군", jangsu: "장수군", imsil: "임실군", sunchang: "순창군", gochang: "고창군", buan: "부안군",
  // 전남
  mokpo: "목포시", yeosu: "여수시", suncheon: "순천시", naju: "나주시", gwangyang: "광양시", damyang: "담양군", gokseong: "곡성군",
  gurye: "구례군", goheung: "고흥군", boseong: "보성군", hwasun: "화순군", jangheung: "장흥군", gangjin: "강진군", haenam: "해남군",
  yeongam: "영암군", muan: "무안군", hampyeong: "함평군", yeonggwang: "영광군", jangseong: "장성군", wando: "완도군", jindo: "진도군", sinan: "신안군",
  // 경북
  pohang: "포항시", gyeongju: "경주시", gimcheon: "김천시", andong: "안동시", gumi: "구미시", yeongju: "영주시", yeongcheon: "영천시",
  sangju: "상주시", mungyeong: "문경시", gyeongsan: "경산시", uiseong: "의성군", cheongsong: "청송군", yeongyang: "영양군", yeongdeok: "영덕군",
  cheongdo: "청도군", goryeong: "고령군", seongju: "성주군", chilgok: "칠곡군", yecheon: "예천군", bonghwa: "봉화군", uljin: "울진군",
  ulleung: "울릉군", gunwi: "군위군",
  // 경남
  changwon: "창원시", masan: "창원시 마산", jinhae: "창원시 진해", jinju: "진주시", tongyeong: "통영시", sacheon: "사천시", gimhae: "김해시",
  miryang: "밀양시", geoje: "거제시", yangsan: "양산시", uiryeong: "의령군", haman: "함안군", changnyeong: "창녕군", namhae: "남해군",
  hadong: "하동군", sancheong: "산청군", hamyang: "함양군", geochang: "거창군", hapcheon: "합천군",
  // 제주 · 광역시 이름(다른 시·도로 나올 때)
  jeju: "제주시", seogwipo: "서귀포시", seoul: "서울", busan: "부산", daegu: "대구", incheon: "인천", gwangju: "광주시", daejeon: "대전", ulsan: "울산", sejong: "세종"
};

export function krRegionName(region: string | null | undefined): string | null {
  const code = String(region ?? "").trim().toUpperCase().replace(/^KR-/, "");
  return KR_REGIONS[code] ?? null;
}

// "Seongnam-si" → "seongnam" · "Jeju City" → "jeju" · "Gangnam-gu" → "gangnam"
export function cityKey(city: string | null | undefined): string {
  return String(city ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z\s-]/g, "")
    .trim()
    .replace(/[\s-]+(si|gu|gun|dong|eup|myeon|city)$/u, "")
    .replace(/[\s-]+/g, "");
}

export function krCityName(city: string | null | undefined): string | null {
  const key = cityKey(city);
  return key ? CITY_NAMES[key] ?? null : null;
}

function countryName(code: string): string {
  try {
    const name = new Intl.DisplayNames(["ko"], { type: "region" }).of(code);
    return name && name !== code ? name : code;
  } catch {
    return code;
  }
}

// 화면 이름: 한국이면 "시·도 + 시군구(아는 이름일 때)", 해외면 나라 이름, 아무 정보가 없으면 "지역 모름"
export function sellerGeoLabel(entry: Pick<SellerGeoEntry, "country" | "region" | "city">): { label: string; domestic: boolean } {
  const country = String(entry.country ?? "").trim().toUpperCase();
  if (!country) return { label: "지역 모름", domestic: false };
  if (country !== "KR") return { label: countryName(country), domestic: false };
  const regionCode = String(entry.region ?? "").trim().toUpperCase().replace(/^KR-/, "");
  const region = krRegionName(regionCode);
  const key = cityKey(entry.city);
  const sameAsMetro = key && METRO_CITY[regionCode] === key;
  const city = sameAsMetro ? null : krCityName(entry.city);
  if (region && city) return { label: `${region} ${city}`, domestic: true };
  if (region) return { label: region, domestic: true };
  if (city) return { label: city, domestic: true };
  return { label: "국내(지역 모름)", domestic: true };
}

export function sellerGeoView(entry: SellerGeoEntry | null | undefined): SellerGeoView | null {
  if (!entry) return null;
  return { ...entry, ...sellerGeoLabel(entry) };
}

// 지역 묶음 열쇠(가입 지역별 수): 한국은 시·도, 해외는 나라, 모르면 "?"
export function sellerGeoGroupKey(entry: Pick<SellerGeoEntry, "country" | "region">): string {
  const country = String(entry.country ?? "").trim().toUpperCase();
  if (!country) return "?";
  if (country !== "KR") return country;
  const region = krRegionName(entry.region);
  return region ? `KR-${region}` : "KR";
}

export function sellerGeoGroupLabel(key: string): string {
  if (key === "?") return "지역 모름";
  if (key === "KR") return "국내(지역 모름)";
  if (key.startsWith("KR-")) return key.slice(3);
  return countryName(key);
}

// 관리자 회원 찾기에서 검색어가 시·도 이름인지("경기" · "경기도" · "서울특별시" · "충청북도") — 맞으면 그 지역 번호(강원·전북은 새 번호도), 아니면 []
const KR_REGION_LONG: Record<string, string> = { 충청북: "충북", 충청남: "충남", 전라북: "전북", 전라남: "전남", 경상북: "경북", 경상남: "경남" };
export function krRegionCodesOf(text: string | null | undefined): string[] {
  const raw = String(text ?? "").trim().replace(/\s+/g, "").replace(/(특별자치시|특별자치도|특별시|광역시|도|시)$/u, "");
  const name = KR_REGION_LONG[raw] ?? raw;
  if (!name) return [];
  return Object.entries(KR_REGIONS).filter(([, label]) => label === name).map(([code]) => code);
}

// 관리자 회원 찾기에서 검색어가 IP 주소인지(IPv4 네 자리 · IPv6) — 맞으면 정리한 IP, 아니면 null
export function geoIpQuery(text: string | null | undefined): string | null {
  const value = String(text ?? "").trim();
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(value)) return value.split(".").every((part) => Number(part) <= 255) ? value : null;
  if (/^[0-9a-fA-F:]{2,45}$/.test(value) && (value.match(/:/g) ?? []).length >= 2) return value.toLowerCase();
  return null;
}

// 머리글 값 정리(이상한 값은 버림)
export function cleanGeoHeaders(input: { ip?: string | null; country?: string | null; region?: string | null; city?: string | null }): Omit<SellerGeoEntry, "at"> {
  const ip = String(input.ip ?? "").split(",")[0].trim();
  const country = String(input.country ?? "").trim().toUpperCase();
  const region = String(input.region ?? "").trim().toUpperCase();
  let city = String(input.city ?? "").trim();
  try { city = decodeURIComponent(city); } catch { /* 그대로 */ }
  city = Array.from(city).filter((char) => char >= " " && !"<>\"'".includes(char)).join("").slice(0, 80).trim();
  return {
    ip: /^[0-9a-fA-F:.]{3,45}$/.test(ip) ? ip : null,
    country: /^[A-Z]{2}$/.test(country) && country !== "XX" ? country : null,
    region: /^[0-9A-Z]{1,3}$/.test(region) ? region : null,
    city: city || null
  };
}
