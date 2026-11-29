import express from 'express';
import helmet from 'helmet';
import compression from 'compression';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { pinoHttp } from 'pino-http';
import { randomUUID } from 'node:crypto';
import { config } from './config.js';
import { pool } from './db.js';
import swaggerUi from 'swagger-ui-express';
import { buildOpenApi } from './openapi/openapi.js';
import { errorHandler, notFoundHandler } from './middleware/error.js';
import { mountRoutes } from './routes/index.js';
import { filesRouter } from './lib/storage.js';
import { logger, requestContext } from './lib/logger.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', config.trustProxy);
  app.set('query parser', 'simple');
  app.disable('x-powered-by');
  if (!config.isProd || config.docsEnabled) {
    let spec;
    const getSpec = () => (spec ??= buildOpenApi(app));
    app.get('/api/openapi.json', (_req, res) => res.json(getSpec()));
    app.use('/api/docs', swaggerUi.serve, (req, res, next) =>
      swaggerUi.setup(getSpec(), { swaggerOptions: { persistAuthorization: true, tagsSorter: 'alpha' } })(req, res, next),
    );
  }
  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const id = req.headers['x-request-id'] || randomUUID();
        res.setHeader('x-request-id', id);
        return id;
      },
      autoLogging: { ignore: (req) => req.url === '/health' },
      customLogLevel: (_req, res, err) => (err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info'),
      customProps: (req) => ({ accountId: req.user?.accountId }),
      serializers: { req: (r) => ({ id: r.id, method: r.method, url: r.url }), res: (r) => ({ statusCode: r.statusCode }) },
    }),
  );
  app.use((req, _res, next) => requestContext.run({ reqId: req.id }, next));
  app.use(helmet());
  app.use(compression());
  app.use(cors({ origin: config.corsOrigin, credentials: true }));
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        if (req.url.startsWith('/api/webhooks')) req.rawBody = buf;
      },
    }),
  );
  app.use(cookieParser());
  app.use('/uploads', express.static(config.uploadDir, { maxAge: '7d' }));
  app.use('/api/files', filesRouter);

  app.get('/health', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ status: 'ok' });
    } catch {
      res.status(503).json({ status: 'db_down' });
    }
  });

  mountRoutes(app);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
