import type { Shelf } from './types';

export const shelfText = (s: Shelf) =>
  [`Kệ ${s.code}`, s.tier != null && `Tầng ${s.tier}`, s.slot != null && `Ô ${s.slot}`, s.zone].filter(Boolean).join(' · ');
