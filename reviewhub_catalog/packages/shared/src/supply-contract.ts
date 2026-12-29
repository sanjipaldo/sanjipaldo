// 두고푸드 물품 공급 계약서(2026-12-29 관리자 요청 "판매수수료 or 도매 2가지 조건으로 입점 — 공급 계약서를 PDF로, 입점 완료 뒤
// 첫 로그인 때 팝업으로 마우스·손가락 또는 이름으로 서명하고 '이 공급사 계약서에 동의하였습니다'를 타이핑해야 최종 입점").
// 공급사 센터 서명 창 · 서명한 계약서 보기·인쇄 · 관리자 입점 정보 창 · 빈 계약서 PDF(scripts/render-supply-contract-pdf.mjs)가
// 모두 이 파일의 조항·거래 조건표·HTML을 씁니다.
//
// 이 파일은 PDF 만드는 스크립트가 Node로 바로 불러옵니다(형식 지우기). 그래서 다른 파일은 `import type`으로만 가져옵니다.
// 조항을 고칠 때: 이미 서명한 계약서가 그 버전의 글 그대로 보이도록 예전 버전은 지우지 말고 새 버전을 SUPPLY_CONTRACT_DOCS에
// 더한 뒤 SUPPLY_CONTRACT_VERSION을 바꿉니다(서명 기록의 내용 확인값이 버전의 글로 다시 계산되어야 맞습니다).
import type { SupplierSettlementCycle, SupplierSettlementType, SupplierWeekStart } from "./supplier-portal";

export const SUPPLY_CONTRACT_VERSION = "2026-12-29";
export const SUPPLY_CONTRACT_TITLE = "두고푸드 물품 공급 계약서";
/** 계약서의 회사 상호(대표이사·사업자등록번호·주소는 세금계산서 메뉴 '공급자(우리 회사) 정보'를 서버가 채움) */
export const SUPPLY_CONTRACT_COMPANY = "(주) 두고홀딩스 (두고푸드)";
/** 공급사가 직접 타이핑해야 하는 동의 문구(띄어쓰기·끝 마침표는 상관없음) */
export const SUPPLY_CONTRACT_AGREE_PHRASE = "이 공급사 계약서에 동의하였습니다";
/**
 * 이때 뒤에 입점 정보를 처음 저장한(또는 아직 저장하지 않은) 초대 공급사는 서명해야 공급사 센터를 씁니다(2026-12-29 00:00 KST).
 * 그 전에 입점을 마친 공급사는 막지 않고, 내 정보에서 서명하거나 관리자가 '서명 요청'을 누르면 다음 로그인 때 서명 창이 뜹니다.
 */
export const SUPPLY_CONTRACT_REQUIRED_SINCE = "2026-12-28T15:00:00.000Z";
export const SUPPLY_SIGNER_NAME_MAX = 30;
export const SUPPLY_SIGNER_TITLE_MAX = 30;
/** 서명 그림(PNG data URL) 최대 글자 수 — 약 200KB */
export const SUPPLY_SIGNATURE_MAX_CHARS = 280_000;
const PNG_DATA_PREFIX = "data:image/png;base64,";
/** PNG 첫 8바이트(89 50 4E 47 0D 0A 1A 0A)를 base64로 쓴 앞부분 */
const PNG_BASE64_HEAD = "iVBORw0KGgo";

export type SupplyContractType = SupplierSettlementType;
export type SupplyContractTerms = {
  type: SupplyContractType;
  commissionRate: number;
  cycle: SupplierSettlementCycle;
  weekStart: SupplierWeekStart;
  /** 판매 수수료에 부가가치세가 들어 있는지(세금계산서 메뉴 설정, 기본 포함) */
  commissionVatIncluded: boolean;
};
export type SupplyContractParty = { name: string; representative: string; businessNumber: string; address: string };
export type SupplyContractParties = { company: SupplyContractParty; supplier: SupplyContractParty };

/** 거래 조건표 칸의 조각: 글자 · 빈 네모(빈 계약서) · 적는 줄(빈 계약서, 폭 em) */
export type ContractPart = string | { box: true } | { fill: number };
export type ContractTermRow = { key: string; label: string; lines: ContractPart[][] };

export type ContractParagraph = { text: string; items?: string[] };
export type ContractArticle = { no: number; title: string; paragraphs: ContractParagraph[] };
export type SupplyContractDoc = {
  version: string;
  title: string;
  subtitle: string;
  preamble: string;
  highlights: string[];
  articles: ContractArticle[];
  /** 전자서명으로 맺을 때 끝 문장 */
  closing: string;
  /** 종이에 기명날인할 때 끝 문장(빈 계약서 PDF) */
  paperClosing: string;
};

export type SupplyContractStatus = "unsigned" | "signed" | "outdated" | "terms_changed";
export const SUPPLY_CONTRACT_STATUS_LABELS: Record<SupplyContractStatus, string> = {
  unsigned: "서명 전",
  signed: "서명 완료",
  outdated: "새 계약서 서명 필요",
  terms_changed: "거래 조건이 바뀜 · 다시 서명 필요"
};
export type SupplyContractSignatureType = "draw" | "typed";
export const SUPPLY_SIGNATURE_TYPE_LABELS: Record<SupplyContractSignatureType, string> = {
  draw: "직접 그린 서명",
  typed: "이름 입력 서명"
};

export type SupplyContractSignatureView = {
  id: string;
  version: string;
  contentHash: string;
  signerName: string;
  signerTitle: string | null;
  signatureType: SupplyContractSignatureType;
  signatureImage: string | null;
  signatureText: string | null;
  agreePhrase: string;
  signedAt: string;
  accountUsername: string | null;
  terms: SupplyContractTerms | null;
  rows: ContractTermRow[];
  parties: SupplyContractParties;
  /** 관리자 보기: 저장된 버전의 글로 내용 확인값을 다시 계산해 같은지 */
  verified?: boolean;
  /** 관리자 보기에만: 서명 때 접속 정보 */
  ip?: string | null;
  userAgent?: string | null;
};

/** GET /api/supplier/contract */
export type SupplyContractView = {
  ready: boolean;
  version: string;
  title: string;
  terms: SupplyContractTerms;
  rows: ContractTermRow[];
  parties: SupplyContractParties;
  contentHash: string;
  status: SupplyContractStatus;
  mustSign: boolean;
  requestedAt: string | null;
  signature: SupplyContractSignatureView | null;
};

/** GET /api/supplier/me 의 contract(첫 화면 막기·내 정보 칸) */
export type SupplyContractSummary = {
  ready: boolean;
  status: SupplyContractStatus;
  mustSign: boolean;
  version: string;
  signedAt: string | null;
  requestedAt: string | null;
};

/** POST /api/supplier-join/contract — 가입 화면 계약서 미리 보기(2026-12-29, 서명 없음 · 가입 링크 토큰으로만) */
export type SupplyContractPreviewView = {
  version: string;
  title: string;
  terms: SupplyContractTerms;
  rows: ContractTermRow[];
  parties: SupplyContractParties;
};

/** GET /api/catalog/admin/suppliers/:id/contract */
export type SupplyContractAdminView = {
  supplierId: string;
  supplierName: string;
  ready: boolean;
  status: SupplyContractStatus;
  mustSign: boolean;
  requestedAt: string | null;
  requestedBy: string | null;
  current: { version: string; contentHash: string; terms: SupplyContractTerms; rows: ContractTermRow[]; parties: SupplyContractParties };
  signatures: SupplyContractSignatureView[];
};

/** POST /api/supplier/contract/sign 본문 */
export type SupplyContractSignInput = {
  version: string;
  contentHash: string;
  signerName: string;
  signerTitle?: string | null;
  signatureType: SupplyContractSignatureType;
  signatureImage?: string | null;
  agreePhrase: string;
};

// ── 계약서 글(버전마다) ─────────────────────────────────────────────────────

