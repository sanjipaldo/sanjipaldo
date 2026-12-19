// 가격 잠금 표시(2026-12-19): 공개 단가표 응답에 pricesLocked가 오면(관리자가 '가격은 로그인한 회원만'을 켰고 이 사람이 로그인 전)
// 상품 카드·옵션 팝업·가격변동 화면이 가격 자리에 '로그인하고 가격 보기'를 그립니다. 응답의 가격은 서버가 이미 0으로 바꿔 보냅니다.
import { useSyncExternalStore } from "react";

let locked = false;
const listeners = new Set<() => void>();

export function notePricesLocked(value: unknown) {
  const next = value === true;
  if (next === locked) return;
  locked = next;
  for (const listener of listeners) listener();
}

export function pricesLockedNow() {
  return locked;
}

export function usePricesLocked() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => locked,
    () => locked
  );
}
