import { youtubeId } from "@/lib/portfolio-shared";

/** 히어로 배경: 영상 주소가 있으면 영상, 없으면 브랜드 그라데이션 + 심볼 */
export default function HeroMedia({ videoUrl, posterUrl }: { videoUrl: string; posterUrl: string }) {
  const yt = videoUrl ? youtubeId(videoUrl) : null;
  if (yt) {
    return (
      <div className="hero-bg" aria-hidden="true">
        {posterUrl && <img src={posterUrl} alt="" />}
        <iframe
          src={`https://www.youtube-nocookie.com/embed/${yt}?autoplay=1&mute=1&loop=1&playlist=${yt}&controls=0&rel=0&playsinline=1&modestbranding=1`}
          title="배경 영상"
          allow="autoplay; encrypted-media"
          tabIndex={-1}
        />
        <div className="hero-shade" />
      </div>
    );
  }
  if (videoUrl) {
    return (
      <div className="hero-bg" aria-hidden="true">
        <video src={videoUrl} poster={posterUrl || undefined} autoPlay muted loop playsInline preload="metadata" />
        <div className="hero-shade" />
      </div>
    );
  }
  return (
    <div className="hero-bg" aria-hidden="true">
      <div className="hero-grad" />
      {posterUrl ? (
        <img src={posterUrl} alt="" style={{ position: "absolute", inset: 0 }} />
      ) : (
        <img className="hero-sym" src="/brand/symbol-white-lg.webp" alt="" />
      )}
      <div className="hero-shade" />
    </div>
  );
}