const DOC_2026_12_29: SupplyContractDoc = {
  version: "2026-12-29",
  title: SUPPLY_CONTRACT_TITLE,
  subtitle: "판매수수료형 · 매입형(도매) 공용 표준 계약서",
  preamble:
    "(주) 두고홀딩스(브랜드명 두고푸드, 이하 '회사')와 공급사(이하 '공급사')는 공급사가 회사가 운영하는 두고푸드 도매몰에 상품을 공급하는 거래에 관하여 다음과 같이 물품 공급 계약(이하 '이 계약')을 맺는다.",
  highlights: [
    "거래 형태는 판매수수료형과 매입형(도매) 두 가지이며, 공급사별 조건은 끝에 붙은 거래 조건표에 따릅니다(제4조).",
    "판매수수료형은 물품 대금 100%와 배송비를 먼저 지급하고, 판매 수수료는 다음 달 초에 따로 청구합니다(제10조·제11조).",
    "매입형(도매)은 공급가 기준 물품 대금과 배송비를 지급하며, 판매 수수료가 없습니다(제4조·제10조).",
    "공급사 사유(하자·오배송·파손·변질 등)로 생긴 반품·교환 비용은 공급사가, 그 밖의 사유로 생긴 비용은 공급사가 부담하지 않습니다(제9조).",
    "회사는 판촉 비용 떠넘기기, 부당한 대금 감액·지급 지연·반품을 하지 않습니다(제13조).",
    "계약 기간은 1년이고 자동으로 연장되며, 30일 전에 알리면 해지할 수 있습니다. 조건을 바꾸려면 합의하고 다시 서명합니다(제18조·제19조·제23조)."
  ],
  articles: [
    {
      no: 1,
      title: "목적",
      paragraphs: [
        { text: "이 계약은 공급사가 상품을 공급하고 회사가 이를 두고푸드 도매몰(이하 '도매몰')에서 매출처에 판매하는 거래에 관하여 회사와 공급사의 권리와 의무, 거래 조건을 정하는 것을 목적으로 한다." }
      ]
    },
    {
      no: 2,
      title: "정의",
      paragraphs: [
        {
          text: "이 계약에서 쓰는 용어의 뜻은 다음과 같다.",
          items: [
            "'도매몰'이란 회사가 운영하는 두고푸드 B2B 도매 판매 사이트와 그에 딸린 주문·발주 시스템을 말한다.",
            "'매출처'란 도매몰에서 상품을 주문하는 사업자를 말한다.",
            "'공급사 센터'란 회사가 공급사에게 제공하는 상품·주문·정산 관리 화면을 말한다.",
            "'판매가'란 도매몰에서 매출처에게 판매하는 상품 1개의 가격을 말한다.",
            "'공급가'란 매입형 거래에서 회사가 공급사로부터 상품을 사들이는 1개의 가격을 말한다.",
            "'물품 대금'이란 정산 기간에 발주된 상품 금액(판매수수료형은 판매가, 매입형은 공급가에 수량을 곱한 금액)에서 같은 기간에 처리된 취소·반품 금액을 뺀 금액을 말하며, 배송비는 포함하지 않는다.",
            "'배송비'란 공급사가 상품을 수령인에게 보내는 데 드는 비용으로서 공급사 센터에 등록되었거나 회사와 공급사가 정한 배송비를 말한다.",
            "'거래 조건표'란 이 계약 끝에 붙은 표로서 거래 형태·판매 수수료율·정산 주기 등 공급사별 거래 조건을 정한 것을 말한다."
          ]
        }
      ]
    },
    {
      no: 3,
      title: "계약의 성립과 전자서명",
      paragraphs: [
        { text: "이 계약은 공급사가 공급사 센터에서 계약서 전문과 거래 조건표를 확인한 뒤 전자서명(직접 그린 서명 또는 이름 입력)을 하고 정해진 동의 문구를 입력한 때 성립한다. 회사는 이 계약서를 공급사 센터에 제시하고 그 서명 기록을 보관하는 것으로 기명날인을 갈음한다." },
        { text: "회사와 공급사는 제1항의 전자서명이 「전자서명법」 제3조에 따라 서명 또는 기명날인으로서의 효력을 가지며, 전자문서로 맺은 이 계약이 「전자문서 및 전자거래 기본법」 제4조에 따라 전자적 형태라는 이유로 효력이 부인되지 아니함을 확인한다." },
        { text: "회사는 서명 일시, 서명자 이름과 직위, 서명 방식, 서명 당시 접속 정보(IP 주소, 기기·브라우저 정보), 계약서 버전과 내용 확인값(SHA-256)을 기록하여 보관하며, 이를 계약의 성립과 내용을 확인하는 데에만 쓴다." },
        { text: "공급사는 공급사 센터에서 서명한 계약서를 언제든지 보고 인쇄하거나 PDF로 저장할 수 있다. 어느 한쪽이 원하면 같은 내용의 서면 계약서에 기명날인하여 나누어 가질 수 있다." }
      ]
    },
    {
      no: 4,
      title: "거래 형태",
      paragraphs: [
        {
          text: "거래 형태는 다음 중 거래 조건표에서 정한 하나로 한다.",
          items: [
            "판매수수료형: 회사는 매출처에 판매된 상품의 물품 대금(판매가 기준) 전액과 배송비를 공급사에게 지급하고, 공급사는 회사의 판매대행·마케팅대행에 대한 대가로 물품 대금에 거래 조건표의 수수료율을 곱한 판매 수수료를 회사에 지급한다.",
            "매입형(도매): 회사는 공급사로부터 상품을 공급가로 사들여 판매가를 정해 판매하고, 물품 대금(공급가 기준)과 배송비를 공급사에게 지급한다. 매입형에는 판매 수수료가 없다."
          ]
        },
        { text: "거래 조건표는 이 계약의 일부이며, 거래 조건표를 바꾸려면 회사와 공급사가 합의하고 공급사가 바뀐 조건으로 다시 서명하여야 한다." },
        { text: "이 계약은 독점 계약이 아니며, 공급사는 다른 판매처와 거래할 수 있고 회사도 같거나 비슷한 상품을 다른 공급사로부터 공급받을 수 있다." }
      ]
    },
    {
      no: 5,
      title: "상품 등록과 상품 정보",
      paragraphs: [
        { text: "공급사는 공급사 센터를 통해 상품명, 가격, 규격·중량, 원산지, 소비기한, 보관 방법, 인증 정보, 상품 사진 등 상품 정보를 정확하게 제공하고, 바뀐 내용이 있으면 바로 고쳐야 한다." },
        { text: "공급사는 상품 정보가 「식품 등의 표시·광고에 관한 법률」, 「농수산물의 원산지 표시 등에 관한 법률」 등 관계 법령에 맞도록 하여야 하며, 사실과 다르거나 소비자를 오인하게 할 수 있는 정보를 제공해서는 아니 된다." },
        { text: "회사는 상품 정보가 법령에 어긋나거나 사실과 다를 염려가 있으면 그 이유를 알리고 고칠 것을 요청할 수 있으며, 공급사가 바로 고치지 않거나 매출처·소비자에게 피해가 생길 우려가 큰 경우에는 이유를 알리고 해당 상품의 판매를 잠시 멈출 수 있다." },
        { text: "회사는 도매몰 화면에 맞추기 위해 상품 정보의 표현을 다듬을 수 있으나, 상품의 내용과 가격을 공급사의 동의 없이 바꾸지 않는다." }
      ]
    },
    {
      no: 6,
      title: "가격",
      paragraphs: [
        { text: "판매수수료형의 판매가는 회사와 공급사가 협의하여 정한다. 회사가 정한 판매가보다 낮게 판매하더라도 공급사에게 지급하는 물품 대금은 정한 판매가를 기준으로 계산하며, 그 차액은 회사가 부담한다." },
        { text: "매입형의 공급가는 회사와 공급사가 협의하여 정하며, 어느 한쪽이 일방적으로 바꿀 수 없다. 매입형 상품의 판매가는 회사가 정한다." },
        { text: "가격을 바꾸려는 쪽은 공급사 센터의 변경 요청이나 서면 등으로 상대방에게 알리고, 바뀐 가격은 상대방이 승인한 때부터 적용한다. 이미 접수된 주문에는 접수 당시의 가격을 적용한다." },
        { text: "공급사가 제시하는 권장 소비자 가격은 참고용이며, 회사와 공급사는 법령이 허용하는 경우를 제외하고 상대방이나 매출처의 재판매 가격을 강제하지 않는다." },
        { text: "판매가·공급가·배송비는 부가가치세가 포함된 금액으로 한다(면세 상품은 부가가치세가 없다). 다만 거래 조건표나 별도 서면에서 달리 정한 경우에는 그에 따른다." }
      ]
    },
    {
      no: 7,
      title: "주문과 배송",
      paragraphs: [
        { text: "회사는 매출처의 주문을 공급사 센터, 전자우편 등 회사가 정한 방법으로 공급사에게 발주하고, 공급사는 발주를 확인한 뒤 회사가 안내한 기한 안에 상품을 수령인에게 직접 보낸다." },
        { text: "공급사는 출고 후 바로 송장번호를 등록하거나 회사에 알려야 하며, 품절·생산 중단·출고 지연 등으로 발주를 처리할 수 없으면 바로 회사에 알려야 한다." },
        { text: "공급사는 상품의 특성에 맞는 포장과 온도 관리(냉장·냉동 등)를 하여 배송 중 상품의 품질이 떨어지지 않도록 하여야 한다." },
        { text: "매일 정산을 하는 공급사는 회사의 입금을 확인한 뒤 출고할 수 있다." },
        { text: "상품의 멸실·훼손 위험은 상품이 수령인에게 인도될 때까지 공급사가 부담한다. 다만 회사 또는 매출처의 책임 있는 사유로 생긴 경우에는 그러하지 아니하다." }
      ]
    },
    {
      no: 8,
      title: "품질과 식품 안전",
      paragraphs: [
        { text: "공급사는 상품의 생산·가공·보관·판매에 필요한 영업 신고·허가·등록을 갖추고, 「식품위생법」, 「축산물 위생관리법」, 「건강기능식품에 관한 법률」 등 관계 법령을 지켜야 한다." },
        { text: "공급사는 소비기한이 충분히 남은 상품을 공급하여야 하며, 소비기한이 지났거나 품질이 떨어진 상품을 출고해서는 아니 된다." },
        { text: "공급사는 영업 허가 취소·영업정지, 회수(리콜) 명령, 위해 물질 검출 등 상품의 안전과 관련된 일이 생기면 바로 회사에 알리고, 해당 상품의 판매 중지와 회수에 협조하여야 한다. 회수에 드는 비용은 그 원인을 제공한 쪽이 부담한다." },
        { text: "공급사는 제조물 책임에 대비하여 생산물배상책임보험에 가입하도록 노력한다." }
      ]
    },
    {
      no: 9,
      title: "반품·교환과 매출처 응대",
      paragraphs: [
        { text: "매출처의 취소·반품·교환 요청은 회사가 접수하고 매출처 응대는 회사가 맡으며, 공급사는 회수·재발송 등 처리에 성실히 협조한다." },
        { text: "상품의 하자, 오배송, 파손, 변질, 표시·광고와 다른 상품 등 공급사의 책임 있는 사유로 생긴 반품·교환은 공급사가 왕복 배송비 등 처리 비용을 부담하고, 매출처에 돌려준 금액을 책임진다." },
        { text: "공급사의 책임 없는 사유(매출처의 단순 변심 등)로 생긴 반품·교환의 배송비와 처리 비용은 공급사가 부담하지 않는다. 반품된 상품이 공급사에게 돌아오지 않거나 다시 팔 수 없게 된 경우의 처리는 회사와 공급사가 협의하여 정한다." },
        { text: "취소·반품으로 매출처에 돌려준 금액은 그 처리일이 속한 정산 기간의 물품 대금에서 뺀다." }
      ]
    },
    {
      no: 10,
      title: "정산과 대금 지급",
      paragraphs: [
        {
          text: "회사는 거래 조건표의 정산 주기에 따라 정산 기간마다 다음 금액을 공급사 센터에 등록된 공급사 명의 계좌로 지급한다.",
          items: [
            "판매수수료형: 물품 대금(판매가 기준) 전액과 배송비",
            "매입형: 물품 대금(공급가 기준)과 배송비"
          ]
        },
        { text: "정산은 발주일을 기준으로 하고, 취소·반품은 처리일이 속한 기간에 뺀다. 한 정산 기간의 금액이 0원보다 적으면 그 금액은 다음 지급에서 뺀다." },
        { text: "회사는 정산 내역을 공급사 센터에 게시한다. 공급사는 정산 내역에 이의가 있으면 게시일로부터 14일 안에 알리도록 노력하고, 회사는 이를 확인하여 잘못이 있으면 다음 지급에서 바로잡는다. 이 기간이 지나도 공급사의 정당한 대금 청구권은 사라지지 않는다." },
        { text: "지급일이 은행 휴무일이면 그다음 영업일에 지급한다." }
      ]
    },
    {
      no: 11,
      title: "판매 수수료",
      paragraphs: [
        { text: "판매수수료형의 판매 수수료는 정산 기간 물품 대금에 거래 조건표의 수수료율을 곱한 금액(원 단위 반올림)으로 하며, 배송비에는 수수료를 매기지 않는다." },
        { text: "판매 수수료는 대금 지급에서 빼지 않는다. 회사는 한 달 치 판매 수수료를 모아 다음 달 초에 '판매 수수료(영업 대행) 정산서'로 청구하고, 공급사는 청구받은 달 1일부터 3일까지(청구를 3일 뒤에 받으면 받은 날부터 3영업일 안에) 회사가 알린 계좌로 지급한다." },
        { text: "회사는 판매 수수료 입금을 확인한 뒤 '판매대행·마케팅대행 수수료'로 세금계산서를 발행한다. 판매 수수료의 부가가치세 포함 여부는 거래 조건표에 따른다." },
        { text: "공급사가 판매 수수료를 지급하지 않으면 회사는 미리 알린 뒤 다음 대금 지급에서 그 금액을 뺄 수 있다." }
      ]
    },
    {
      no: 12,
      title: "세금계산서",
      paragraphs: [
        { text: "공급사는 회사로부터 받는 대금(물품 대금과 배송비)에 대하여 관계 법령에 따라 회사 앞으로 세금계산서(면세 상품은 계산서)를 발행한다." },
        { text: "회사는 판매 수수료에 대하여 공급사 앞으로 세금계산서를 발행하고, 매출처에 판매한 상품에 대하여는 회사가 매출처에 세금계산서 또는 계산서를 발행한다." },
        { text: "세금계산서에 적는 사업자 정보와 전자우편은 공급사 센터에 등록된 정보를 쓰며, 공급사는 바뀐 정보가 있으면 바로 고쳐야 한다." }
      ]
    },
    {
      no: 13,
      title: "부당한 요구의 금지",
      paragraphs: [
        {
          text: "회사는 거래상 지위를 이용하여 다음 행위를 하지 않는다.",
          items: [
            "공급사의 동의 없이 판촉·광고 비용을 떠넘기는 행위",
            "정당한 이유 없이 대금을 깎거나 지급을 미루는 행위",
            "정당한 이유 없이 상품을 반품하거나 주문을 취소하는 행위",
            "공급사가 원하지 않는 상품이나 서비스의 구매를 강요하는 행위",
            "정당한 이유 없이 공급사의 원가·거래처 등 경영 정보를 요구하는 행위"
          ]
        },
        { text: "할인 행사 등 판촉을 할 때에는 비용 분담과 기간 등을 미리 공급사와 서면(전자문서 포함)으로 정한다." }
      ]
    },
    {
      no: 14,
      title: "지식재산권",
      paragraphs: [
        { text: "공급사는 제공한 상품, 상표, 사진, 글 등이 다른 사람의 지식재산권을 침해하지 않음을 보증한다." },
        { text: "공급사는 회사가 이 계약 기간 동안 상품의 판매와 홍보를 위하여 공급사가 제공한 상품 정보·사진·상표를 대가 없이 쓰는 것을 허락한다." },
        { text: "제1항을 어겨 제3자와 분쟁이 생기면 공급사가 자기 책임과 비용으로 해결하고, 이로 인해 회사에 생긴 손해를 배상한다." }
      ]
    },
    {
      no: 15,
      title: "개인정보 보호",
      paragraphs: [
        { text: "공급사는 발주와 함께 받은 수령인의 이름·연락처·주소 등 개인정보를 배송과 반품·교환 처리에만 쓰며, 「개인정보 보호법」 제26조에 따른 수탁자로서 같은 법이 정한 의무를 지킨다." },
        { text: "공급사는 택배사 등 배송에 필요한 경우를 제외하고는 개인정보를 제3자에게 주거나 그 처리를 다시 맡기지 않으며, 목적을 이룬 개인정보는 바로 파기한다." },
        { text: "공급사는 개인정보가 유출되거나 유출이 의심되면 바로 회사에 알리고 피해를 줄이기 위한 조치에 협조한다." },
        { text: "회사는 계약 체결과 서명 기록을 이 계약의 이행과 분쟁 대응을 위하여 계약이 끝난 뒤에도 관계 법령이 정한 기간 동안 보관한다." }
      ]
    },
    {
      no: 16,
      title: "비밀 유지",
      paragraphs: [
        { text: "회사와 공급사는 이 계약으로 알게 된 상대방의 거래 조건, 가격, 매출처·고객 정보, 경영 정보를 상대방의 동의 없이 제3자에게 알리거나 이 계약 외의 목적으로 쓰지 않는다. 다만 법령이나 법원·행정기관의 요구에 따라 알리는 경우는 예외로 한다." },
        { text: "제1항의 의무는 계약이 끝난 뒤에도 3년 동안 유지된다." },
        { text: "공급사는 이 계약으로 알게 된 매출처 정보를 이용하여 회사를 거치지 않고 직접 거래하도록 매출처에 권유하지 않는다." }
      ]
    },
    {
      no: 17,
      title: "손해배상",
      paragraphs: [
        { text: "회사와 공급사는 이 계약을 어기거나 고의 또는 과실로 상대방에게 손해를 입힌 경우 그 손해를 배상한다." },
        { text: "상품의 하자, 표시·광고 위반, 원산지 거짓 표시 등 공급사의 책임 있는 사유로 매출처·소비자 등 제3자가 회사에 손해배상을 청구하면, 공급사는 그 해결에 협조하고 회사가 부담한 손해(합리적인 소송 비용 포함)를 배상한다. 다만 회사의 책임 있는 사유가 함께 있으면 그 비율만큼 공급사의 책임을 줄인다." },
        { text: "천재지변, 전쟁, 감염병 확산, 정부 조치 등 어느 쪽도 어찌할 수 없는 사유로 이 계약을 이행하지 못한 경우에는 책임을 지지 않는다. 이 경우 그 사실을 바로 상대방에게 알려야 한다." }
      ]
    },
    {
      no: 18,
      title: "계약 기간",
      paragraphs: [
        { text: "이 계약의 기간은 공급사가 서명한 날부터 1년으로 한다." },
        { text: "기간이 끝나기 30일 전까지 어느 쪽도 계약을 끝낸다는 뜻을 알리지 않으면 같은 조건으로 1년씩 자동으로 연장된다." }
      ]
    },
    {
      no: 19,
      title: "계약 해지",
      paragraphs: [
        { text: "회사와 공급사는 30일 전에 상대방에게 알리고 이 계약을 해지할 수 있다." },
        {
          text: "회사와 공급사는 상대방에게 다음 사유가 생기면 바로 계약을 해지할 수 있다.",
          items: [
            "이 계약의 중요한 내용을 어기고, 고칠 것을 요구받은 날부터 14일 안에 고치지 않은 경우",
            "어음·수표의 부도, 파산·회생 절차 개시 신청 등으로 계약을 이행하기 어려운 경우",
            "영업 허가 취소·영업정지 등으로 상품을 공급하거나 판매할 수 없게 된 경우",
            "식품 안전과 관련한 중대한 법령 위반으로 매출처·소비자에게 큰 피해를 준 경우"
          ]
        },
        { text: "계약 해지는 이미 생긴 권리와 의무에 영향을 주지 않는다." }
      ]
    },
    {
      no: 20,
      title: "계약 종료 후 처리",
      paragraphs: [
        { text: "계약이 끝나도 이미 접수된 주문은 이 계약에 따라 처리하고, 회사는 마지막 정산 기간까지의 대금을 지급하며, 공급사는 남은 판매 수수료를 지급한다." },
        { text: "회사는 도매몰에서 공급사의 상품을 내리며, 관계 법령에 따라 보관하여야 하는 기록은 그 기간 동안 보관한다." },
        { text: "회사와 공급사는 상대방의 비밀 정보와 개인정보를 돌려주거나 파기한다." }
      ]
    },
    {
      no: 21,
      title: "권리·의무의 양도 금지",
      paragraphs: [
        { text: "회사와 공급사는 상대방의 서면 동의 없이 이 계약상의 지위나 권리·의무를 제3자에게 넘길 수 없다." }
      ]
    },
    {
      no: 22,
      title: "통지",
      paragraphs: [
        { text: "이 계약에 따른 통지는 공급사 센터 알림, 등록된 전자우편, 문자메시지 또는 서면으로 한다." },
        { text: "공급사는 연락처·전자우편·주소가 바뀌면 바로 공급사 센터에서 고치거나 회사에 알려야 한다." }
      ]
    },
    {
      no: 23,
      title: "계약 내용의 변경",
      paragraphs: [
        { text: "이 계약은 회사와 공급사가 서면 또는 전자문서로 합의한 경우에만 바꿀 수 있다." },
        { text: "회사가 이 계약서를 바꾸려면 바뀌는 내용과 적용일을 적용일 30일 전까지 공급사에게 알리고 공급사의 동의(새 계약서 서명)를 받아야 한다. 공급사가 동의하지 않으면 종전 계약이 그대로 적용되며, 이 경우 회사와 공급사는 제19조 제1항에 따라 계약을 해지할 수 있다." }
      ]
    },
    {
      no: 24,
      title: "분쟁 해결",
      paragraphs: [
        { text: "이 계약과 관련하여 분쟁이 생기면 회사와 공급사는 먼저 성실히 협의하여 해결한다." },
        { text: "협의로 해결되지 않으면 어느 쪽이든 한국공정거래조정원 등 분쟁조정기관에 조정을 신청할 수 있다." },
        { text: "조정으로도 해결되지 않은 분쟁에 관한 소송은 「민사소송법」에 따른 관할 법원에서 한다." }
      ]
    },
    {
      no: 25,
      title: "기타",
      paragraphs: [
        { text: "이 계약에 정하지 않은 사항은 회사와 공급사가 합의하여 정하고, 합의가 없으면 관계 법령과 상관례에 따른다." },
        { text: "회사와 공급사가 이 계약과 별도로 서면(전자문서 포함)으로 정한 특약이 이 계약과 다르면 특약을 먼저 적용한다." },
        { text: "이 계약의 일부 조항이 무효가 되더라도 나머지 조항의 효력에는 영향이 없다." },
        { text: "이 계약은 대한민국 법에 따른다." }
      ]
    }
  ],
  closing: "회사와 공급사는 이 계약의 성립을 증명하기 위하여 제3조에 따라 전자서명하고, 각자 공급사 센터에서 전자문서로 보관한다.",
  paperClosing: "회사와 공급사는 이 계약의 성립을 증명하기 위하여 계약서 2부를 작성하여 각각 기명날인(또는 서명)한 뒤 1부씩 보관한다."
};

