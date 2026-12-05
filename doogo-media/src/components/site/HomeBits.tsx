"use client";

import { useSiteUI } from "./SiteUI";

export function HeroButtons() {
  const { openQuote } = useSiteUI();
  return (
    <div className="btns">
      <button type="button" className="btn btn-primary" onClick={() => openQuote({ from: "hero" })}>
        1분 견적 받기
      </button>
      <a className="btn btn-ghost-light" href="#portfolio">
        포트폴리오 보기
      </a>
    </div>
  );
}

const SERVICES = [
  { en: "PHOTO", title: "제품·모델 촬영", desc: "상세페이지·광고·SNS용 제품 컷과 모델 컷. 원하는 규격으로 납품.", services: ["제품 연출", "모델 화보"] },
  { en: "SHORT-FORM", title: "숏폼·SNS 영상", desc: "릴스·틱톡·쇼츠 광고 소재를 촬영부터 편집까지.", services: ["숏폼·SNS 영상"] },
  { en: "FILM", title: "브랜드필름·TVC", desc: "시네마 카메라 촬영부터 편집·컬러·후반까지.", services: ["브랜드필름·TVC"] },
];

export function ServiceCards() {
  const { openQuote } = useSiteUI();
  return (
    <div className="svc-grid">
      {SERVICES.map((s) => (
        <button key={s.en} type="button" className="svc" onClick={() => openQuote({ services: s.services, from: "service" })}>
          <span className="en">{s.en}</span>
          <h3>{s.title}</h3>
          <p>{s.desc}</p>
          <span className="go">이 작업으로 견적 받기 →</span>
        </button>
      ))}
    </div>
  );
}
