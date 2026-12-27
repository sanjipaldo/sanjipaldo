// pick-share-page.mjs 타입(vite.config.ts·테스트가 불러옴)
export type PickShare = {
  readonly path: string;
  readonly file: string;
  readonly url: string;
  readonly title: string;
  readonly description: string;
  readonly image: string;
  readonly imageWidth: number;
  readonly imageHeight: number;
  readonly imageAlt: string;
};

export declare const PICK_SHARE: PickShare;
export declare const SOLD_OUT_SHARE: PickShare;
export declare const PRICE_CHANGE_SHARE: PickShare;
export declare const SHARE_PAGES: readonly PickShare[];
export declare function pickSharePage(html: string, share?: PickShare): { html: string; missing: string[] };
