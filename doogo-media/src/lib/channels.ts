/**
 * 두고미디어 온드미디어 유튜브 채널 (2026-12 기준, 각 채널 페이지에서 가져온 실제 배너·프로필·영상)
 * 이미지는 public/media/yt 에 저장돼 있어요. 새 영상을 걸고 싶으면 videos 에 id·제목만 추가하고
 * https://i.ytimg.com/vi/{id}/maxresdefault.jpg 를 640×360 webp 로 저장하면 돼요.
 */
export type Channel = {
  id: string;
  name: string;
  handle: string;
  href: string;
  channelId: string;
  banner: string;
  /** 카드 배너를 자를 때 기준 위치 (CSS object-position 가로값) */
  bannerPos: string;
  avatar: string;
  tagline: string;
  desc: string;
  topics: string[];
};

export const CHANNELS: Channel[] = [
  {
    id: "mun",
    name: "두고보는 문대표",
    handle: "@두고보는문대표",
    href: "https://www.youtube.com/@%EB%91%90%EA%B3%A0%EB%B3%B4%EB%8A%94%EB%AC%B8%EB%8C%80%ED%91%9C",
    channelId: "UCo1RxkVgrVSn0fZQqcWmn_Q",
    banner: "/media/yt/banner-mun.webp",
    bannerPos: "78%",
    avatar: "/media/yt/av-mun.webp",
    tagline: "창업 · 커머스 · 브랜드 성장 스토리",
    desc: "뉴질랜드에서 시작해 온라인에서 브랜드를 만들어 온 두고그룹 문대표가 상품 소싱, 온라인 창업, 커머스 실전 노하우를 전합니다.",
    topics: ["온라인 창업", "상품 소싱", "커머스 툴 리뷰", "브랜드 협업"],
  },
  {
    id: "donmat",
    name: "돈맛",
    handle: "@돈맛스토리",
    href: "https://www.youtube.com/@%EB%8F%88%EB%A7%9B%EC%8A%A4%ED%86%A0%EB%A6%AC",
    channelId: "UCA6UnyD6RwktJ4550aso7yQ",
    banner: "/media/yt/banner-donmat.webp",
    bannerPos: "0%",
    avatar: "/media/yt/av-donmat.webp",
    tagline: "돈 맛 본 사람들의 진짜 이야기",
    desc: "돈을 많이 버는 사장님, 부자, 업계 고수를 직접 찾아가 어떻게 벌고 쓰고 사는지 카메라에 담는 인터뷰 채널입니다.",
    topics: ["사장님 인터뷰", "자수성가 스토리", "부업·창업", "휴먼 다큐"],
  },
];

export type Video = { id: string; channel: Channel["id"]; title: string; kind: string };

/** 채널에 실제로 발행된 영상 (최신순) */
export const VIDEOS: Video[] = [
  { id: "igyBH4l8wRU", channel: "donmat", title: "“아직 저밖에 못해요” 아시아 유일 건기식 부업으로 월 매출 5억 찍은 38세 남자", kind: "사장님 인터뷰" },
  { id: "o1ErDBr4TCc", channel: "mun", title: "재고 없이 링크 하나로 부업? 캐치셀 사용법부터 상품 추천 꿀팁까지", kind: "서비스 리뷰" },
  { id: "L1X_BF5mha4", channel: "mun", title: "사진 2장 넣었더니 상세페이지 완성? AI 후커블 직접 써봤습니다", kind: "서비스 리뷰" },
  { id: "Secu8k8jL5U", channel: "mun", title: "해외송금, 아직도 은행에서? 수수료 줄이는 법｜유트랜스퍼Biz 사용법", kind: "서비스 리뷰" },
  { id: "bheb4jeELI8", channel: "mun", title: "발주오라 일주일 써보니, 이 기능이 1위! 도매 업무 자동화 TOP 4", kind: "서비스 리뷰" },
  { id: "NkjxOYH0zxE", channel: "mun", title: "두고그룹 공식 소개 | 교육·제조·커머스·마케팅을 연결하다", kind: "기업 소개" },
  { id: "jo3A5hBZXA8", channel: "mun", title: "사업 시작하는데 사무실부터 계약? 비상주 사무실 알아보기", kind: "브랜디드 콘텐츠" },
  { id: "ctQ5RmIndmM", channel: "mun", title: "도매 주문·발주·정산, 아직도 엑셀로? 발주오라 ERP로 한 번에 관리하기", kind: "실전 사용편" },
  { id: "z82Nu9tj-oc", channel: "mun", title: "[두잉고] 쿠팡 상품등록 초보도 가능한 실전 방법", kind: "강의형 콘텐츠" },
];

export const videoUrl = (id: string) => `https://www.youtube.com/watch?v=${id}`;
export const videoThumb = (id: string) => `/media/yt/${id}.webp`;
export const channelOf = (id: Channel["id"]) => CHANNELS.find((c) => c.id === id)!;
