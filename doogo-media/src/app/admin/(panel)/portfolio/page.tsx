import Link from "next/link";
import { listPortfolio } from "@/lib/portfolio";
import { FILM_CATEGORIES, PHOTO_CATEGORIES, isPlaceholder, placeholderGradient, thumbOf } from "@/lib/portfolio-shared";
import { addPortfolioItem, deletePortfolioItem, savePortfolioItem } from "../../actions";
import { ActionForm, ConfirmForm, Submit } from "@/components/admin/Forms";

export const metadata = { title: "포트폴리오" };

export default async function AdminPortfolio({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const kind = sp.kind === "photo" ? "photo" : "film";
  const items = await listPortfolio(kind, { featuredOnly: false });
  const cats: readonly string[] = kind === "film" ? FILM_CATEGORIES : PHOTO_CATEGORIES;
  const waiting = items.filter((i) => isPlaceholder(i)).length;
  const featured = items.filter((i) => i.featured).length;

  return (
    <>
      <div className="ad-head">
        <div>
          <h1>포트폴리오</h1>
          <p>
            지금 보이는 그라데이션 칸은 ‘교체 대기’ 자리예요. 하나씩 열어서 두고미디어 작업물 주소를 넣으면 사이트에 바로 바뀌어요.
          </p>
        </div>
        <form action={addPortfolioItem}>
          <input type="hidden" name="kind" value={kind} />
          <Submit label={kind === "film" ? "+ 영상 칸 추가" : "+ 사진 칸 추가"} className="ad-btn accent sm" />
        </form>
      </div>

      <div className="ad-filters">
        <nav className="ad-tabs" aria-label="종류">
          <Link href="/admin/portfolio" className={kind === "film" ? "on" : ""}>
            영상
          </Link>
          <Link href="/admin/portfolio?kind=photo" className={kind === "photo" ? "on" : ""}>
            사진
          </Link>
        </nav>
        <span style={{ fontSize: 13.5, color: "var(--muted)" }}>
          전체 {items.length}개 · 교체 대기 <b style={{ color: "var(--accent)" }}>{waiting}</b>개 · 홈 화면 노출 {featured}개
        </span>
      </div>

      <div className="ad-alert ok">
        {kind === "film" ? (
          <>
            <b>영상 바꾸는 법:</b> 유튜브 주소(일반·쇼츠 모두)를 붙여 넣으면 썸네일까지 자동으로 잡혀요. mp4 주소를 넣을 때는 대표 이미지 주소도 함께 넣어 주세요. 세로
            영상(쇼츠·릴스)은 ‘세로 영상’에 체크하세요. 홈 화면에는 ‘홈 화면에 노출’ 체크한 영상이 순서대로 보여요(지금 {featured}개).
          </>
        ) : (
          <>
            <b>사진 바꾸는 법:</b> 이미지 주소(https://… .jpg / .png / .webp)를 붙여 넣으세요. 구글 드라이브 공유 링크는 바로 안 보일 수 있어서, 이미지 호스팅이나
            사이트 서버에 올린 주소를 권장해요. 홈 화면에는 ‘홈 화면에 노출’ 체크한 사진이 순서대로 보여요.
          </>
        )}
      </div>

      <div className="ad-pf">
        {items.map((it, idx) => {
          const ph = isPlaceholder(it);
          const thumb = thumbOf(it);
          return (
            <details key={it.id}>
              <summary>
                <span className="no">{idx + 1}</span>
                <span
                  className={`th${it.vertical ? " v" : ""}`}
                  style={ph || !thumb ? { background: placeholderGradient(it.id) } : { backgroundImage: `url("${thumb.replace(/"/g, "%22")}")` }}
                >
                  {ph ? <em>교체 대기</em> : !thumb ? <em>{it.media_type === "video" ? "MP4" : "등록됨"}</em> : null}
                </span>
                <span className="nm">
                  <b>
                    {it.brand ? `${it.brand} · ` : ""}
                    {it.title}
                  </b>
                  <small>
                    {it.category} · {ph ? "아직 두고미디어 작업물이 없어요" : it.media_type === "youtube" ? "유튜브" : it.media_type === "video" ? "영상 파일" : "이미지"}
                  </small>
                </span>
                <span className="fl">
                  {ph && <span className="bdg requested">교체 대기</span>}
                  {it.featured ? <span className="bdg confirmed">홈 노출</span> : null}
                </span>
              </summary>
              <div className="body">
                <ActionForm
                  action={savePortfolioItem}
                  submitLabel="저장"
                  submitClass="ad-btn accent"
                  extraActions={<span style={{ fontSize: 12.5, color: "var(--faint)" }}>저장하면 사이트에 바로 반영돼요</span>}
                >
                  <input type="hidden" name="id" value={it.id} />
                  <div className="ad-row">
                    <label className="ad-f">
                      제목
                      <input type="text" name="title" defaultValue={it.title} maxLength={200} required />
                    </label>
                    <label className="ad-f">
                      브랜드 (선택)
                      <input type="text" name="brand" defaultValue={it.brand} maxLength={100} placeholder="예: 두고커피" />
                    </label>
                    <label className="ad-f">
                      분류
                      <select name="category" defaultValue={cats.includes(it.category) ? it.category : cats[0]}>
                        {cats.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <label className="ad-f">
                    {kind === "film" ? "영상 주소 (유튜브 또는 mp4)" : "이미지 주소"}
                    <input
                      type="text"
                      inputMode="url"
                      name="media_url"
                      defaultValue={it.media_url}
                      maxLength={1000}
                      placeholder={kind === "film" ? "https://www.youtube.com/watch?v=… 또는 https://…/video.mp4" : "https://…/photo.jpg"}
                    />
                    <span className="help">비우면 다시 ‘교체 대기’ 칸이 돼요.</span>
                  </label>
                  <div className="ad-row">
                    <label className="ad-f">
                      대표 이미지 주소 (선택)
                      <input type="text"
                      inputMode="url" name="thumb_url" defaultValue={it.thumb_url} maxLength={1000} placeholder="비우면 유튜브 썸네일 / 이미지 자체를 써요" />
                    </label>
                    <label className="ad-f">
                      주소 종류
                      <select name="media_type" defaultValue="auto">
                        <option value="auto">자동 판단</option>
                        <option value="youtube">유튜브</option>
                        <option value="video">영상 파일(mp4)</option>
                        <option value="image">이미지</option>
                      </select>
                    </label>
                    <label className="ad-f">
                      순서 (작을수록 앞)
                      <input type="number" name="sort_order" defaultValue={it.sort_order} min={0} max={9999} />
                    </label>
                  </div>
                  <div className="ad-actions">
                    <label className="ad-check">
                      <input type="checkbox" name="featured" value="1" defaultChecked={Boolean(it.featured)} /> 홈 화면에 노출
                    </label>
                    {kind === "film" && (
                      <label className="ad-check">
                        <input type="checkbox" name="vertical" value="1" defaultChecked={Boolean(it.vertical)} /> 세로 영상 (쇼츠·릴스)
                      </label>
                    )}
                  </div>
                </ActionForm>
                <div style={{ marginTop: 12, display: "flex", justifyContent: "flex-end" }}>
                  <ConfirmForm action={deletePortfolioItem} id={it.id} label="이 칸 삭제" confirmText="이 포트폴리오 칸을 삭제할까요?" />
                </div>
              </div>
            </details>
          );
        })}
      </div>
    </>
  );
}
