import { existsSync } from 'node:fs';
import { z } from 'zod';
import { DAY_MS } from './utils/date.js';

if (process.env.NODE_ENV !== 'test' && existsSync('.env')) process.loadEnvFile();

const env = process.env;

const int = z.preprocess((v) => (v === '' ? undefined : v), z.string().regex(/^\d+$/, 'phải là số nguyên không âm').optional());
const flag = z.preprocess((v) => (v === '' ? undefined : v), z.enum(['0', '1']).optional());
const envSchema = z.object({
  PORT: int,
  DB_PORT: int,
  DB_POOL: int,
  DB_QUEUE_LIMIT: int,
  DB_CONNECT_TIMEOUT: int,
  DB_REPORT_TIMEOUT_MS: int,
  TRUST_PROXY: int,
  GHN_TIMEOUT_MS: int,
  GHN_SERVICE_TYPE_ID: int,
  GHN_FROM_DISTRICT_ID: int,
  SMTP_PORT: int,
  SPEEDSMS_SMS_TYPE: int,
  STORAGE_URL_TTL: int,
  BOOK_LOOKUP_TIMEOUT_MS: int,
  BOOK_LOOKUP_CACHE_TTL_MS: int,
  BOOK_COVER_MAX_BYTES: int,
  REQUIRE_STAFF_2FA: flag,
  GHN_AUTO_CREATE: flag,
  GHN_WEBHOOK_ALLOW_QUERY_TOKEN: flag,
  S3_FORCE_PATH_STYLE: flag,
  DOCS_ENABLED: flag,
  MEMO_FORCE: flag,
  STORAGE_DRIVER: z.enum(['local', 's3']).optional(),
});
const parsed = envSchema.safeParse(env);
if (!parsed.success) throw new Error(`Cấu hình .env không hợp lệ:\n${parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n')}`);
const isProd = env.NODE_ENV === 'production';

if (isProd) {
  if (!env.JWT_SECRET || env.JWT_SECRET.length < 32) throw new Error('JWT_SECRET phải được đặt (>= 32 ký tự) ở production');
  if (!env.DATA_ENC_KEY || env.DATA_ENC_KEY.length < 32) throw new Error('DATA_ENC_KEY phải được đặt (>= 32 ký tự) ở production');
  if (env.DATA_ENC_KEY === env.JWT_SECRET) throw new Error('DATA_ENC_KEY phải khác JWT_SECRET (đổi JWT_SECRET sẽ làm mất dữ liệu đã mã hóa)');
  if (env.SEPAY_API_KEY === 'demo-sepay-key') throw new Error('SEPAY_API_KEY đang là giá trị demo của .env.example, đặt khóa thật hoặc để trống ở production');
  if (env.TRUST_PROXY === undefined)
    throw new Error('TRUST_PROXY phải được đặt ở production (0 = chạy thẳng, 1 = sau một reverse proxy/Cloudflare, 2 = Cloudflare + proxy)');
}