export const SUPPLY_CONTRACT_DOCS: Readonly<Record<string, SupplyContractDoc>> = { [DOC_2026_12_29.version]: DOC_2026_12_29 };

/** 버전의 계약서 글(모르는 버전이면 null) */
export function supplyContractDoc(version: string = SUPPLY_CONTRACT_VERSION): SupplyContractDoc | null {
  return Object.prototype.hasOwnProperty.call(SUPPLY_CONTRACT_DOCS, version) ? SUPPLY_CONTRACT_DOCS[version] : null;
}

const CIRCLED = ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩"];
/** 항 번호(①②…) — 항이 하나면 번호 없음 */
export function paragraphMark(index: number, total: number) {
  return total > 1 ? CIRCLED[index] ?? `(${index + 1})` : "";
}

// ── 거래 조건 ─────────────────────────────────────────────────────────────

const WEEK_STARTS: readonly SupplierWeekStart[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const DAY_NAMES: Record<SupplierWeekStart, string> = { mon: "월요일", tue: "화요일", wed: "수요일", thu: "목요일", fri: "금요일", sat: "토요일", sun: "일요일" };
/** 주 정산 기간 끝 요일(시작 요일 하루 전) */
const END_DAY_NAMES: Record<SupplierWeekStart, string> = { mon: "일요일", tue: "월요일", wed: "화요일", thu: "수요일", fri: "목요일", sat: "금요일", sun: "토요일" };

function isWeekStart(value: unknown): value is SupplierWeekStart {
  return typeof value === "string" && (WEEK_STARTS as readonly string[]).includes(value);
}

/** 정산 설정 → 계약서 거래 조건(모르는 값은 기본값: 판매수수료 10% · 주 정산 월~일 · 수수료 부가세 포함) */
export function supplyContractTermsOf(
  settings: { type?: unknown; commissionRate?: unknown; cycle?: unknown; weekStart?: unknown } | null | undefined,
  commissionVatIncluded: unknown = true
): SupplyContractTerms {
  const value = settings ?? {};
  const rate = Number(value.commissionRate);
  return {
    type: value.type === "wholesale" ? "wholesale" : "commission",
    commissionRate: Number.isFinite(rate) && rate >= 0 && rate <= 100 ? Math.round(rate * 10) / 10 : 10,
    cycle: value.cycle === "monthly" || value.cycle === "daily" ? value.cycle : "weekly",
    weekStart: isWeekStart(value.weekStart) ? value.weekStart : "mon",
    commissionVatIncluded: commissionVatIncluded !== false
  };
}

/** 서명한 조건과 지금 조건이 계약서 글로 같은지(주 정산이 아니면 요일, 매입형이면 수수료 칸은 보지 않음) */
export function sameSupplyContractTerms(a: SupplyContractTerms | null | undefined, b: SupplyContractTerms | null | undefined) {
  if (!a || !b) return false;
  if (a.type !== b.type || a.cycle !== b.cycle) return false;
  if (a.cycle === "weekly" && a.weekStart !== b.weekStart) return false;
  if (a.type === "commission" && (a.commissionRate !== b.commissionRate || a.commissionVatIncluded !== b.commissionVatIncluded)) return false;
  return true;
}

/** "주 정산: 월요일~일요일 발주분을 다음 주 월요일에 지급" … */
export function supplyContractCycleText(cycle: SupplierSettlementCycle, weekStart: SupplierWeekStart = "mon") {
  if (cycle === "monthly") return "월 정산: 매달 1일~말일 발주분을 다음 달 1~3일에 지급";
  if (cycle === "daily") return "매일 정산: 그날 발주분을 그날 지급(공급사는 입금을 확인한 뒤 출고)";
  const start = isWeekStart(weekStart) ? weekStart : "mon";
  return `주 정산: ${DAY_NAMES[start]}~${END_DAY_NAMES[start]} 발주분을 다음 주 ${DAY_NAMES[start]}에 지급`;
}

function rateText(rate: number) {
  return Number.isInteger(rate) ? String(rate) : rate.toFixed(1);
}

/** 수수료율 글자(10 → "10", 9.5 → "9.5") — 공급사 센터 튜토리얼(2026-12-29) */
export function supplyContractRateText(rate: number) {
  return rateText(rate);
}

const RETURNS_TEXT = "공급사 사유(하자·오배송·파손·변질 등)는 공급사가 비용 부담 · 그 밖의 사유는 공급사 부담 없음(제9조)";
const ACCOUNT_TEXT = "공급사 센터 '내 정보'에 등록한 공급사 명의 계좌";
const PERIOD_TEXT = "서명한 날부터 1년 · 끝나기 30일 전까지 알림이 없으면 1년씩 자동 연장";
const BILLING_TEXT = "한 달 치를 모아 다음 달 초 '판매 수수료(영업 대행) 정산서'로 청구 → 공급사가 1~3일에 지급 → 입금 확인 뒤 회사가 '판매대행·마케팅대행 수수료' 세금계산서 발행";

/** 거래 조건표 줄 — terms가 없으면 빈 계약서(PDF)용 고르는 네모·적는 줄 */
export function supplyContractTermRows(terms: SupplyContractTerms | null): ContractTermRow[] {
  if (!terms) {
    const box = { box: true } as const;
    const fill = (width: number) => ({ fill: width });
    return [
      { key: "type", label: "거래 형태", lines: [[box, "판매수수료형", "\u00a0\u00a0\u00a0\u00a0", box, "매입형(도매)"]] },
      { key: "rate", label: "판매 수수료율", lines: [["물품 대금(배송비 제외)의 ", fill(4), "%  (매입형은 해당 없음)"]] },
      { key: "vat", label: "판매 수수료 부가가치세", lines: [[box, "수수료에 포함", "\u00a0\u00a0\u00a0\u00a0", box, "별도(수수료의 10%를 더해 지급)"]] },
      { key: "billing", label: "판매 수수료 청구·지급", lines: [[BILLING_TEXT], ["(매입형은 해당 없음)"]] },
      {
        key: "cycle",
        label: "정산 주기·지급일",
        lines: [
          [box, "주 정산: ", fill(3.5), "요일 ~ ", fill(3.5), "요일 발주분을 다음 주 ", fill(3.5), "요일에 지급"],
          [box, "월 정산: 매달 1일~말일 발주분을 다음 달 1~3일에 지급"],
          [box, "매일 정산: 그날 발주분을 그날 지급(공급사는 입금을 확인한 뒤 출고)"]
        ]
      },
      { key: "payout", label: "지급 금액", lines: [["판매수수료형: 물품 대금(판매가 기준) 100% + 배송비"], ["매입형: 물품 대금(공급가 기준) + 배송비"]] },
      { key: "shipping", label: "배송비", lines: [["공급사 배송비 100%를 대금과 함께 지급"]] },
      { key: "returns", label: "반품·교환 책임", lines: [[RETURNS_TEXT]] },
      { key: "account", label: "정산 계좌", lines: [[ACCOUNT_TEXT]] },
      { key: "period", label: "계약 기간", lines: [[PERIOD_TEXT]] },
      { key: "special", label: "특약 사항", lines: [[fill(30)], [fill(30)]] }
    ];
  }
  const commission = terms.type === "commission";
  const rate = rateText(terms.commissionRate);
  return [
    { key: "type", label: "거래 형태", lines: [[commission ? "판매수수료형" : "매입형(도매)"]] },
    { key: "rate", label: "판매 수수료율", lines: [[commission ? `물품 대금(배송비 제외)의 ${rate}%` : "없음(매입형)"]] },
    { key: "vat", label: "판매 수수료 부가가치세", lines: [[commission ? (terms.commissionVatIncluded ? "수수료에 포함" : "별도(수수료의 10%를 더해 지급)") : "해당 없음"]] },
    { key: "billing", label: "판매 수수료 청구·지급", lines: [[commission ? BILLING_TEXT : "해당 없음"]] },
    { key: "cycle", label: "정산 주기·지급일", lines: [[supplyContractCycleText(terms.cycle, terms.weekStart)]] },
    { key: "payout", label: "지급 금액", lines: [[commission ? "물품 대금(판매가 기준) 100% + 배송비" : "물품 대금(공급가 기준) + 배송비"]] },
    { key: "shipping", label: "배송비", lines: [["공급사 배송비 100%를 대금과 함께 지급"]] },
    { key: "returns", label: "반품·교환 책임", lines: [[RETURNS_TEXT]] },
    { key: "account", label: "정산 계좌", lines: [[ACCOUNT_TEXT]] },
    { key: "period", label: "계약 기간", lines: [[PERIOD_TEXT]] },
    { key: "special", label: "특약 사항", lines: [["없음"]] }
  ];
}

/** 지급하는 날 짧은 글: "매주 월요일" · "매달 1~3일" · "매일" */
export function supplyContractPayDayText(cycle: SupplierSettlementCycle, weekStart: SupplierWeekStart = "mon") {
  if (cycle === "monthly") return "매달 1~3일";
  if (cycle === "daily") return "매일";
  return `매주 ${DAY_NAMES[isWeekStart(weekStart) ? weekStart : "mon"]}`;
}

/** 정산 대금이 덮는 발주 기간(예: "지난주(월요일~일요일) 발주분") — 계약 조건 한눈에 · 공급사 센터 튜토리얼 */
export function supplyContractPayoutSpanText(cycle: SupplierSettlementCycle, weekStart: SupplierWeekStart = "mon") {
  const start = isWeekStart(weekStart) ? weekStart : "mon";
  return cycle === "monthly" ? "지난달 발주분" : cycle === "daily" ? "그날 발주분" : `지난주(${DAY_NAMES[start]}~${END_DAY_NAMES[start]}) 발주분`;
}

/** 계약 조건 한눈에(2026-12-29 '공급사 계약서 전달' 메일 · 가입 화면 · 공급사 센터 튜토리얼) — 글은 거래 조건표와 같은 뜻 */
export type SupplyContractKeyLine = { key: "type" | "payout" | "fee"; label: string; text: string };
export function supplyContractKeyLines(terms: SupplyContractTerms): SupplyContractKeyLine[] {
  const commission = terms.type === "commission";
  const start = isWeekStart(terms.weekStart) ? terms.weekStart : "mon";
  const span = supplyContractPayoutSpanText(terms.cycle, start);
  const goods = commission ? "물품 대금 100% + 배송비 100%" : "물품 대금(공급가 기준) + 배송비";
  return [
    { key: "type", label: "거래 형태", text: commission ? "판매수수료형" : "매입형(도매)" },
    { key: "payout", label: "정산 대금(두고푸드 → 공급사)", text: `${supplyContractPayDayText(terms.cycle, start)}, ${span}의 ${goods}를 보내 드려요` },
    {
      key: "fee",
      label: "판매 수수료(공급사 → 두고푸드)",
      text: commission
        ? `총 매출액(물품 대금, 배송비 제외)의 ${rateText(terms.commissionRate)}%(${terms.commissionVatIncluded ? "부가세 포함" : "부가세 별도"}) · 한 달 치를 모아 다음 달 1~3일에 보내 주세요(판매·마케팅 대행 수수료)`
        : "없어요(매입형)"
    }
  ];
}

/** 조각 → 글자(빈 네모 "□", 적는 줄 "____") */
export function contractPartText(part: ContractPart) {
  if (typeof part === "string") return part;
  return "box" in part ? "□ " : "____";
}

export function contractLineText(line: ContractPart[]) {
  return line.map(contractPartText).join("");
}

/** 저장된 거래 조건표 줄 읽기(모양이 틀리면 빈 배열) */
export function cleanContractRows(value: unknown): ContractTermRow[] {
  if (!Array.isArray(value)) return [];
  const rows: ContractTermRow[] = [];
  for (const raw of value.slice(0, 30)) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    if (typeof row.key !== "string" || typeof row.label !== "string" || !Array.isArray(row.lines)) continue;
    const lines = row.lines.slice(0, 10).filter(Array.isArray).map((line) => (line as unknown[]).slice(0, 20).flatMap((part): ContractPart[] => {
      if (typeof part === "string") return [part.slice(0, 500)];
      if (part && typeof part === "object" && (part as Record<string, unknown>).box === true) return [{ box: true }];
      const width = part && typeof part === "object" ? Number((part as Record<string, unknown>).fill) : Number.NaN;
      return Number.isFinite(width) ? [{ fill: Math.min(Math.max(width, 1), 40) }] : [];
    }));
    rows.push({ key: row.key.slice(0, 40), label: row.label.slice(0, 60), lines });
  }
  return rows;
}

