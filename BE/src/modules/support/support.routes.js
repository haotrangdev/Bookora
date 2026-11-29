import { Router } from 'express';
import { z } from 'zod';
import { optionalAuth, requireCustomer, requirePerm } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { json } from '../../utils/http.js';
import { listParams, dateFilter, phone, email, idParam } from '../../utils/schemas.js';
import * as svc from './support.service.js';

const createBody = z.object({
  name: z.string().trim().min(1).max(100),
  email,
  phone: phone.optional(),
  orderCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^DH[A-Z0-9]{8}$/, 'Mã đơn không hợp lệ')
    .optional(),
  category: z.enum(['ORDER', 'RETURN', 'PAYMENT', 'OTHER']),
  message: z.string().trim().min(10).max(2000),
});

export const supportRouter = Router();
supportRouter.post(
  '/',
  optionalAuth,
  validate(createBody),
  json((req) => svc.createTicket(req.user, req.valid.body), 201),
);
supportRouter.get(
  '/mine',
  requireCustomer,
  json((req) => svc.listMine(req.user.customerId)),
);

supportRouter.get(
  '/mine/:ticketId/messages',
  requireCustomer,
  validate(idParam('ticketId'), 'params'),
  json((req) => svc.listMyMessages(req.user.customerId, req.valid.params.ticketId)),
);
supportRouter.post(
  '/mine/:ticketId/messages',
  requireCustomer,
  validate(idParam('ticketId'), 'params'),
  validate(z.object({ body: z.string().trim().min(3).max(2000) })),
  json((req) => svc.customerMessage(req.user, req.valid.params.ticketId, req.valid.body.body), 201),
);

export const staffSupportRouter = Router();
staffSupportRouter.use(requirePerm('support.manage'));
staffSupportRouter.get(
  '/',
  validate(
    z.object({
      q: z.string().trim().max(100).optional(),
      status: z.enum(['OPEN', 'IN_PROGRESS', 'CLOSED']).optional(),
      assigneeId: z.string().uuid().optional(),
      overdue: z
        .enum(['1'])
        .optional()
        .transform((v) => v === '1'),
      ...dateFilter,
      ...listParams,
    }),
    'query',
  ),
  json((req) => svc.listTickets(req.valid.query)),
);
staffSupportRouter.post(
  '/:ticketId/reply',
  validate(idParam('ticketId'), 'params'),
  validate(z.object({ reply: z.string().trim().min(3).max(2000), close: z.boolean().default(true) })),
  json((req) => svc.replyTicket(req.user, req.valid.params.ticketId, req.valid.body.reply, req.valid.body.close)),
);
staffSupportRouter.post(
  '/:ticketId/assign',
  validate(idParam('ticketId'), 'params'),
  validate(z.object({ assigneeId: z.string().uuid().nullable() })),
  json((req) => svc.assignTicket(req.user, req.valid.params.ticketId, req.valid.body.assigneeId)),
);
staffSupportRouter.get(
  '/:ticketId/messages',
  validate(idParam('ticketId'), 'params'),
  json((req) => svc.listMessages(req.valid.params.ticketId)),
);
const templateBody = z.object({ title: z.string().trim().min(2).max(100), body: z.string().trim().min(3).max(2000) });
staffSupportRouter.get(
  '/templates',
  json(() => svc.listTemplates()),
);
staffSupportRouter.post(
  '/templates',
  validate(templateBody),
  json((req) => svc.saveTemplate(req.user, req.valid.body), 201),
);
staffSupportRouter.delete(
  '/templates/:templateId',
  validate(idParam('templateId'), 'params'),
  json((req) => svc.deleteTemplate(req.valid.params.templateId)),
);
