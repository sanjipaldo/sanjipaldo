/**
 * sonner 1.7.4 휴대폰 문제(2026-12-06 관리자 신고 "로그인했다고 나온 뒤 아무 버튼도 안 눌림" 확인 중 찾음):
 * 알림을 누른 손가락이 '취소'되면(pointercancel — 길게 누르기·브라우저가 제스처로 가져감) pointerup이 오지 않아
 * 알림이 '밀어서 닫는 중'(data-swiping=true)·'만지는 중'에 멈춥니다. 그러면 알림이 사라지지 않고(시간이 멈춤)
 * 보이지 않는 칸(::before, 알림 높이의 3배)이 알림 주변 화면을 덮어 그 자리를 눌러도 반응이 없습니다.
 * 알림 안에서 취소가 오면 같은 자리에 pointerup을 한 번 보내 sonner가 원래 상태(시간이 다시 가고 칸이 사라짐)로 돌아가게 합니다.
 * 쓰는 곳: components/ui/sonner.tsx(Toaster가 화면에 있는 동안).
 */
export function releaseCancelledToastTouch(doc: Document = document) {
  const onCancel = (event: Event) => {
    const target = event.target;
    if (!target || typeof (target as Element).closest !== "function" || !(target as Element).closest("[data-sonner-toast]")) return;
    const element = target as Element;
    const pointer = event as PointerEvent;
    const PointerCtor = (doc.defaultView as (Window & typeof globalThis) | null)?.PointerEvent;
    const init = { bubbles: true, cancelable: true, pointerId: pointer.pointerId ?? 1, pointerType: pointer.pointerType || "touch" };
    // 취소 이벤트가 다 퍼진 뒤에 보냄(React가 취소를 먼저 처리)
    queueMicrotask(() => {
      if (!element.isConnected) return;
      element.dispatchEvent(PointerCtor ? new PointerCtor("pointerup", init) : new Event("pointerup", { bubbles: true, cancelable: true }));
    });
  };
  doc.addEventListener("pointercancel", onCancel, true);
  return () => doc.removeEventListener("pointercancel", onCancel, true);
}
