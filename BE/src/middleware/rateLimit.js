import rateLimit from 'express-rate-limit';
import { config } from '../config.js';

export const limiter = (limit, message = 'Quá nhiều yêu cầu, vui lòng thử lại sau', windowMs = 60_000) =>
  rateLimit({
    windowMs,
    limit,
    skip: () => config.nodeEnv === 'test',
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: { code: 'TOO_MANY_REQUESTS', message } },
  });
