export type Paged<T> = {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

export type Shelf = { shelfId: string; code: string; zone: string; floor: number; tier?: number | null; slot?: number | null; tiers?: number; slots?: number };
export type FacetValue = { value: string; label: string; count: number };
export type Facets = {
  titles: FacetValue[];
  authors: FacetValue[];
  translators: FacetValue[];
  publishers: FacetValue[];
  categories: FacetValue[];
  formats: FacetValue[];
  shelves: (FacetValue & { zone: string; floor: number })[];
  price: { min: number | null; max: number | null };
};

export type BookItem = {
  workId: string;
  title: string;
  authors: string[];
  editionId: string;
  format: string;
  businessStatus?: string;
  coverImageUrl: string;
  listPrice: number;
  salePrice: number | null;
  price: number;
  shelf?: Shelf | null;
  inStock: boolean;
};

export type Edition = {
  editionId: string;
  sku?: string | null;
  isbn: string;
  format: string;
  listPrice: number;
  salePrice: number | null;
  price: number;
  pageCount: number | null;
  publishedYear: number | null;
  coverImageUrl: string;
  publisherName: string;
  translator?: string | null;
  translators?: { authorId: string; name: string }[];
  supplierName?: string | null;
  weightGram?: number | null;
  lengthMm?: number | null;
  widthMm?: number | null;
  heightMm?: number | null;
  inStock: boolean;
  canBuy: boolean;
  businessStatus?: string;
  shelf?: Shelf | null;
  expectedAt?: string | null;
  maxQty?: number;
};

export type BookDetail = {
  workId: string;
  bestseller?: { rank: number; category: string; period: 'week' | 'month' | 'year' } | null;
  title: string;
  description: string | null;
  language: string | null;
  volumeNo?: number | null;
  seriesId?: string | null;
  seriesVolumes?: { workId: string; title: string; volumeNo: number | null }[];
  authors: { authorId: string; name: string; biography?: string | null }[];
  categories: { categoryId: string; name: string }[];
  rating: { average: number | null; count: number };
  editions: Edition[];
  related: {
    workId: string;
    title: string;
    price: number;
    coverImageUrl: string;
  }[];
};

export type Review = {
  reviewId: string;
  rating: number;
  comment: string | null;
  createdAt: string;
  reviewer: string;
};
export type ReviewPage = Paged<Review> & {
  average: number | null;
  count: number;
};

type CartItem = {
  editionId: string;
  workId: string;
  title: string;
  format: string;
  coverImageUrl: string;
  quantity: number;
  maxQty: number;
  unitPrice: number;
  lineTotal: number;
  purchasable: boolean;
  issues: { code: string; message: string }[];
};
type AppliedCombo = { bundleId: string; name: string; sets: number; amount: number };
export type Cart = { items: CartItem[]; subtotal: number; itemCount: number; combos?: AppliedCombo[]; comboAmount?: number };

type BundleItem = {
  editionId: string;
  workId: string;
  title: string;
  coverImageUrl: string;
  quantity: number;
  listPrice: number;
  price: number;
  qtyAvailable: number;
};
export type Bundle = {
  bundleId: string;
  name: string;
  description: string | null;
  status: string;
  startAt: string | null;
  endAt: string | null;
  bundlePrice: number;
  regularPrice: number;
  listTotal: number;
  saving: number;
  inStock: boolean;
  maxSets: number;
  items: BundleItem[];
};
export type RunningPromotion = {
  promotionId: string;
  name: string;
  discountType: 'PERCENT' | 'FIXED';
  discountValue: number;
  startAt: string;
  endAt: string;
  editionCount: number;
  maxQty?: number | null;
  soldQty?: number;
  remainingQty?: number | null;
};

export type Address = {
  addressId: string;
  receiverName: string;
  phone: string;
  detail: string;
  province?: string;
  district?: string;
  ward?: string;
  ghnProvinceId?: number;
  ghnDistrictId?: number;
  ghnWardCode?: string;
  isDefault?: boolean;
  needsConfirm?: boolean;
};

export type DraftAddress = {
  receiverName: string;
  phone: string;
  detail: string;
  ghnProvinceId: number;
  ghnDistrictId: number;
  ghnWardCode: string;
  label: string;
};

export type Quote = {
  items: {
    editionId: string;
    title: string;
    quantity: number;
    lineTotal: number;
  }[];
  subtotal: number;
  discountAmount: number;
  comboAmount?: number;
  combos?: AppliedCombo[];
  ghnFee?: number;
  shippingFee: number;
  pickup?: boolean;
  freeShipping?: boolean;
  freeShippingThreshold?: number;
  total: number;
  paymentMethods: {
    method: 'COD' | 'SEPAY';
    available: boolean;
    reason?: string;
  }[];
};

export type OrderSummary = {
  orderId: string;
  orderCode: string;
  orderStatus: string;
  paymentStatus: string;
  paymentMethod: string;
  totalAmount: number;
  createdAt: string;
  itemCount: number;
  firstTitle: string;
};
export type OrderDetail = OrderSummary & {
  subtotal: number;
  discountAmount: number;
  shippingFee: number;
  note: string | null;
  fulfillment?: 'SHIP' | 'PICKUP';
  shippingStatus?: string;
  completedAt?: string | null;
  items: {
    orderItemId?: string;
    editionId: string;
    workId: string;
    title: string;
    format?: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }[];
};
export type Payment = {
  amount: number;
  bank: string;
  accountNo: string;
  accountName: string;
  content: string;
  qrUrl: string;
};

export type Me = {
  email: string;
  totpEnabled?: boolean;
  role: string;
  permissions?: string[];
  profile?: { fullName: string; phone?: string | null; dateOfBirth?: string | null; gender?: string | null };
};

export type ReturnRequest = {
  returnId: string;
  orderId: string;
  orderCode: string;
  reason: string;
  resolution: 'REFUND' | 'EXCHANGE';
  exchangeOrderId: string | null;
  status: string;
  imageUrls: string[] | string | null;
  inspectionNote: string | null;
  shipBackDueAt: string | null;
  createdAt: string;
};

export type Ticket = {
  ticketId: string;
  orderCode: string | null;
  category: string;
  message: string;
  status: 'OPEN' | 'CLOSED';
  reply: string | null;
  createdAt: string;
  closedAt: string | null;
};

export type Author = { authorId: string; name: string; biography: string | null };