// ── 당사자 ────────────────────────────────────────────────────────────────

/** 사업자등록번호 모양(10자리면 3-2-5, 아니면 그대로) */
export function contractBusinessNumberText(value: string | null | undefined) {
  const digits = String(value ?? "").replace(/\D/g, "");
  return digits.length === 10 ? `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}` : String(value ?? "").trim();
}

function cleanText(value: unknown, max: number) {
  return typeof value === "string" ? value.normalize("NFC").replace(/\s+/g, " ").trim().slice(0, max) : "";
}

export function cleanContractParty(value: unknown, fallbackName = ""): SupplyContractParty {
  const record = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return {
    name: cleanText(record.name, 80) || fallbackName,
    representative: cleanText(record.representative, 40),
    businessNumber: contractBusinessNumberText(cleanText(record.businessNumber, 20)),
    address: cleanText(record.address, 200)
  };
}

export function cleanContractParties(value: unknown): SupplyContractParties {
  const record = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return { company: cleanContractParty(record.company, SUPPLY_CONTRACT_COMPANY), supplier: cleanContractParty(record.supplier) };
}

// ── 내용 확인값의 재료(서버가 SHA-256) ─────────────────────────────────────

function partyLine(label: string, party: SupplyContractParty) {
  return `[${label}] 상호: ${party.name} / 대표자: ${party.representative || "-"} / 사업자등록번호: ${party.businessNumber || "-"} / 주소: ${party.address || "-"}`;
}

