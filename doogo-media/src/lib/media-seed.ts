/**
 * 포트폴리오·히어로·고객사·스튜디오 기본 미디어 (public/media).
 * DB 마이그레이션이 비어 있는(교체 예정) 자리에만 한 번 채워 넣어요.
 * 관리자 화면에서 바꾸거나 지운 내용은 다시 덮어쓰지 않아요.
 */
export type SeedItem = { title: string; brand: string; category: string; media_type: "youtube" | "video" | "image"; media_url: string; thumb_url: string; vertical: number };

export const SEED_FILMS: SeedItem[] = [
  { title: "The Sandwich of Sandwiches (Full ver.)", brand: "JIMMY JOHNS KOREA", category: "브랜드필름", media_type: "youtube", media_url: "https://www.youtube.com/watch?v=aM_5yoSkIlg", thumb_url: "https://i.ytimg.com/vi/aM_5yoSkIlg/hq2.jpg", vertical: 0 },
  { title: "보툴그래핀 마스크 제품 영상", brand: "Arocell 아로셀", category: "제품 영상", media_type: "youtube", media_url: "https://www.youtube.com/watch?v=xvi5NvyYJys", thumb_url: "https://i.ytimg.com/vi/xvi5NvyYJys/hq1.jpg", vertical: 0 },
  { title: "캠페인 영상", brand: "IUNIK 아이유닉", category: "브랜드필름", media_type: "youtube", media_url: "https://www.youtube.com/watch?v=jXKZLyyyg6Q", thumb_url: "https://i.ytimg.com/vi/jXKZLyyyg6Q/hq3.jpg", vertical: 0 },
  { title: "롯데백화점 추석마중 2024 (30s)", brand: "Lotte 롯데", category: "브랜드필름", media_type: "youtube", media_url: "https://www.youtube.com/watch?v=Ner9dKHfNtA", thumb_url: "https://i.ytimg.com/vi/Ner9dKHfNtA/maxresdefault.jpg", vertical: 0 },
  { title: "마시는콜라겐 숏폼 (20s)", brand: "Arocell 아로셀", category: "숏폼·콘텐츠", media_type: "video", media_url: "/media/film/film5.mp4", thumb_url: "/media/film/film5.jpg", vertical: 1 },
  { title: "세로 광고 영상 (20s)", brand: "The Whoo 더후", category: "숏폼·콘텐츠", media_type: "video", media_url: "/media/film/film6.mp4", thumb_url: "/media/film/film6.jpg", vertical: 1 },
  { title: "제품 영상", brand: "좋은데이", category: "제품 영상", media_type: "video", media_url: "/media/film/film7.mp4", thumb_url: "/media/film/film7.jpg", vertical: 0 },
];

/** 사진: [분류, 파일 번호] — /media/photo/pNN.webp (크게 보기), pNN-t.webp (목록) */
const PHOTO_ORDER: Array<[string, number]> = [
  ["제품", 1], ["제품", 2], ["제품", 3], ["제품", 4], ["모델", 5], ["모델", 6],
  ["제품", 7], ["제품", 8], ["모델", 9], ["모델", 10], ["제품", 11], ["모델", 12],
  ["모델", 13], ["제품", 14], ["모델", 15], ["모델", 16], ["제품", 17], ["제품", 18],
  ["제품", 19], ["제품", 20], ["제품", 21], ["모델", 22], ["제품", 23], ["제품", 24],
  ["제품", 25], ["모델", 26], ["제품", 27],
];

export const SEED_PHOTOS: SeedItem[] = PHOTO_ORDER.map(([category, n]) => {
  const f = String(n).padStart(2, "0");
  return { title: `${category} 작업`, brand: "", category, media_type: "image", media_url: `/media/photo/p${f}.webp`, thumb_url: `/media/photo/p${f}-t.webp`, vertical: 0 };
});

const CLIENT_LOGOS = ["lghnh", "loreal", "thewhoo", "belif", "cnp", "thefaceshop", "beyond", "mediheal", "vdl", "naturerepublic", "thesaem", "somebymi", "aprilskin", "euthymol", "drgroot", "coreana", "lotte", "dongwha", "donga", "yuhankimberly", "cocacola"];

export const SEED_SETTINGS: Record<string, string> = {
  hero_video_url: "/media/hero/showreel.mp4",
  hero_poster_url: "/media/hero/poster.jpg",
  client_logos: CLIENT_LOGOS.map((n) => `/media/clients/${n}.webp`).join("\n"),
  studio_1_image: "/media/studio/horizon.jpg",
  studio_2_image: "/media/studio/makeup.jpg",
  studio_3_image: "/media/studio/lounge.jpg",
  studio_4_image: "/media/studio/elevator.jpg",
};