export const config = {
  nodeEnv: env.NODE_ENV || 'development',
  isProd,
  docsEnabled: env.DOCS_ENABLED === '1',
  logLevel: env.LOG_LEVEL || '',
  memoForce: env.MEMO_FORCE === '1',
  port: Number(env.PORT || 3000),
  appUrl: env.APP_URL || 'http://localhost:5173',
  corsOrigin: env.CORS_ORIGIN || 'http://localhost:5173',
  publicUrl: (env.PUBLIC_URL || '').replace(/\/+$/, ''),
  trustProxy: Number(env.TRUST_PROXY || 0),
  jwtSecret: env.JWT_SECRET || 'dev-only-secret-change-me',
  dataKey: env.DATA_ENC_KEY || env.JWT_SECRET || 'dev-only-secret-change-me',
  dataKeyPrev: (env.DATA_ENC_KEY_PREV || '')
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean),
  authRateLimit: 30,
  codeRateLimit: 20,
  guestOtpRateLimit: 10,
  guestOrderRateLimit: 10,
  checkoutRateLimit: 30,
  db: {
    host: env.DB_HOST || '127.0.0.1',
    port: Number(env.DB_PORT || 3306),
    user: env.DB_USER || 'root',
    password: env.DB_PASSWORD ?? '',
    database: env.DB_NAME || 'bookstore',
    socketPath: env.DB_SOCKET || undefined,
    connectionLimit: Number(env.DB_POOL || 20),
    queueLimit: Number(env.DB_QUEUE_LIMIT || 100),
    connectTimeout: Number(env.DB_CONNECT_TIMEOUT || 10_000),
    enableKeepAlive: true,
  },
  reportTimeoutMs: Number(env.DB_REPORT_TIMEOUT_MS || 5000),
  require2fa: env.REQUIRE_STAFF_2FA === '1',
  bookLookup: {
    googleUrl: 'https://www.googleapis.com/books/v1/volumes',
    googleKey: env.GOOGLE_BOOKS_KEY || '',
    openLibraryUrl: 'https://openlibrary.org/api/books',
    timeoutMs: Number(env.BOOK_LOOKUP_TIMEOUT_MS || 5000),
    cacheTtlMs: Number(env.BOOK_LOOKUP_CACHE_TTL_MS || 7 * DAY_MS),
    coverMaxBytes: Number(env.BOOK_COVER_MAX_BYTES || 5 * 1024 * 1024),
  },
  ghn: {
    baseUrl: env.GHN_BASE_URL || 'https://online-gateway.ghn.vn/shiip/public-api',
    token: env.GHN_TOKEN || '',
    timeoutMs: Number(env.GHN_TIMEOUT_MS || 10_000),
    shopId: env.GHN_SHOP_ID || '',
    fromDistrictId: env.GHN_FROM_DISTRICT_ID ? Number(env.GHN_FROM_DISTRICT_ID) : null,
    serviceTypeId: Number(env.GHN_SERVICE_TYPE_ID || 2),
    webhookToken: env.GHN_WEBHOOK_TOKEN || '',
    allowQueryToken: env.GHN_WEBHOOK_ALLOW_QUERY_TOKEN ? env.GHN_WEBHOOK_ALLOW_QUERY_TOKEN === '1' : !isProd,
    autoCreate: env.GHN_AUTO_CREATE ? env.GHN_AUTO_CREATE !== '0' : env.NODE_ENV !== 'test',
    retryDelaysMs: env.NODE_ENV === 'test' ? [0, 0] : [1000, 5000],
    returnTo: {
      name: env.GHN_RETURN_TO_NAME || '',
      phone: env.GHN_RETURN_TO_PHONE || '',
      address: env.GHN_RETURN_TO_ADDRESS || '',
      wardName: env.GHN_RETURN_TO_WARD || '',
      districtName: env.GHN_RETURN_TO_DISTRICT || '',
      provinceName: env.GHN_RETURN_TO_PROVINCE || '',
    },
  },
  sms: {
    driver: env.SMS_DRIVER || '',
    speedsmsToken: env.SPEEDSMS_ACCESS_TOKEN || '',
    speedsmsSender: env.SPEEDSMS_SENDER || '',
    speedsmsType: Number(env.SPEEDSMS_SMS_TYPE || 2),
    speedsmsUrl: 'https://api.speedsms.vn/index.php/sms/send',
  },
  google: { clientId: env.GOOGLE_CLIENT_ID || '' },
  turnstile: {
    secret: env.TURNSTILE_SECRET || '',
    siteKey: env.TURNSTILE_SITE_KEY || '',
    verifyUrl: 'https://challenges.cloudflare.com/turnstile/v0/siteverify',
  },
  facebook: {
    appId: env.FACEBOOK_APP_ID || '',
    appSecret: env.FACEBOOK_APP_SECRET || '',
    graphUrl: 'https://graph.facebook.com/v21.0',
  },
  sepay: {
    apiKey: env.SEPAY_API_KEY || '',
    webhookSecret: env.SEPAY_WEBHOOK_SECRET || '',
    bank: env.SEPAY_BANK || '',
    accountNo: env.SEPAY_ACCOUNT_NO || '',
    accountName: env.SEPAY_ACCOUNT_NAME || '',
  },
  uploadDir: env.UPLOAD_DIR || 'uploads',
  storage: {
    driver: env.STORAGE_DRIVER || 'local',
    dir: env.STORAGE_DIR || 'storage',
    urlTtlSeconds: Number(env.STORAGE_URL_TTL || 300),
    bucket: env.S3_BUCKET || '',
    region: env.S3_REGION || 'auto',
    endpoint: env.S3_ENDPOINT || '',
    accessKeyId: env.S3_ACCESS_KEY_ID || '',
    secretAccessKey: env.S3_SECRET_ACCESS_KEY || '',
    forcePathStyle: env.S3_FORCE_PATH_STYLE === '1',
    publicUrl: env.S3_PUBLIC_URL || '',
  },
  smtp: {
    host: env.SMTP_HOST || '',
    port: Number(env.SMTP_PORT || 587),
    user: env.SMTP_USER || '',
    pass: env.SMTP_PASS || '',
    from: env.MAIL_FROM || 'no-reply@example.com',
    suppressDomains: (env.MAIL_SUPPRESS_DOMAINS ?? 'demo.vn,example.com')
      .split(',')
      .map((d) => d.trim().toLowerCase())
      .filter(Boolean),
  },
};

export function configWarnings() {
  const { sepay, ghn, smtp, storage } = config;
  const w = [];
  if (!sepay.bank || !sepay.accountNo)
    w.push('Thiếu SEPAY_BANK/SEPAY_ACCOUNT_NO/SEPAY_ACCOUNT_NAME: thanh toán online bị tắt (checkout trả GATEWAY_UNAVAILABLE), chỉ còn COD');
  if (!sepay.apiKey) w.push('Thiếu SEPAY_API_KEY: webhook SePay không xác thực được, đơn trả online sẽ không tự xác nhận');
  if (!ghn.token) w.push('Thiếu GHN_TOKEN: không có danh mục địa chỉ nên không đặt được đơn giao hàng (SHIP), chỉ nhận tại quầy');
  else if (!ghn.shopId) w.push('Có GHN_TOKEN nhưng thiếu GHN_SHOP_ID: báo giá, tạo/hủy vận đơn và các job GHN sẽ lỗi');
  if (!smtp.host) w.push('Thiếu SMTP_HOST: không gửi được email (xác thực tài khoản, thông báo đơn)');
  if (storage.driver === 's3' && (!storage.bucket || !storage.accessKeyId)) w.push('STORAGE_DRIVER=s3 nhưng thiếu S3_BUCKET/S3_ACCESS_KEY_ID');
  return w;
}
