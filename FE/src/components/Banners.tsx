import { ReactNode, useCallback, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import useEmblaCarousel from 'embla-carousel-react';
import Autoplay from 'embla-carousel-autoplay';
import { api } from '../api';

type Banner = { bannerId: string; title: string; imageUrl: string; linkUrl: string | null };

const useBanners = (position: 'HOME_HERO' | 'HOME_STRIP') =>
  useQuery({
    queryKey: ['banners', position],
    queryFn: () => api<Banner[]>('/api/content/banners', { params: { position } }),
    staleTime: 60_000,
  }).data ?? [];

function BannerLink({ b, className }: { b: Banner; className: string }) {
  const img = <img src={b.imageUrl} alt={b.title} className="h-full w-full object-cover transition duration-300 hover:scale-[1.03]" />;
  const cls = `block overflow-hidden rounded-2xl bg-stone-100 ${className}`;
  if (!b.linkUrl) return <div className={cls}>{img}</div>;
  return b.linkUrl.startsWith('/') ? (
    <Link to={b.linkUrl} className={cls}>
      {img}
    </Link>
  ) : (
    <a href={b.linkUrl} target="_blank" rel="noreferrer" className={cls}>
      {img}
    </a>
  );
}

function Slider({ items }: { items: Banner[] }) {
  const multi = items.length > 1;
  const [ref, embla] = useEmblaCarousel({ loop: multi }, multi ? [Autoplay({ delay: 4500, stopOnInteraction: false })] : []);
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (!embla) return;
    const sync = () => setIndex(embla.selectedScrollSnap());
    embla.on('select', sync);
    return () => void embla.off('select', sync);
  }, [embla]);
  const go = useCallback((n: number) => embla?.scrollTo(n), [embla]);
  const arrow = 'absolute top-1/2 hidden h-9 w-9 -translate-y-1/2 place-items-center rounded-full bg-white/90 text-lg shadow hover:bg-white md:grid';
  return (
    <div className="group relative">
      <div ref={ref} className="overflow-hidden rounded-2xl">
        <div className="flex">
          {items.map((b) => (
            <div key={b.bannerId} className="min-w-0 flex-[0_0_100%]">
              <BannerLink b={b} className="aspect-[5/2] rounded-none" />
            </div>
          ))}
        </div>
      </div>
      {multi && (
        <>
          <button aria-label="Trước" onClick={() => embla?.scrollPrev()} className={`${arrow} left-2`}>
            ‹
          </button>
          <button aria-label="Sau" onClick={() => embla?.scrollNext()} className={`${arrow} right-2`}>
            ›
          </button>
          <div className="absolute inset-x-0 bottom-2 flex justify-center gap-1.5">
            {items.map((b, i) => (
              <button
                key={b.bannerId}
                aria-label={`Banner ${i + 1}`}
                onClick={() => go(i)}
                className={`h-2 rounded-full transition-all ${i === index ? 'w-5 bg-white' : 'w-2 bg-white/60'}`}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export default function HomeHero({ fallback }: { fallback: ReactNode }) {
  const hero = useBanners('HOME_HERO');
  const strip = useBanners('HOME_STRIP');
  if (!hero.length) return <>{fallback}</>;
  const side = strip.slice(0, 2);
  const tiles = strip.slice(2, 6);
  return (
    <div className="mb-6 space-y-3">
      <div className="grid gap-3 lg:grid-cols-[2fr_1fr]">
        <Slider items={hero} />
        {!!side.length && (
          <div className="hidden grid-rows-2 gap-3 lg:grid">
            {side.map((b) => (
              <BannerLink key={b.bannerId} b={b} className="h-full" />
            ))}
          </div>
        )}
      </div>
      {!!tiles.length && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {tiles.map((b) => (
            <BannerLink key={b.bannerId} b={b} className="aspect-[6/5]" />
          ))}
        </div>
      )}
    </div>
  );
}
