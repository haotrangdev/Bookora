import { AsyncLocalStorage } from 'node:async_hooks';
import { createRequire } from 'node:module';
import pino from 'pino';
import { config } from '../config.js';

export const requestContext = new AsyncLocalStorage();

const hasPretty = (() => {
  try {
    createRequire(import.meta.url).resolve('pino-pretty');
    return true;
  } catch {
    return false;
  }
})();
const pretty = !config.isProd && config.nodeEnv !== 'test' && hasPretty;

export const logger = pino({
  level: config.logLevel || (config.nodeEnv === 'test' ? 'silent' : 'info'),
  mixin: () => ({ reqId: requestContext.getStore()?.reqId }),
  ...(pretty && { transport: { target: 'pino-pretty', options: { translateTime: 'SYS:HH:MM:ss', ignore: 'pid,hostname' } } }),
});