/**
 * 서명하는 계약서 내용을 한 글로(버전·제목·당사자·요약·조항·거래 조건표·끝 문장). 서버는 이 글의 SHA-256을 서명 기록에 남기고,
 * 공급사가 본 확인값과 서버가 다시 계산한 확인값이 다르면(그사이 조건이 바뀜) 서명을 받지 않습니다. 모르는 버전이면 null.
 */
export function supplyContractCanonicalText(input: { version: string; rows: ContractTermRow[]; parties: SupplyContractParties }) {
  const doc = supplyContractDoc(input.version);
  if (!doc) return null;
  const lines: string[] = [doc.title, `버전 ${doc.version}`, partyLine("회사", input.parties.company), partyLine("공급사", input.parties.supplier), doc.preamble, "[핵심 조건 요약]"];
  doc.highlights.forEach((item) => lines.push(`- ${item}`));
  for (const article of doc.articles) {
    lines.push(`제${article.no}조 (${article.title})`);
    article.paragraphs.forEach((paragraph, index) => {
      const mark = paragraphMark(index, article.paragraphs.length);
      lines.push(mark ? `${mark} ${paragraph.text}` : paragraph.text);
      paragraph.items?.forEach((item, itemIndex) => lines.push(`${itemIndex + 1}. ${item}`));
    });
  }
  lines.push("[별표] 거래 조건표");
  for (const row of input.rows) lines.push(`${row.label}: ${row.lines.map(contractLineText).join(" / ")}`);
  lines.push(doc.closing);
  return lines.join("\n").normalize("NFC");
}

