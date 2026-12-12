// Logo do Rito desenhado em SVG (o mesmo do favicon.svg), com o martelo solto para bater a cada troca de tela.
import { useEffect, useId, useRef } from 'react';

// o martelo gira em torno da ponta do cabo (a "mão"); o tile afunda um pouco na batida
const BATIDA: Keyframe[] = [
  { transform: 'rotate(0deg)', easing: 'cubic-bezier(.3,0,.2,1)' },
  { transform: 'rotate(12deg)', offset: 0.45, easing: 'cubic-bezier(.45,0,.25,1)' },
  { transform: 'rotate(-4deg)', offset: 0.72, easing: 'cubic-bezier(.2,.7,.3,1)' },
  { transform: 'rotate(0deg)' },
];
const AFUNDA: Keyframe[] = [
  { transform: 'scale(1)' },
  { transform: 'scale(1)', offset: 0.62 },
  { transform: 'scale(0.97)', offset: 0.72, easing: 'cubic-bezier(.2,.7,.3,1)' },
  { transform: 'scale(1)' },
];

export function MarcaRito({ bater, className }: { bater: unknown; className?: string }) {
  const id = useId().replace(/:/g, '');
  const martelo = useRef<SVGGElement>(null);
  const caixa = useRef<SVGSVGElement>(null);
  const primeira = useRef(true);

  useEffect(() => {
    if (primeira.current) { primeira.current = false; return; }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const m = martelo.current?.animate(BATIDA, { duration: 700 });
    const c = caixa.current?.animate(AFUNDA, { duration: 700 });
    return () => { m?.cancel(); c?.cancel(); };
  }, [bater]);

  return (
    <svg ref={caixa} viewBox="0 0 64 64" className={className} role="img" aria-label="Rito" style={{ transformOrigin: '50% 50%' }}>
      <defs>
        <linearGradient id={`rito-${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#2b313b" />
          <stop offset="100%" stopColor="#0f1217" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="14" fill={`url(#rito-${id})`} />
      <g ref={martelo} style={{ transformBox: 'view-box', transformOrigin: '38.8px 49px' }}>
        <rect x="16" y="18" width="24" height="14" rx="4" transform="rotate(-35 28 25)" fill="#e07a5f" />
        <rect x="29" y="29" width="7" height="22" rx="3.5" transform="rotate(-35 32.5 40)" fill="#e07a5f" />
        <circle cx="25" cy="24" r="2.2" fill="#151515" />
        <circle cx="32" cy="19.5" r="2.2" fill="#151515" />
      </g>
    </svg>
  );
}
