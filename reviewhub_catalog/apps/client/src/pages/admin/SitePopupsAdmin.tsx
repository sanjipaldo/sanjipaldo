// 관리자 > 공지·운영 > 팝업 관리(2026-12-14 관리자 요청 "두고클래스(두잉고)처럼 — 위탁셀러가 보는 공개 단가표에 팝업창, 공급사들이 들어왔을 때
// 팝업창. 팝업창에 링크를 넣을 수 있게 해서 특정한 링크로 새 창으로 넘어가게").
// - 목록: 위에 있는 팝업부터 하나씩 보임(닫으면 다음) · 상태(게시 중·예약·끝남·꺼짐) · 보여 줄 곳 · 기간 · 링크 · 순서 ↑↓ · 미리보기 · 고치기 · 켜기/끄기 · 지우기
// - 만들기·고치기 창: 보여 줄 곳(공개 단가표·공급사 센터) · 작은 꼬리표 · 제목 · 내용 · 이미지(올리기, 작은 그림/큰 그림) · 버튼 글자 · 링크(새 창) ·
//   색(두고푸드 초록·검정·흰색) · 게시 기간 · 게시하기, 오른쪽(휴대폰은 아래)에 바로 보이는 미리보기.
// 입력 검사는 서버와 같은 규칙(packages/shared/src/site-popups.ts). API: /api/catalog/admin/popups…(관리자만).
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { ArrowDown, ArrowUp, Eye, ImagePlus, Pencil, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { apiFetch } from "@/lib/api";
import { Icon3D } from "@/components/icon3d/Icon3D";
import SitePopupDialog, { SitePopupCard } from "@/components/site-popup/SitePopupDialog";
import {
  SITE_POPUP_AUDIENCE_LABELS,
  SITE_POPUP_AUDIENCES,
  SITE_POPUP_IMAGE_LAYOUT_LABELS,
  SITE_POPUP_IMAGE_LAYOUTS,
  SITE_POPUP_LIMITS,
  SITE_POPUP_STATUS_LABELS,
  SITE_POPUP_THEME_LABELS,
  SITE_POPUP_THEMES,
  normalizeSitePopupInput,
  sitePopupPeriodText,
  type SitePopupAdminView,
  type SitePopupAudience,
  type SitePopupImageLayout,
  type SitePopupTheme,
  type SitePopupView
} from "@repo/shared/site-popups";
import { AdminSheetModal } from "./admin-sheet-modal";
import { jsonInit, readData } from "./sales-admin-shared";
import "./sales-admin.css";
import "./site-popups-admin.css";

type Draft = {
  id: string | null;
  audiences: SitePopupAudience[];
  badge: string;
  title: string;
  body: string;
  imageUrl: string;
  imageLayout: SitePopupImageLayout;
  buttonLabel: string;
  linkUrl: string;
  theme: SitePopupTheme;
  startDate: string;
  endDate: string;
  isActive: boolean;
};

const EMPTY_DRAFT: Draft = {
  id: null,
  audiences: ["public"],
  badge: "",
  title: "",
  body: "",
  imageUrl: "",
  imageLayout: "tile",
  buttonLabel: "",
  linkUrl: "",
  theme: "green",
  startDate: "",
  endDate: "",
  isActive: true
};

function draftOf(popup: SitePopupAdminView): Draft {
  return {
    id: popup.id,
    audiences: [...popup.audiences],
    badge: popup.badge,
    title: popup.title,
    body: popup.body,
    imageUrl: popup.imageUrl ?? "",
    imageLayout: popup.imageLayout,
    buttonLabel: popup.buttonLabel,
    linkUrl: popup.linkUrl ?? "",
    theme: popup.theme,
    startDate: popup.startDate ?? "",
    endDate: popup.endDate ?? "",
    isActive: popup.isActive
  };
}

function bodyOf(draft: Draft) {
  return {
    audiences: draft.audiences,
    badge: draft.badge,
    title: draft.title,
    body: draft.body,
    imageUrl: draft.imageUrl,
    imageLayout: draft.imageLayout,
    buttonLabel: draft.buttonLabel,
    linkUrl: draft.linkUrl,
    theme: draft.theme,
    startDate: draft.startDate || null,
    endDate: draft.endDate || null,
    isActive: draft.isActive
  };
}

function previewOf(draft: Draft): SitePopupView {
  return {
    id: draft.id ?? "preview",
    badge: draft.badge.trim(),
    title: draft.title.trim() || "제목을 입력해 주세요",
    body: draft.body.trim(),
    imageUrl: draft.imageUrl.trim() || null,
    imageLayout: draft.imageLayout,
    buttonLabel: draft.buttonLabel.trim() || (draft.linkUrl.trim() ? "자세히 보기" : ""),
    linkUrl: draft.linkUrl.trim() || null,
    theme: draft.theme,
    updatedAt: ""
  };
}

function linkHost(url: string | null) {
  if (!url) return null;
  if (url.startsWith("/")) return `두고푸드 ${url}`;
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function editedText(value: string) {
  if (!value) return "";
  return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(value));
}

export function SitePopupsAdmin() {
  const [popups, setPopups] = useState<SitePopupAdminView[] | null>(null);
  const [filter, setFilter] = useState<"all" | SitePopupAudience>("all");
  const [editing, setEditing] = useState<Draft | null>(null);
  const [previewing, setPreviewing] = useState<SitePopupView | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setPopups((await readData<{ popups: SitePopupAdminView[] }>(await apiFetch("/catalog/admin/popups", { silent: true }))).popups);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "팝업 목록을 불러오지 못했어요.");
      setPopups([]);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const counts = useMemo(() => ({
    all: popups?.length ?? 0,
    public: popups?.filter((popup) => popup.audiences.includes("public")).length ?? 0,
    supplier: popups?.filter((popup) => popup.audiences.includes("supplier")).length ?? 0
  }), [popups]);
  const shown = useMemo(() => (popups ?? []).filter((popup) => filter === "all" || popup.audiences.includes(filter)), [popups, filter]);

  const toggle = async (popup: SitePopupAdminView) => {
    setBusy(true);
    try {
      const updated = (await readData<{ popup: SitePopupAdminView }>(await apiFetch(`/catalog/admin/popups/${encodeURIComponent(popup.id)}/active`, { ...jsonInit("PUT", { isActive: !popup.isActive }), silent: true }))).popup;
      setPopups((items) => items?.map((item) => (item.id === updated.id ? updated : item)) ?? items);
      toast.success(updated.isActive ? `'${firstLine(updated.title)}' 팝업을 켰어요.` : `'${firstLine(updated.title)}' 팝업을 껐어요. 더는 띄우지 않아요.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "팝업을 바꾸지 못했어요.");
    } finally {
      setBusy(false);
    }
  };

  const move = async (popup: SitePopupAdminView, direction: -1 | 1) => {
    if (!popups) return;
    const ids = popups.map((item) => item.id);
    const index = ids.indexOf(popup.id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target]!, ids[index]!];
    const byId = new Map(popups.map((item) => [item.id, item]));
    setPopups(ids.map((id) => byId.get(id)!));
    try {
      await readData(await apiFetch("/catalog/admin/popups/order", { ...jsonInit("PUT", { ids }), silent: true }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "순서를 바꾸지 못했어요.");
      await load();
    }
  };

  const remove = async (popup: SitePopupAdminView) => {
    if (!window.confirm(`'${firstLine(popup.title)}' 팝업을 지울까요? 되돌릴 수 없어요.`)) return;
    setBusy(true);
    try {
      await readData(await apiFetch(`/catalog/admin/popups/${encodeURIComponent(popup.id)}`, { method: "DELETE", silent: true }));
      setPopups((items) => items?.filter((item) => item.id !== popup.id) ?? items);
      toast.success("팝업을 지웠어요.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "팝업을 지우지 못했어요.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sa-page spa-page">
      <div className="admin-page-heading spa-heading">
        <div>
          <span>POPUPS</span>
          <h1>팝업 관리</h1>
          <p>공개 단가표(위탁셀러)·공급사 센터에 들어올 때 띄우는 팝업이에요. 버튼을 누르면 넣은 링크가 새 창으로 열리고, 보는 사람은 '오늘 하루 안 보기'로 하루 동안 숨길 수 있어요.</p>
        </div>
        <button type="button" className="primary-action spa-new" onClick={() => setEditing({ ...EMPTY_DRAFT })}><Plus size={16} aria-hidden="true" /> 새 팝업</button>
      </div>

      <section className="admin-card">
        <div className="card-heading">
          <Icon3D name="mobile-phone" tone="page" size="sm" className="card-heading-3d" />
          <div><h2>팝업 목록</h2><p>위에 있는 팝업부터 하나씩 보여요(닫으면 다음 팝업). 화살표로 순서를 바꿀 수 있어요.</p></div>
        </div>
        <div className="spa-filters" role="group" aria-label="보여 줄 곳으로 거르기">
          {(["all", ...SITE_POPUP_AUDIENCES] as const).map((key) => (
            <button key={key} type="button" className={filter === key ? "is-active" : ""} aria-pressed={filter === key} onClick={() => setFilter(key)}>
              {key === "all" ? "전체" : SITE_POPUP_AUDIENCE_LABELS[key]} <b>{counts[key]}</b>
            </button>
          ))}
        </div>
        {!popups ? <div className="admin-loading inline"><div className="spinner" /><span>불러오는 중…</span></div> : shown.length === 0 ? (
          <div className="spa-empty">
            <strong>{popups.length === 0 ? "아직 팝업이 없어요" : "이 곳에 보여 줄 팝업이 없어요"}</strong>
            <span>'새 팝업'으로 공지·이벤트·새 서비스 안내를 만들어 보세요. 버튼 링크는 새 창으로 열려요.</span>
            <button type="button" className="outline-button" onClick={() => setEditing({ ...EMPTY_DRAFT, audiences: filter === "all" ? ["public"] : [filter] })}><Plus size={15} aria-hidden="true" /> 새 팝업 만들기</button>
          </div>
        ) : (
          <ul className="spa-list">
            {shown.map((popup) => {
              const index = popups.indexOf(popup);
              return (
                <li key={popup.id} className={`spa-row is-${popup.status}`}>
                  <button type="button" className="spa-thumb" data-theme-popup={popup.theme} onClick={() => setPreviewing(popup)} aria-label={`'${firstLine(popup.title)}' 팝업 미리보기`}>
                    {popup.imageUrl ? <img src={popup.imageUrl} alt="" loading="lazy" decoding="async" /> : <span>{firstLine(popup.title).slice(0, 2)}</span>}
                  </button>
                  <div className="spa-main">
                    <div className="spa-chips">
                      <span className={`spa-status is-${popup.status}`}>{SITE_POPUP_STATUS_LABELS[popup.status]}</span>
                      {popup.audiences.map((audience) => <span key={audience} className="spa-chip">{SITE_POPUP_AUDIENCE_LABELS[audience]}</span>)}
                    </div>
                    <strong className="spa-title">{popup.badge && <small>{popup.badge}</small>}<span className="spa-title-text">{popup.title.split("\n").join(" ")}</span></strong>
                    <span className="spa-meta">
                      <span>{sitePopupPeriodText(popup)}</span>
                      {popup.linkUrl ? <a href={popup.linkUrl} target="_blank" rel="noopener noreferrer">{popup.buttonLabel || "자세히 보기"} → {linkHost(popup.linkUrl)}</a> : <span>버튼 없음(닫기만)</span>}
                      {popup.updatedAt && <span>{editedText(popup.updatedAt)}{popup.updatedBy ? ` · ${popup.updatedBy}` : ""}</span>}
                    </span>
                  </div>
                  <div className="spa-actions">
                    <span className="spa-order">
                      <button type="button" className="spa-icon-button" onClick={() => void move(popup, -1)} disabled={busy || filter !== "all" || index === 0} aria-label="위로(먼저 보이게)" title="위로(먼저 보이게)"><ArrowUp size={16} aria-hidden="true" /></button>
                      <button type="button" className="spa-icon-button" onClick={() => void move(popup, 1)} disabled={busy || filter !== "all" || index === popups.length - 1} aria-label="아래로" title="아래로"><ArrowDown size={16} aria-hidden="true" /></button>
                    </span>
                    <button type="button" className="outline-button" onClick={() => setPreviewing(popup)}><Eye size={15} aria-hidden="true" /> 미리보기</button>
                    <button type="button" className="outline-button" onClick={() => setEditing(draftOf(popup))}><Pencil size={15} aria-hidden="true" /> 고치기</button>
                    <label className={`spa-switch${popup.isActive ? " is-on" : ""}`}>
                      <input type="checkbox" role="switch" checked={popup.isActive} disabled={busy} onChange={() => void toggle(popup)} aria-label={`'${firstLine(popup.title)}' 게시`} />
                      <span aria-hidden="true" />
                      {popup.isActive ? "켜짐" : "꺼짐"}
                    </label>
                    <button type="button" className="spa-icon-button is-danger" disabled={busy} onClick={() => void remove(popup)} aria-label={`'${firstLine(popup.title)}' 팝업 지우기`} title="지우기"><Trash2 size={16} aria-hidden="true" /></button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {filter !== "all" && shown.length > 1 && <p className="spa-note">순서는 '전체'에서 바꿀 수 있어요.</p>}
      </section>

      {editing && (
        <PopupEditor
          initial={editing}
          onClose={() => setEditing(null)}
          onSaved={(popup) => {
            setEditing(null);
            setPopups((items) => {
              if (!items) return [popup];
              return items.some((item) => item.id === popup.id) ? items.map((item) => (item.id === popup.id ? popup : item)) : [popup, ...items];
            });
          }}
        />
      )}
      {previewing && (
        <SitePopupDialog
          popup={previewing}
          onClose={() => setPreviewing(null)}
          onHideToday={() => { setPreviewing(null); toast("미리보기라 '오늘 하루 안 보기'는 기억하지 않아요."); }}
          onLink={() => window.setTimeout(() => setPreviewing(null), 150)}
        />
      )}
    </div>
  );
}

function firstLine(text: string) {
  return text.split("\n")[0] ?? text;
}

function PopupEditor({ initial, onClose, onSaved }: { initial: Draft; onClose: () => void; onSaved: (popup: SitePopupAdminView) => void }) {
  const [draft, setDraft] = useState<Draft>(initial);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const update = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));
  const preview = useMemo(() => previewOf(draft), [draft]);

  const toggleAudience = (audience: SitePopupAudience) => {
    const has = draft.audiences.includes(audience);
    update({ audiences: has ? draft.audiences.filter((item) => item !== audience) : SITE_POPUP_AUDIENCES.filter((item) => item === audience || draft.audiences.includes(item)) });
  };

  const upload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (fileRef.current) fileRef.current.value = "";
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.type)) return void toast.error("팝업 이미지는 JPG·PNG·WEBP·GIF만 올릴 수 있어요.");
    if (file.size >= 5 * 1024 * 1024) return void toast.error("팝업 이미지는 5MB 미만만 올릴 수 있어요.");
    setUploading(true);
    try {
      const form = new FormData();
      form.set("file", file);
      const payload = await readData<{ file: { downloadUrl: string } }>(await apiFetch("/catalog/admin/popups/image-upload", { method: "POST", body: form, silent: true }));
      update({ imageUrl: payload.file.downloadUrl });
      toast.success("이미지를 올렸어요.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "이미지를 올리지 못했어요.");
    } finally {
      setUploading(false);
    }
  };

  const save = async () => {
    const checked = normalizeSitePopupInput(bodyOf(draft));
    if ("error" in checked) {
      toast.error(checked.error);
      return;
    }
    setSaving(true);
    try {
      const response = await apiFetch(draft.id ? `/catalog/admin/popups/${encodeURIComponent(draft.id)}` : "/catalog/admin/popups", { ...jsonInit(draft.id ? "PUT" : "POST", bodyOf(draft)), silent: true });
      const saved = (await readData<{ popup: SitePopupAdminView }>(response)).popup;
      toast.success(draft.id ? "팝업을 고쳤어요." : saved.status === "live" ? "팝업을 만들었어요. 지금부터 보여요." : "팝업을 만들었어요.");
      onSaved(saved);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "팝업을 저장하지 못했어요.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminSheetModal
      kicker="POPUP"
      title={draft.id ? "팝업 고치기" : "새 팝업"}
      description="버튼을 누르면 링크가 새 창으로 열려요. 미리보기는 휴대폰에서 보이는 모습이에요(PC 크기는 목록의 '미리보기')."
      onClose={onClose}
      wide
      className="spa-editor"
      footer={(
        <div className="spa-editor-foot">
          <button type="button" className="outline-button" onClick={onClose}>취소</button>
          <button type="button" className="primary-action" disabled={saving || uploading} onClick={() => void save()}>{saving ? "저장하는 중…" : draft.id ? "고친 내용 저장" : "팝업 만들기"}</button>
        </div>
      )}
    >
      <div className="spa-editor-grid">
        <div className="spa-form">
          <fieldset className="spa-field">
            <legend>보여 줄 곳 <b>*</b></legend>
            <div className="spa-options">
              {SITE_POPUP_AUDIENCES.map((audience) => (
                <label key={audience} className={`spa-option${draft.audiences.includes(audience) ? " is-on" : ""}`}>
                  <input type="checkbox" checked={draft.audiences.includes(audience)} onChange={() => toggleAudience(audience)} />
                  {SITE_POPUP_AUDIENCE_LABELS[audience]}
                </label>
              ))}
            </div>
            <small>공개 단가표는 로그인 없이 보는 위탁셀러 화면, 공급사 센터는 공급사가 로그인한 뒤 화면이에요.</small>
          </fieldset>

          <label className="spa-field">
            <span>작은 꼬리표</span>
            <input value={draft.badge} maxLength={SITE_POPUP_LIMITS.badge} placeholder="예: 두고푸드 첫 런칭 안내" onChange={(event) => update({ badge: event.target.value })} />
          </label>
          <label className="spa-field">
            <span>제목 <b>*</b></span>
            <textarea rows={2} value={draft.title} maxLength={SITE_POPUP_LIMITS.title} placeholder={"예: 두고푸드 백과사전\n새로 열었어요!"} onChange={(event) => update({ title: event.target.value })} />
            <small>엔터로 줄을 바꾸면 팝업에도 그대로 줄이 바뀌어요.</small>
          </label>
          <label className="spa-field">
            <span>내용</span>
            <textarea rows={3} value={draft.body} maxLength={SITE_POPUP_LIMITS.body} placeholder="예: 제철 상품 정보와 공급가를 한 곳에서 보세요." onChange={(event) => update({ body: event.target.value })} />
          </label>

          <div className="spa-field">
            <span>이미지</span>
            <div className="spa-image-row">
              {draft.imageUrl ? <img className="spa-image-thumb" src={draft.imageUrl} alt="" /> : <span className="spa-image-thumb is-empty" aria-hidden="true"><ImagePlus size={20} /></span>}
              <div className="spa-image-tools">
                <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden onChange={(event) => void upload(event)} />
                <button type="button" className="outline-button" disabled={uploading} onClick={() => fileRef.current?.click()}><ImagePlus size={15} aria-hidden="true" /> {uploading ? "올리는 중…" : draft.imageUrl ? "다른 이미지 올리기" : "이미지 올리기"}</button>
                {draft.imageUrl && <button type="button" className="outline-button" onClick={() => update({ imageUrl: "" })}><X size={15} aria-hidden="true" /> 이미지 빼기</button>}
              </div>
            </div>
            <input aria-label="이미지 주소" value={draft.imageUrl} placeholder="또는 이미지 주소(https://…)" onChange={(event) => update({ imageUrl: event.target.value })} />
            <div className="spa-options">
              {SITE_POPUP_IMAGE_LAYOUTS.map((layout) => (
                <label key={layout} className={`spa-option${draft.imageLayout === layout ? " is-on" : ""}`}>
                  <input type="radio" name="spa-image-layout" checked={draft.imageLayout === layout} onChange={() => update({ imageLayout: layout })} />
                  {SITE_POPUP_IMAGE_LAYOUT_LABELS[layout]}
                </label>
              ))}
            </div>
            <small>JPG·PNG·WEBP·GIF, 5MB 미만. 로고·앱 아이콘은 작은 그림, 사진·배너는 큰 그림이 잘 어울려요.</small>
          </div>

          <div className="spa-two">
            <label className="spa-field">
              <span>버튼 글자</span>
              <input value={draft.buttonLabel} maxLength={SITE_POPUP_LIMITS.buttonLabel} placeholder="예: 둘러보기" onChange={(event) => update({ buttonLabel: event.target.value })} />
            </label>
            <label className="spa-field">
              <span>링크 주소(새 창)</span>
              <input value={draft.linkUrl} inputMode="url" placeholder="https://…" onChange={(event) => update({ linkUrl: event.target.value })} />
            </label>
          </div>
          <small className="spa-hint">링크를 비우면 버튼 없이 닫기만 있어요. 두고푸드 안 화면은 /how-to/supplier처럼 /로 시작해도 돼요.</small>

          <fieldset className="spa-field">
            <legend>색</legend>
            <div className="spa-options">
              {SITE_POPUP_THEMES.map((theme) => (
                <label key={theme} className={`spa-option${draft.theme === theme ? " is-on" : ""}`}>
                  <input type="radio" name="spa-theme" checked={draft.theme === theme} onChange={() => update({ theme })} />
                  <i className="spa-swatch" data-theme-popup={theme} aria-hidden="true" />
                  {SITE_POPUP_THEME_LABELS[theme]}
                </label>
              ))}
            </div>
          </fieldset>

          <div className="spa-two">
            <label className="spa-field">
              <span>게시 시작일</span>
              <input type="date" value={draft.startDate} onChange={(event) => update({ startDate: event.target.value })} />
            </label>
            <label className="spa-field">
              <span>끝나는 날(그날까지)</span>
              <input type="date" value={draft.endDate} min={draft.startDate || undefined} onChange={(event) => update({ endDate: event.target.value })} />
            </label>
          </div>
          <small className="spa-hint">비우면 바로 시작하고 끝나는 날 없이 계속 보여요.</small>

          <label className={`spa-option spa-publish${draft.isActive ? " is-on" : ""}`}>
            <input type="checkbox" checked={draft.isActive} onChange={(event) => update({ isActive: event.target.checked })} />
            게시하기 — 끄면 저장만 하고 띄우지 않아요
          </label>
        </div>

        <aside className="spa-preview" aria-label="팝업 미리보기">
          <span className="spa-preview-label">미리보기</span>
          <div className="spa-preview-stage">
            <SitePopupCard popup={preview} compact />
            <span className="spa-preview-today">오늘 하루 안 보기</span>
          </div>
        </aside>
      </div>
    </AdminSheetModal>
  );
}
