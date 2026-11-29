import { z } from 'zod';
import { uuid, bookFormat, zEnum, authorItem, dateSchema, skuSchema, emptyToUndefined } from '../../utils/schemas.js';
import { BUSINESS_STATUS } from '../../constants.js';

export const editionBody = z
  .object({
    isbn: z.preprocess((v) => (typeof v === 'string' && !v.trim() ? undefined : v), z.string().trim().min(10).max(20).optional()),
    sku: emptyToUndefined(skuSchema.optional()),
    workId: uuid.optional(),
    title: z.string().trim().min(1).max(255).optional(),
    subtitle: z.string().trim().max(255).optional(),
    originalTitle: z.string().trim().max(255).optional(),
    description: z.string().max(20000).optional(),
    language: z.string().max(20).optional(),
    authors: z.array(authorItem).default([]),
    categories: z.array(z.string().trim().min(1).max(100)).default([]),
    seriesId: uuid.optional(),
    volumeNo: z.number().int().min(1).optional(),
    ageMin: z.number().int().min(0).max(120).optional(),
    ageMax: z.number().int().min(0).max(120).optional(),
    tags: z.array(z.string().trim().min(1).max(50)).max(20).optional(),
    publisher: z.string().trim().min(1).max(150),
    format: bookFormat,
    listPrice: z.number().int().positive(),
    salePrice: z.number().int().positive().nullable().optional(),
    pageCount: z.number().int().positive().optional(),
    weightGram: z.number().int().positive('Trọng lượng phải là số dương (cần để GHN tính phí)').optional(),
    lengthMm: z.number().int().positive().optional(),
    widthMm: z.number().int().positive().optional(),
    heightMm: z.number().int().positive().optional(),
    coverImageUrl: z.string().url().max(500).optional(),
    publishedYear: z.number().int().min(1400).max(2100).optional(),
    publishedDate: dateSchema.optional(),
    editionNo: z.number().int().min(1).max(999).optional(),
    vatRate: z.number().min(0).max(99.99).optional(),
    translators: z.array(z.string().trim().min(1).max(150)).max(10).optional(),
    businessStatus: zEnum(BUSINESS_STATUS).default('ON_SALE'),
  })
  .refine((d) => d.workId || d.title, { message: 'Cần workId hoặc title để tạo tác phẩm mới' })
  .refine((d) => d.ageMin == null || d.ageMax == null || d.ageMin <= d.ageMax, { message: 'Tuổi tối thiểu không được lớn hơn tuổi tối đa', path: ['ageMin'] })
  .refine((d) => d.weightGram, { message: 'Sách giấy cần trọng lượng (GHN tính phí)', path: ['weightGram'] });
