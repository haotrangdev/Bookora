import { Router } from 'express';
import { z } from 'zod';
import { requirePerm, requireStaff } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { json } from '../../utils/http.js';
import { listParams, dateFilter, uuid, idParam, reason, zEnum } from '../../utils/schemas.js';
import { VOUCHER_STATUS, ISSUE_TYPE, ISSUE_REASON } from '../../constants.js';
import * as issue from './stockIssue.service.js';
import * as issueQ from './stockIssue.query.js';
import { byEditionOrIsbn, lineRef, locRef, refMsg } from './inventory.schema.js';

const issueParam = idParam('issueId');
const issueFilters = {
  issueType: zEnum(ISSUE_TYPE).optional(),
  reasonCode: zEnum(ISSUE_REASON).optional(),
  ...dateFilter,
};
const issueListQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: zEnum(VOUCHER_STATUS).optional(),
  editionId: uuid.optional(),
  isbn: z.string().trim().min(10).max(20).optional(),
  sku: z.string().trim().min(1).max(20).optional(),
  createdBy: uuid.optional(),
  ...issueFilters,
  ...listParams,
});
const issueBody = z.object({
  issueType: zEnum(ISSUE_TYPE),
  reasonCode: zEnum(ISSUE_REASON).optional(),
  note: z.string().trim().min(3).max(255).optional(),
  recipient: z.string().trim().min(1).max(150).optional(),
  confirm: z.boolean().default(true),
  lines: z
    .array(z.object({ ...lineRef, ...locRef, quantity: z.number().int().min(1).max(100_000) }).refine(byEditionOrIsbn, refMsg))
    .min(1)
    .max(500),
});

export const stockIssueRouter = Router();
stockIssueRouter.use(requireStaff);
stockIssueRouter.get(
  '/',
  requirePerm('inventory.read'),
  validate(issueListQuery, 'query'),
  json((req) => issueQ.listIssues(req.valid.query)),
);
stockIssueRouter.get(
  '/report',
  requirePerm('inventory.read'),
  validate(z.object({ issueType: issueFilters.issueType, ...dateFilter }), 'query'),
  json((req) => issueQ.issueReport(req.valid.query)),
);
stockIssueRouter.post(
  '/',
  requirePerm('inventory.write'),
  validate(issueBody),
  json((req) => issue.createIssue(req.user, req.valid.body), 201),
);
stockIssueRouter.get(
  '/:issueId',
  requirePerm('inventory.read'),
  validate(issueParam, 'params'),
  json((req) => issueQ.getIssue(req.valid.params.issueId)),
);
stockIssueRouter.post(
  '/:issueId/confirm',
  requirePerm('inventory.write'),
  validate(issueParam, 'params'),
  json((req) => issue.confirmIssue(req.user, req.valid.params.issueId)),
);
stockIssueRouter.post(
  '/:issueId/cancel',
  requirePerm('inventory.write'),
  validate(issueParam, 'params'),
  validate(z.object({ reason: reason.optional() }).default({})),
  json((req) => issue.cancelIssue(req.user, req.valid.params.issueId, req.valid.body.reason)),
);
