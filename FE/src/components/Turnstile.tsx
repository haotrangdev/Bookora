import { useEffect, useRef } from 'react';

type TurnstileApi = { render: (el: HTMLElement, o: Record<string, unknown>) => string; reset: (id: string) => void; remove: (id: string) => void };
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let loading: Promise<void> | null = null;
const loadScript = () =>
  (loading ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Không tải được Turnstile'));
    document.head.appendChild(s);
  }));

export default function Turnstile({ siteKey, onToken, resetKey = 0 }: { siteKey?: string | null; onToken: (t: string | null) => void; resetKey?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const cb = useRef(onToken);
  useEffect(() => {
    cb.current = onToken;
  });

  useEffect(() => {
    if (!siteKey || !box.current) return;
    let id: string | undefined;
    let dead = false;
    cb.current(null);
    loadScript()
      .then(() => {
        if (dead || !box.current || !window.turnstile) return;
        id = window.turnstile.render(box.current, {
          sitekey: siteKey,
          callback: (t: string) => cb.current(t),
          'expired-callback': () => cb.current(null),
          'error-callback': () => cb.current(null),
        });
      })
      .catch(() => cb.current(null));
    return () => {
      dead = true;
      if (id) window.turnstile?.remove(id);
    };
  }, [siteKey, resetKey]);

  return siteKey ? <div ref={box} /> : null;
}