// ── 동의 문구·서명 검사 ───────────────────────────────────────────────────

/** 입력한 동의 문구 정리(띄어쓰기 한 칸 · 앞뒤 공백 · 끝 마침표 없앰) */
export function normalizeAgreePhrase(value: unknown) {
  if (typeof value !== "string") return "";
  return value.normalize("NFC").replace(/\s+/g, " ").trim().replace(/[.。．]+$/u, "").trim().slice(0, 100);
}

/** 동의 문구가 맞는지(띄어쓰기·끝 마침표는 상관없음) */
export function isAgreePhraseOk(value: unknown) {
  return normalizeAgreePhrase(value).replace(/\s/g, "") === SUPPLY_CONTRACT_AGREE_PHRASE.replace(/\s/g, "");
}

export function cleanSignerName(value: unknown) {
  return typeof value === "string" ? value.normalize("NFC").replace(/\s+/g, " ").trim() : "";
}

export function signerNameProblem(value: unknown) {
  const name = cleanSignerName(value);
  if (!name) return "서명하는 분의 이름을 적어 주세요.";
  if (name.length > SUPPLY_SIGNER_NAME_MAX) return `이름은 ${SUPPLY_SIGNER_NAME_MAX}자까지 적을 수 있어요.`;
  if (/[<>]/.test(name)) return "이름에 < > 기호는 쓸 수 없어요.";
  return null;
}

export function signerTitleProblem(value: unknown) {
  const title = cleanSignerName(value);
  if (title.length > SUPPLY_SIGNER_TITLE_MAX) return `직위는 ${SUPPLY_SIGNER_TITLE_MAX}자까지 적을 수 있어요.`;
  if (/[<>]/.test(title)) return "직위에 < > 기호는 쓸 수 없어요.";
  return null;
}

/** 직접 그린 서명(PNG data URL) 모양 검사 — 서버는 그림 크기까지 한 번 더 봅니다 */
export function signatureImageProblem(value: unknown) {
  if (typeof value !== "string" || !value.startsWith(PNG_DATA_PREFIX)) return "서명을 다시 그려 주세요.";
  if (value.length > SUPPLY_SIGNATURE_MAX_CHARS) return "서명 그림이 너무 커요. 지우고 다시 그려 주세요.";
  const body = value.slice(PNG_DATA_PREFIX.length);
  if (!body.startsWith(PNG_BASE64_HEAD) || !/^[A-Za-z0-9+/]+={0,2}$/.test(body)) return "서명을 다시 그려 주세요.";
  return null;
}

