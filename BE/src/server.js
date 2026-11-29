import { createApp } from './app.js';
import { config, configWarnings } from './config.js';
import { pool, query } from './db.js';
import { startJobs } from './jobs/index.js';
import { logger } from './lib/logger.js';
import { ensureDefaultCover } from './modules/catalog/index.js';
import { syncGhnCatalog } from './modules/geo/index.js';

await ensureDefaultCover();
const app = createApp();
const server = app.listen(config.port, () => {
  const base = config.publicUrl || `http://localhost:${config.port}`;
  logger.info(
    {
      port: config.port,
      base,
      swagger: `${base}/api/docs`,
      ...(config.publicUrl && { sepayHook: `${config.publicUrl}/api/webhooks/sepay` }),
    },
    'API đã chạy',
  );
});
const stopJobs = startJobs();

for (const message of configWarnings()) logger.warn({ scope: 'config' }, message);
if (config.ghn.token) {
  const [{ n }] = await query('SELECT COUNT(*) AS n FROM GhnProvince WHERE active');
  if (!n) {
    logger.info({ scope: 'geo' }, 'Danh mục GHN trống, đang tự đồng bộ từ GHN (chạy nền, vài phút)');
    syncGhnCatalog(null).then(
      (result) => logger.info({ scope: 'geo', result }, 'Đồng bộ danh mục GHN xong'),
      (err) => logger.error({ err, scope: 'geo:sync' }, 'Đồng bộ lỗi, có thể gọi lại bằng POST /api/admin/geo/sync'),
    );
  }
}

async function shutdown(signal) {
  logger.info({ signal }, 'đang tắt');
  stopJobs();
  server.close(async () => {
    await pool.end();
    logger.flush();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
['SIGINT', 'SIGTERM'].forEach((s) => process.on(s, () => shutdown(s)));
