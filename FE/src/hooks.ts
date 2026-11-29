import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, qs, token } from './api';
import type { BookItem, Bundle, Cart, Facets, Me, Paged, RunningPromotion } from './types';

export const useMe = () =>
  useQuery({
    queryKey: ['me'],
    queryFn: () => api<Me>('/api/auth/me'),
    enabled: !!token.get(),
  });
export const useConfig = () =>
  useQuery({
    queryKey: ['config'],
    queryFn: () =>
      api<{
        googleClientId?: string | null;
        guest?: { phoneOtpRequired: boolean; turnstileSiteKey: string | null };
      }>('/api/auth/config'),
    staleTime: Infinity,
  });
export const useCart = () => useQuery({ queryKey: ['cart'], queryFn: () => api<Cart>('/api/cart') });

export const useBooks = (params: Record<string, string | undefined>) => {
  const q = qs(params);
  return useQuery({
    queryKey: ['books', q],
    queryFn: () => api<Paged<BookItem>>(`/api/books?${q}`),
  });
};

export const useFacets = (params: Record<string, string | undefined>) => {
  const { page: _page, sort: _sort, ...rest } = params;
  const q = qs(rest);
  return useQuery({ queryKey: ['facets', q], queryFn: () => api<Facets>(`/api/books/facets?${q}`), placeholderData: (prev) => prev });
};

export function useAddToCart() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { editionId: string; quantity?: number }) => api('/api/cart/items', { method: 'POST', body: { quantity: 1, ...v } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['cart'] }),
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return () => {
    token.set(null);
    qc.clear();
  };
}

export const useBundles = (workId?: string) =>
  useQuery({ queryKey: ['bundles', workId ?? ''], queryFn: () => api<Bundle[]>(`/api/bundles${workId ? `?workId=${workId}` : ''}`) });

export const useRunningPromotions = () =>
  useQuery({ queryKey: ['promotions-running'], queryFn: () => api<RunningPromotion[]>('/api/promotions/running'), staleTime: 60_000 });