/** 서명 창에서 보낼 것 한 번에 검사(맞으면 null) */
export function supplyContractSignProblem(input: Partial<SupplyContractSignInput>) {
  const name = signerNameProblem(input.signerName);
  if (name) return name;
  const title = signerTitleProblem(input.signerTitle ?? "");
  if (title) return title;
  if (input.signatureType !== "draw" && input.signatureType !== "typed") return "서명 방법을 골라 주세요.";
  if (input.signatureType === "draw") {
    const image = signatureImageProblem(input.signatureImage);
    if (image) return image;
  }
  if (!isAgreePhraseOk(input.agreePhrase)) return `동의 문구 '${SUPPLY_CONTRACT_AGREE_PHRASE}'를 그대로 입력해 주세요.`;
  return null;
}

// ── 날짜(한국 시각) ──────────────────────────────────────────────────────

function kstParts(iso: string | null | undefined) {
  const time = iso ? Date.parse(iso) : Number.NaN;
  if (!Number.isFinite(time)) return null;
  const shifted = new Date(time + 9 * 60 * 60 * 1000).toISOString();
  return { year: shifted.slice(0, 4), month: Number(shifted.slice(5, 7)), day: Number(shifted.slice(8, 10)), clock: shifted.slice(11, 16) };
}

/** "2026년 12월 29일" (한국 시각) */
export function supplyContractDateText(iso: string | null | undefined) {
  const parts = kstParts(iso);
  return parts ? `${parts.year}년 ${parts.month}월 ${parts.day}일` : "";
}

/** "2026년 12월 29일 14:03" (한국 시각) */
export function supplyContractDateTimeText(iso: string | null | undefined) {
  const parts = kstParts(iso);
  return parts ? `${parts.year}년 ${parts.month}월 ${parts.day}일 ${parts.clock}` : "";
}

// ── 계약서 HTML(빈 계약서 PDF · 보기·인쇄 창) ───────────────────────────────

export type SupplyContractHtmlSignature = {
  signerName: string;
  signerTitle: string | null;
  signatureType: SupplyContractSignatureType;
  signatureImage: string | null;
  signatureText: string | null;
  agreePhrase: string;
  signedAt: string;
  contentHash: string;
};

export type SupplyContractHtmlInput = {
  version?: string;
  /** 거래 조건표 줄(없으면 빈 계약서 줄) */
  rows?: ContractTermRow[] | null;
  /** 당사자(없으면 적는 줄) */
  parties?: SupplyContractParties | null;
  signature?: SupplyContractHtmlSignature | null;
  /** 로고 주소(절대 주소 또는 data URL) */
  logoSrc: string;
  /** 글꼴 @font-face(PDF 스크립트만) */
  fontFaceCss?: string;
  /** 종이에 기명날인하는 빈 계약서(PDF) */
  paper?: boolean;
  /** 화면 위 인쇄 버튼 줄(인쇄할 때는 숨김) */
  toolbar?: boolean;
  /** 아직 서명하지 않은 계약서 보기에 붙이는 안내 */
  draftNote?: string;
};

export function escapeContractHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char] ?? char);
}

function partHtml(part: ContractPart) {
  if (typeof part === "string") return escapeContractHtml(part);
  if ("box" in part) return "<span class=\"cb\"></span>";
  return `<span class="fill" style="min-width:${Math.min(Math.max(part.fill, 1), 40)}em"></span>`;
}

const CONTRACT_CSS = `
@page { size: A4; margin: 15mm 15mm 17mm; }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; color: #16211a; background: #fff; font-family: Pretendard, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif; font-size: 9.6pt; line-height: 1.66; word-break: keep-all; overflow-wrap: anywhere; }
.doc { max-width: 180mm; margin: 0 auto; }
.head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding-bottom: 9px; border-bottom: 2.5px solid #0f8f4e; }
.head img { display: block; height: 30px; width: auto; }
.head .ver { font-size: 8pt; line-height: 1.45; color: #5d6a61; text-align: right; }
h1 { margin: 16px 0 2px; font-size: 20pt; line-height: 1.3; font-weight: 800; text-align: center; letter-spacing: -0.02em; }
.sub { margin: 0 0 14px; color: #5d6a61; font-size: 8.8pt; text-align: center; }
.draft { margin: 0 0 12px; padding: 7px 10px; border: 1px solid #f0d49a; border-radius: 7px; background: #fff8e8; color: #7a4a00; font-size: 8.8pt; }
.parties { display: grid; grid-template-columns: 1fr 1fr; gap: 9px; margin: 0 0 12px; }
.party { padding: 9px 11px; border: 1px solid #d7ded8; border-radius: 8px; }
.party h2 { margin: 0 0 5px; color: #0b6e3c; font-size: 9.6pt; }
.party dl { display: grid; grid-template-columns: 80px 1fr; gap: 2px 8px; margin: 0; font-size: 8.8pt; }
.party dt { color: #5d6a61; }
.party dd { margin: 0; min-height: 1.5em; }
.line { display: block; height: 1.45em; border-bottom: 1px solid #9aa59d; }
.preamble { margin: 0 0 11px; }
.highlights { margin: 0 0 14px; padding: 9px 13px; border: 1px solid #bfe3c9; border-radius: 8px; background: #f1faf3; break-inside: avoid; }
.highlights h2 { margin: 0 0 3px; color: #0b6e3c; font-size: 9.6pt; }
.highlights ul { margin: 0; padding-left: 15px; }
.highlights li { margin: 1px 0; font-size: 8.9pt; }
.article h3 { margin: 11px 0 3px; color: #0b6e3c; font-size: 10pt; break-after: avoid; }
.para { margin: 0 0 2px; }
.para.marked { padding-left: 1.35em; text-indent: -1.35em; }
.items { margin: 1px 0 3px; padding: 0 0 0 1.35em; list-style: none; }
.items li { margin: 1px 0; padding-left: 1.4em; text-indent: -1.4em; }
.closing { margin: 14px 0 0; }
.schedule { margin-top: 18px; break-inside: auto; }
.schedule h2 { margin: 0 0 6px; padding-top: 2px; color: #0b6e3c; font-size: 11pt; break-after: avoid; }
table.terms { width: 100%; border-collapse: collapse; font-size: 8.9pt; }
table.terms th, table.terms td { padding: 6px 9px; border: 1px solid #d7ded8; vertical-align: top; text-align: left; }
table.terms th { width: 27%; background: #f3f6f4; font-weight: 700; }
table.terms tr { break-inside: avoid; }
.term-line + .term-line { margin-top: 3px; }
.cb { display: inline-block; width: 10px; height: 10px; margin-right: 4px; border: 1.3px solid #36443a; border-radius: 2px; vertical-align: -1px; }
.fill { display: inline-block; height: 1.05em; margin: 0 3px; border-bottom: 1px solid #36443a; vertical-align: -3px; }
.sign { margin-top: 18px; break-inside: avoid; }
.sign .date { margin: 0 0 10px; font-weight: 700; text-align: center; }
.sign-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 9px; }
.sign-box { padding: 9px 11px; border: 1px solid #d7ded8; border-radius: 8px; }
.sign-box h2 { margin: 0 0 5px; color: #0b6e3c; font-size: 9.6pt; }
.sign-box dl { display: grid; grid-template-columns: 80px 1fr; gap: 2px 8px; margin: 0; font-size: 8.8pt; }
.sign-box dt { color: #5d6a61; }
.sign-box dd { margin: 0; min-height: 1.5em; }
.sig-area { display: flex; align-items: center; justify-content: center; min-height: 66px; margin-top: 7px; padding: 4px; border: 1px dashed #b9c4bc; border-radius: 6px; color: #8a958d; font-size: 8.5pt; }
.sig-area img { display: block; max-width: 100%; max-height: 72px; }
.sig-typed { color: #16211a; font-size: 19pt; font-weight: 800; font-style: italic; letter-spacing: 0.06em; }
.seal { color: #8a958d; }
.company-note { margin-top: 7px; color: #5d6a61; font-size: 8.3pt; }
.audit { margin-top: 10px; color: #5d6a61; font-size: 7.8pt; line-height: 1.5; word-break: break-all; }
.toolbar { display: none; }
@media screen {
  body { background: #eef2ef; }
  .doc { margin: 76px auto 36px; padding: 16mm 15mm; border-radius: 8px; background: #fff; box-shadow: 0 1px 3px rgba(16, 33, 26, 0.08), 0 10px 28px rgba(16, 33, 26, 0.07); }
  .toolbar { position: fixed; top: 0; right: 0; left: 0; z-index: 2; display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 16px; border-bottom: 1px solid #d7ded8; background: #fff; }
  .toolbar strong { font-size: 14px; }
  .toolbar span { display: block; color: #5d6a61; font-size: 12px; }
  .toolbar button { flex: none; min-height: 42px; padding: 0 18px; border: 0; border-radius: 999px; background: #0f8f4e; color: #fff; font: inherit; font-size: 14px; font-weight: 700; cursor: pointer; }
}
@media screen and (max-width: 720px) {
  .doc { margin: 70px 0 0; padding: 20px 15px 28px; border-radius: 0; box-shadow: none; }
  .parties, .sign-grid { grid-template-columns: 1fr; }
  h1 { font-size: 17pt; }
}
@media print { body { background: #fff; } .toolbar { display: none !important; } }
`;

