// 휴대폰 페이지 제목 아래 설명 글(.admin-page-heading 글자 묶음의 p): 두 줄까지만 보이고 누르면 펼치기
// (2026-12-05 관리자 요청 "각 메뉴에 들어가서 조금 더 콤팩트하게, 복잡하지 않게").
// 줄이는 규칙은 CSS(components/icon3d/icon3d.css, 720px 이하)라 PC에서는 글이 넘치지 않아 아무것도 붙이지 않습니다.
// 화면(React)이 만든 글자·요소는 바꾸지 않고 속성(data-clamped · data-open · 버튼 역할)만 붙였다 뗍니다.
import { useCallback, useEffect, useRef, type KeyboardEvent, type MouseEvent } from "react";

export const HEADING_NOTE_SELECTOR = ".admin-page-heading > div:first-child > p";

function setClamped(note: HTMLElement, clamped: boolean) {
  if (clamped) {
    note.setAttribute("data-clamped", "");
    note.setAttribute("role", "button");
    note.setAttribute("tabindex", "0");
    note.setAttribute("aria-expanded", "false");
    note.setAttribute("title", "눌러서 설명 펼치기");
  } else {
    for (const name of ["data-clamped", "role", "tabindex", "aria-expanded", "title"]) note.removeAttribute(name);
  }
}

/** 잘린(넘치는) 설명 글에 data-clamped와 버튼 역할을 붙이고, 넘치지 않으면 뗍니다(펼쳐 둔 글은 그대로). */
export function markHeadingNotes(root: ParentNode | null | undefined) {
  if (!root) return;
  // PC 폭(줄이지 않음)으로 넓어지면 펼친 표시까지 모두 뗌
  const phone = typeof window === "undefined" || typeof window.matchMedia !== "function" || window.matchMedia("(max-width: 720px)").matches;
  root.querySelectorAll<HTMLElement>(HEADING_NOTE_SELECTOR).forEach((note) => {
    if (!phone) {
      note.removeAttribute("data-open");
      if (note.hasAttribute("data-clamped")) setClamped(note, false);
      return;
    }
    if (note.hasAttribute("data-open")) return;
    const clamped = note.scrollHeight - note.clientHeight > 2;
    if (clamped !== note.hasAttribute("data-clamped")) setClamped(note, clamped);
  });
}

/** 펼치기 ↔ 접기. */
export function toggleHeadingNote(note: HTMLElement) {
  if (note.hasAttribute("data-open")) {
    note.removeAttribute("data-open");
    note.setAttribute("aria-expanded", "false");
    note.setAttribute("title", "눌러서 설명 펼치기");
  } else {
    note.setAttribute("data-open", "");
    note.setAttribute("aria-expanded", "true");
    note.setAttribute("title", "눌러서 설명 접기");
  }
}

function noteFrom(target: EventTarget | null): HTMLElement | null {
  if (!target || typeof (target as Element).closest !== "function") return null;
  const element = target as Element;
  // 설명 글 안의 링크·버튼은 그대로 동작
  if (element.closest("a, button, input, select, textarea, label, summary")) return null;
  const note = element.closest<HTMLElement>(HEADING_NOTE_SELECTOR);
  return note && (note.hasAttribute("data-clamped") || note.hasAttribute("data-open")) ? note : null;
}

/** 관리자·공급사 센터 본문 칸(.admin-content)에 붙입니다: {...useHeadingNotes(section)} */
export function useHeadingNotes(routeKey: string) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root || typeof window === "undefined") return;
    const raf = typeof window.requestAnimationFrame === "function" ? window.requestAnimationFrame.bind(window) : (callback: () => void) => window.setTimeout(callback, 16);
    const cancel = typeof window.cancelAnimationFrame === "function" ? window.cancelAnimationFrame.bind(window) : window.clearTimeout.bind(window);
    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = raf(() => { frame = 0; markHeadingNotes(root); }) as number;
    };
    schedule();
    window.addEventListener("resize", schedule);
    // 화면이 바뀌면(메뉴 이동·불러오기 끝) 다시 잼 — 속성 바뀜은 보지 않아(우리가 붙이는 속성) 되풀이되지 않음
    const observer = typeof MutationObserver === "function" ? new MutationObserver(schedule) : null;
    observer?.observe(root, { childList: true, subtree: true, characterData: true });
    return () => {
      window.removeEventListener("resize", schedule);
      observer?.disconnect();
      if (frame) cancel(frame);
    };
  }, [routeKey]);
  const onClick = useCallback((event: MouseEvent<HTMLElement>) => {
    const note = noteFrom(event.target);
    if (note) toggleHeadingNote(note);
  }, []);
  const onKeyDown = useCallback((event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const note = noteFrom(event.target);
    if (!note || event.target !== note) return;
    event.preventDefault();
    toggleHeadingNote(note);
  }, []);
  return { ref, onClick, onKeyDown };
}
