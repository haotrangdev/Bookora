import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';

process.env.NODE_ENV = 'test';

const envTest = fileURLToPath(new URL('../.env.test', import.meta.url));
if (existsSync(envTest)) process.loadEnvFile(envTest);
process.env.DB_HOST ||= '127.0.0.1';
process.env.DB_PORT ||= '3308';
process.env.DB_USER ||= 'root';
process.env.DB_PASSWORD ??= 'root';
process.env.DB_NAME ||= 'bookstore_test';
process.env.DB_SOCKET = '';

if (!/_test$/.test(process.env.DB_NAME)) {
  throw new Error(`Từ chối chạy test: DB_NAME="${process.env.DB_NAME}" không kết thúc bằng "_test". Test sẽ ghi/xóa dữ liệu thật.`);
}

process.env.SMTP_HOST = '';
process.env.SMTP_USER = '';
process.env.SMTP_PASS = '';
