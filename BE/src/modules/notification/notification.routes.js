import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { json } from '../../utils/http.js';
import { cursor, idParam } from '../../utils/schemas.js';
import * as svc from './notification.service.js';

export const notificationRouter = Router();
notificationRouter.use(requireAuth);

notificationRouter.get(
  '/',
  validate(
    z.object({
      unread: z
        .enum(['1', '0'])
        .optional()
        .transform((v) => v === '1'),
      cursor,
    }),
    'query',
  ),
  json((req) => svc.listNotifications(req.user.accountId, req.valid.query)),
);
notificationRouter.get(
  '/unread-count',
  json((req) => svc.unreadCount(req.user.accountId)),
);
notificationRouter.post(
  '/read-all',
  json((req) => svc.markAllRead(req.user.accountId)),
);
notificationRouter.post(
  '/:notificationId/read',
  validate(idParam('notificationId'), 'params'),
  json((req) => svc.markRead(req.user.accountId, req.valid.params.notificationId)),
);
notificationRouter.delete(
  '/:notificationId',
  validate(idParam('notificationId'), 'params'),
  json((req) => svc.removeNotification(req.user.accountId, req.valid.params.notificationId)),
);
