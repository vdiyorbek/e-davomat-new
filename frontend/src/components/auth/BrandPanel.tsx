import { useEffect, useState } from 'react';

import { useUzbekistanGeo } from '@/lib/geo';
import { Brand } from '@/layouts/Brand';

/**
 * Logotipni oq fonsiz ko‘rsatadi: rasm chetidan boshlab oq (yoki och kulrang) fon shaffofga aylantiriladi
 * (flood-fill, ichki oq joylar — masalan, burgut boshi — saqlanadi). Natija soya bilan chiqadi.
 * Rasm allaqachon shaffof bo‘lsa, o‘zgartirilmaydi. `public/logo.png` bo‘lmasa — zaxira timsol.
 */
function useCutout(src: string) {
    const [state, setState] = useState<{ url: string; failed: boolean }>({ url: src, failed: false });
    useEffect(() => {
        let alive = true;
        const img = new Image();
        img.onerror = () => alive && setState({ url: src, failed: true });
        img.onload = () => {
            if (!alive) return;
            try {
                const w = img.naturalWidth;
                const h = img.naturalHeight;
                const canvas = document.createElement('canvas');
                canvas.width = w;
                canvas.height = h;
                const ctx = canvas.getContext('2d', { willReadFrequently: true });
                if (!ctx) return;
                ctx.drawImage(img, 0, 0);
                const data = ctx.getImageData(0, 0, w, h);
                const px = data.data;
                if (px[3] < 250) return; // allaqachon shaffof
                const isBg = (i: number) => px[i] > 226 && px[i + 1] > 226 && px[i + 2] > 226 && px[i + 3] > 200;
                const seen = new Uint8Array(w * h);
                const stack: number[] = [];
                const push = (x: number, y: number) => {
                    const k = y * w + x;
                    if (seen[k]) return;
                    seen[k] = 1;
                    if (isBg(k * 4)) stack.push(k);
                };
                for (let x = 0; x < w; x++) {
                    push(x, 0);
                    push(x, h - 1);
                }
                for (let y = 0; y < h; y++) {
                    push(0, y);
                    push(w - 1, y);
                }
                while (stack.length) {
                    const k = stack.pop() as number;
                    px[k * 4 + 3] = 0;
                    const x = k % w;
                    const y = (k - x) / w;
                    if (x > 0) push(x - 1, y);
                    if (x < w - 1) push(x + 1, y);
                    if (y > 0) push(x, y - 1);
                    if (y < h - 1) push(x, y + 1);
                }
                // Chekka yumshatish: shaffofga tutashgan och piksellar yarim shaffof
                for (let k = 0; k < w * h; k++) {
                    const i = k * 4;
                    if (px[i + 3] === 0) continue;
                    const x = k % w;
                    const y = (k - x) / w;
                    const near = (x > 0 && px[i - 1] === 0) || (x < w - 1 && px[i + 7] === 0) || (y > 0 && px[i - w * 4 + 3] === 0) || (y < h - 1 && px[i + w * 4 + 3] === 0);
                    if (near && px[i] > 190 && px[i + 1] > 190 && px[i + 2] > 190) px[i + 3] = 110;
                }
                ctx.putImageData(data, 0, 0);
                if (alive) setState({ url: canvas.toDataURL('image/png'), failed: false });
            } catch {
                /* o‘zgartirib bo‘lmadi — asl rasm ko‘rsatiladi */
            }
        };
        img.src = src;
        return () => {
            alive = false;
        };
    }, [src]);
    return state;
}

function LogoMark() {
    const { url, failed } = useCutout('/logo.png');
    if (failed) return <SchoolEmblem className="h-auto w-[min(18rem,42vh)] drop-shadow-[0_12px_40px_rgba(59,130,246,0.35)]" />;
    return <img src={url} alt="ORLAN" className="h-auto w-[min(24rem,52vh)] [filter:drop-shadow(0_18px_28px_rgba(0,0,0,0.55))_drop-shadow(0_0_36px_rgba(96,165,250,0.25))]" />;
}