function partyHtml(title: string, party: SupplyContractParty | null, nameFallback: string) {
  const value = (text: string | undefined) => (text ? escapeContractHtml(text) : "<span class=\"line\"></span>");
  return `<section class="party"><h2>${escapeContractHtml(title)}</h2><dl>`
    + `<dt>상호</dt><dd>${value(party?.name || nameFallback)}</dd>`
    + `<dt>대표자</dt><dd>${value(party?.representative)}</dd>`
    + `<dt>사업자등록번호</dt><dd>${value(party?.businessNumber)}</dd>`
    + `<dt>주소</dt><dd>${value(party?.address)}</dd>`
    + "</dl></section>";
}

/** 계약서 한 장 HTML(빈 계약서 PDF · 서명 전 보기 · 서명한 계약서 보기·인쇄) */
export function buildSupplyContractHtml(input: SupplyContractHtmlInput) {
  const doc = supplyContractDoc(input.version ?? SUPPLY_CONTRACT_VERSION) ?? DOC_2026_12_29;
  const rows = input.rows && input.rows.length ? input.rows : supplyContractTermRows(null);
  const parties = input.parties ?? null;
  const signature = input.signature ?? null;
  const paper = Boolean(input.paper);
  const esc = escapeContractHtml;
  const articles = doc.articles.map((article) => {
    const body = article.paragraphs.map((paragraph, index) => {
      const mark = paragraphMark(index, article.paragraphs.length);
      const items = paragraph.items?.length
        ? `<ol class="items">${paragraph.items.map((item, itemIndex) => `<li>${itemIndex + 1}. ${esc(item)}</li>`).join("")}</ol>`
        : "";
      return `<p class="para${mark ? " marked" : ""}">${mark ? `${mark} ` : ""}${esc(paragraph.text)}</p>${items}`;
    }).join("");
    return `<section class="article"><h3>제${article.no}조 (${esc(article.title)})</h3>${body}</section>`;
  }).join("");
  const termRows = rows.map((row) => `<tr><th scope="row">${esc(row.label)}</th><td>${row.lines.map((line) => `<div class="term-line">${line.map(partHtml).join("")}</div>`).join("")}</td></tr>`).join("");
  const dateText = signature ? supplyContractDateText(signature.signedAt) : "";
  const line = "<span class=\"line\"></span>";
  const companyRows = `<dt>상호</dt><dd>${esc(parties?.company.name || SUPPLY_CONTRACT_COMPANY)}</dd>`
    + `<dt>대표이사</dt><dd>${parties?.company.representative ? `${esc(parties.company.representative)}${paper ? " <span class=\"seal\">(인)</span>" : ""}` : paper ? `<span class="seal" style="float:right">(인)</span>${line}` : line}</dd>`;
  const companyNote = paper ? "" : "<p class=\"company-note\">회사는 이 계약서를 공급사 센터에 제시하고 공급사의 서명 기록을 보관합니다(제3조 제1항).</p>";
  const supplier = parties?.supplier ?? null;
  const signerText = signature ? `${esc(signature.signerName)}${signature.signerTitle ? ` (${esc(signature.signerTitle)})` : ""}` : line;
  let sigArea: string;
  if (signature?.signatureType === "draw" && signature.signatureImage) sigArea = `<img src="${esc(signature.signatureImage)}" alt="${esc(signature.signerName)} 서명">`;
  else if (signature) sigArea = `<span class="sig-typed">${esc(signature.signatureText || signature.signerName)}</span>`;
  else sigArea = paper ? "(서명 또는 인)" : "아직 서명하지 않았어요";
  const supplierRows = `<dt>상호</dt><dd>${supplier?.name ? esc(supplier.name) : line}</dd>`
    + `<dt>대표자</dt><dd>${supplier?.representative ? esc(supplier.representative) : line}</dd>`
    + `<dt>서명자</dt><dd>${signerText}</dd>`
    + (signature ? `<dt>동의 문구</dt><dd>${esc(signature.agreePhrase)}</dd><dt>서명 일시</dt><dd>${esc(supplyContractDateTimeText(signature.signedAt))}</dd>` : "");
  const audit = signature
    ? `<p class="audit">계약서 버전 ${esc(doc.version)} · ${esc(SUPPLY_SIGNATURE_TYPE_LABELS[signature.signatureType])} · 내용 확인값(SHA-256) ${esc(signature.contentHash)}<br>서명 당시 접속 정보는 회사가 보관합니다(제3조 제3항).</p>`
    : "";
  const toolbar = input.toolbar
    ? `<div class="toolbar"><div><strong>${esc(doc.title)}</strong><span>${signature ? `${esc(supplyContractDateText(signature.signedAt))} 서명` : "서명 전 계약서"} · 버전 ${esc(doc.version)}</span></div><button type="button" onclick="window.print()">인쇄 · PDF 저장</button></div>`
    : "";
  return `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">`
    + `<title>${esc(doc.title)}${supplier?.name ? ` · ${esc(supplier.name)}` : ""}</title><style>${input.fontFaceCss ?? ""}${CONTRACT_CSS}</style></head><body>${toolbar}<main class="doc">`
    + `<header class="head"><img src="${esc(input.logoSrc)}" alt="두고푸드"><div class="ver">표준 계약서<br>버전 ${esc(doc.version)}</div></header>`
    + `<h1>${esc(doc.title)}</h1><p class="sub">${esc(doc.subtitle)}</p>`
    + (input.draftNote ? `<p class="draft">${esc(input.draftNote)}</p>` : "")
    + `<div class="parties">${partyHtml("회사", parties?.company ?? null, SUPPLY_CONTRACT_COMPANY)}${partyHtml("공급사", supplier, "")}</div>`
    + `<p class="preamble">${esc(doc.preamble)}</p>`
    + `<section class="highlights"><h2>핵심 조건 요약</h2><ul>${doc.highlights.map((item) => `<li>${esc(item)}</li>`).join("")}</ul></section>`
    + articles
    + `<section class="schedule"><h2>[별표] 거래 조건표</h2><table class="terms"><tbody>${termRows}</tbody></table></section>`
    + `<section class="sign"><p class="closing">${esc(paper ? doc.paperClosing : doc.closing)}</p>`
    + `<p class="date">${dateText ? esc(dateText) : "<span class=\"fill\" style=\"min-width:4em\"></span>년 <span class=\"fill\" style=\"min-width:2.5em\"></span>월 <span class=\"fill\" style=\"min-width:2.5em\"></span>일"}</p>`
    + `<div class="sign-grid"><section class="sign-box"><h2>회사</h2><dl>${companyRows}</dl>${companyNote}</section>`
    + `<section class="sign-box"><h2>공급사</h2><dl>${supplierRows}</dl><div class="sig-area">${sigArea}</div></section></div>${audit}</section>`
    + "</main></body></html>";
}