/** Maktab timsoli (umumiy, shartli): qalqon ichida ochiq kitob, tepada yulduz, atrofida lavr novdalari. */
function SchoolEmblem({ className }: { className?: string }) {
    return (
        <svg viewBox="0 0 240 260" className={className} role="img" aria-label="School emblem">
            <defs>
                <linearGradient id="em-shield" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#3b82f6" />
                    <stop offset="100%" stopColor="#1e3a8a" />
                </linearGradient>
                <linearGradient id="em-gold" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#fde68a" />
                    <stop offset="100%" stopColor="#f59e0b" />
                </linearGradient>
            </defs>
            {/* lavr novdalari */}
            {[-1, 1].map((side) => (
                <g key={side} transform={`translate(120 150) scale(${side} 1)`} fill="url(#em-gold)" opacity="0.95">
                    {Array.from({ length: 9 }, (_, i) => {
                        const t = i / 8;
                        const x = 70 + Math.sin(t * 1.6) * 22 - t * 18;
                        const y = 60 - t * 150;
                        return <ellipse key={i} cx={x} cy={y} rx="6.5" ry="13" transform={`rotate(${28 - t * 60} ${x} ${y})`} />;
                    })}
                </g>
            ))}
            {/* qalqon */}
            <path d="M120 44 L190 66 V134 C190 176 160 204 120 222 C80 204 50 176 50 134 V66 Z" fill="url(#em-shield)" stroke="url(#em-gold)" strokeWidth="5" strokeLinejoin="round" />
            <path d="M120 56 L178 74 V134 C178 168 154 192 120 208 C86 192 62 168 62 134 V74 Z" fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="1.5" />
            {/* ochiq kitob */}
            <g fill="#fff">
                <path d="M120 112 C105 102 84 102 72 108 V160 C86 154 106 154 120 164 Z" />
                <path d="M120 112 C135 102 156 102 168 108 V160 C154 154 134 154 120 164 Z" opacity="0.88" />
            </g>
            <g stroke="#1e3a8a" strokeWidth="2" strokeLinecap="round" opacity="0.45">
                <path d="M82 120 C92 117 104 118 112 123" fill="none" />
                <path d="M82 134 C92 131 104 132 112 137" fill="none" />
                <path d="M158 120 C148 117 136 118 128 123" fill="none" />
                <path d="M158 134 C148 131 136 132 128 137" fill="none" />
            </g>
            {/* yulduz */}
            <path d="M120 20 l5.6 11.4 12.6 1.8 -9.1 8.9 2.1 12.5 -11.2 -5.9 -11.2 5.9 2.1 -12.5 -9.1 -8.9 12.6 -1.8 z" fill="url(#em-gold)" />
        </svg>
    );
}

/** Viloyatlar markazlari: xaritada nafas olayotgan nuqtalar (faqat bezak). */
const PULSE = ['UZ-TK', 'UZ-SA', 'UZ-AN', 'UZ-QR', 'UZ-BU', 'UZ-SU'];

/** O‘zbekiston xaritasi: ingichka chiziqlar, fon san’ati sifatida. */
function MapArt() {
    const { geo } = useUzbekistanGeo();
    if (!geo) return null;
    const [, , width, height] = geo.viewBox;
    return (
        <svg
            viewBox={`0 0 ${width} ${height}`}
            aria-hidden="true"
            className="pointer-events-none absolute right-[-10%] bottom-[-6%] w-[78%] max-w-[40rem] text-white opacity-90"
            preserveAspectRatio="xMaxYMax meet"
        >
            <g fill="rgba(255,255,255,0.035)" stroke="currentColor" strokeOpacity="0.28" strokeWidth="1.1" strokeLinejoin="round">
                {geo.regions.map((region) => (
                    <path key={region.id} d={region.d} />
                ))}
            </g>
            {geo.regions
                .filter((region) => PULSE.includes(region.id))
                .map((region, i) => (
                    <g key={region.id} transform={`translate(${region.centroid[0]} ${region.centroid[1]})`}>
                        <circle r="9" fill="rgb(96 165 250)" opacity="0.25" className="animate-ping motion-reduce:animate-none" style={{ transformBox: 'fill-box', transformOrigin: 'center', animationDelay: `${i * 0.7}s`, animationDuration: '3.2s' }} />
                        <circle r="3.4" fill="rgb(147 197 253)" />
                    </g>
                ))}
        </svg>
    );
}

/** Kirish sahifasining chap paneli: tizim g‘oyasi va imkoniyatlari (to‘q ko‘k, xarita fonida). */
export function BrandPanel() {
    return (
        <section className="relative isolate hidden min-h-0 flex-col justify-between overflow-hidden bg-[#0a1a3a] px-10 py-9 text-white lg:flex xl:px-14 short:py-6">
            <div aria-hidden="true" className="absolute inset-0 -z-20 bg-[radial-gradient(60rem_40rem_at_0%_0%,#16356f_0%,transparent_60%),radial-gradient(50rem_40rem_at_100%_100%,#0f2a5c_0%,transparent_65%)]" />
            <div aria-hidden="true" className="absolute inset-0 -z-10 opacity-[0.07] [background-image:linear-gradient(to_right,white_1px,transparent_1px),linear-gradient(to_bottom,white_1px,transparent_1px)] [background-size:48px_48px] [mask-image:linear-gradient(to_bottom,black,transparent_85%)]" />
            <MapArt />

            <div className="relative [&_p]:text-blue-100/70 [&_p:first-child]:text-white">
                <Brand onDark compact />
            </div>

            <div className="relative grid min-h-0 flex-1 place-items-center py-6">
                <LogoMark />
            </div>

        </section>
    );
}
