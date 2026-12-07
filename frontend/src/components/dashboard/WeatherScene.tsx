import type { CSSProperties } from 'react';

export type SceneCondition = 'clear' | 'partly' | 'cloudy' | 'fog' | 'drizzle' | 'rain' | 'snow' | 'showers' | 'thunder';

interface Palette {
    sky: string;
}

/** Osmon ranglari: kun/tun va ob-havo turiga qarab. Matn doim oq (kontrast uchun fon yetarlicha to‘q). */
function paletteOf(condition: SceneCondition, isDay: boolean, dark: boolean): Palette {
    const d = isDay;
    // Qorong‘u mavzuda kun osmoni ham to‘qroq: yorqin moviy sahifaning qolgan qismidan ajralib qolmasin.
    if (dark && d) {
        switch (condition) {
            case 'clear':
                return { sky: 'linear-gradient(135deg,#0b2b5c 0%,#13427f 55%,#1b559c 100%)' };
            case 'partly':
                return { sky: 'linear-gradient(135deg,#12305c 0%,#1f4a85 60%,#2c5c98 100%)' };
            case 'cloudy':
                return { sky: 'linear-gradient(135deg,#2a3544 0%,#414f62 100%)' };
            case 'fog':
                return { sky: 'linear-gradient(135deg,#2b3139 0%,#464e58 100%)' };
            case 'drizzle':
            case 'rain':
            case 'showers':
                return { sky: 'linear-gradient(135deg,#1e2836 0%,#33425a 100%)' };
            case 'snow':
                return { sky: 'linear-gradient(135deg,#27384f 0%,#42597a 100%)' };
            case 'thunder':
                return { sky: 'linear-gradient(135deg,#1a1d2e 0%,#363a58 100%)' };
        }
    }
    switch (condition) {
        case 'clear':
            return { sky: d ? 'linear-gradient(135deg,#1766c8 0%,#2f86e6 55%,#4f9cf0 100%)' : 'linear-gradient(135deg,#0a1233 0%,#18255c 55%,#2d3a78 100%)' };
        case 'partly':
            return { sky: d ? 'linear-gradient(135deg,#2670c4 0%,#4388d8 60%,#6a9fd6 100%)' : 'linear-gradient(135deg,#0e1840 0%,#222f66 60%,#3a4880 100%)' };
        case 'cloudy':
            return { sky: d ? 'linear-gradient(135deg,#5f7389 0%,#8194a9 100%)' : 'linear-gradient(135deg,#222a38 0%,#3c4659 100%)' };
        case 'fog':
            return { sky: d ? 'linear-gradient(135deg,#66727f 0%,#8b97a3 100%)' : 'linear-gradient(135deg,#2b323b 0%,#4a535e 100%)' };
        case 'drizzle':
        case 'rain':
        case 'showers':
            return { sky: d ? 'linear-gradient(135deg,#3f5167 0%,#62778f 100%)' : 'linear-gradient(135deg,#171f2b 0%,#2b3748 100%)' };
        case 'snow':
            return { sky: d ? 'linear-gradient(135deg,#5b7898 0%,#8fa7c1 100%)' : 'linear-gradient(135deg,#1f2c44 0%,#394c69 100%)' };
        case 'thunder':
            return { sky: 'linear-gradient(135deg,#1f2236 0%,#3d4263 100%)' };
    }
}

const MOON_OPACITY: Record<SceneCondition, number> = { clear: 1, partly: 1, cloudy: 0.6, fog: 0.4, drizzle: 0.5, rain: 0.45, showers: 0.4, snow: 0.5, thunder: 0.25 };

/** Joylari qo‘lda berilgan (tasodifiy emas): har safar bir xil, SSR/renderda sakramaydi. */
const STARS = [
    { x: '8%', y: '16%', s: 2, d: 0 },
    { x: '22%', y: '70%', s: 1.5, d: 0.8 },
    { x: '36%', y: '24%', s: 2, d: 1.4 },
    { x: '52%', y: '78%', s: 1.5, d: 0.4 },
    { x: '64%', y: '14%', s: 2, d: 1.9 },
    { x: '78%', y: '60%', s: 1.5, d: 1.1 },
    { x: '90%', y: '30%', s: 2, d: 0.6 },
    { x: '44%', y: '48%', s: 1.5, d: 2.2 },
];
const DROPS = Array.from({ length: 56 }, (_, i) => ({ x: `${(i * 37) % 100}%`, delay: ((i * 53) % 90) / 100, dur: 0.75 + ((i * 17) % 30) / 100 }));
const FLAKES = Array.from({ length: 40 }, (_, i) => ({ x: `${(i * 29 + 7) % 100}%`, delay: ((i * 61) % 400) / 100, dur: 3.2 + ((i * 23) % 22) / 10, size: 3 + (i % 3) }));

function Sun({ tall, dim }: { tall: boolean; dim: boolean }) {
    return (
        <div
            className={tall ? 'absolute -top-6 -right-6 size-24 opacity-75 sm:size-28 md:-top-4 md:right-56 md:size-32 md:opacity-100 lg:-top-8 lg:right-72 lg:size-40' : 'absolute -top-5 -right-5 size-28'}
            style={dim ? { filter: 'saturate(0.8) brightness(0.85)' } : undefined}
            aria-hidden="true"
        >
            <svg viewBox="0 0 100 100" className="wx-anim absolute inset-0 size-full" style={{ animation: 'wx-spin 60s linear infinite' }}>
                {Array.from({ length: 12 }, (_, i) => (
                    <rect key={i} x="48.5" y="3" width="3" height="14" rx="1.5" fill="#fff3b0" opacity="0.85" transform={`rotate(${i * 30} 50 50)`} />
                ))}
            </svg>
            <div
                className="wx-anim absolute top-1/2 left-1/2 size-14 -translate-x-1/2 -translate-y-1/2 rounded-full"
                style={{ background: 'radial-gradient(circle at 35% 35%,#fffbe0,#ffd84d 70%)', boxShadow: '0 0 34px 10px rgba(255,224,102,.55)', animation: 'wx-pulse 5s ease-in-out infinite' }}
            />
        </div>
    );
}

const LUNATION = 29.530588853; // sutkada, yangi oydan yangi oygacha
const NEW_MOON_REF = Date.UTC(2000, 0, 6, 18, 14);

/** Oy fazasi: 0 — yangi oy, 0.5 — to‘lin oy, 1 — yana yangi oy. */
function moonPhase(date: Date = new Date()): number {
    const days = (date.getTime() - NEW_MOON_REF) / 86_400_000;
    return ((days % LUNATION) + LUNATION) % LUNATION / LUNATION;
}

/** Yoritilgan qismning SVG yo‘li (shimoliy yarimshar: o‘sayotgan oy o‘ng tomondan yoritiladi). */
function litPath(phase: number, r: number): string {
    const rx = Math.abs(Math.cos(phase * 2 * Math.PI)) * r;
    if (phase < 0.5) {
        // o‘sayotgan: o‘ng tomon yoritilgan
        const crescent = phase < 0.25;
        return `M0,${-r} A${r},${r} 0 0 1 0,${r} A${rx},${r} 0 0 ${crescent ? 0 : 1} 0,${-r} Z`;
    }
    // so‘nayotgan: chap tomon yoritilgan
    const crescent = phase > 0.75;
    return `M0,${-r} A${r},${r} 0 0 0 0,${r} A${rx},${r} 0 0 ${crescent ? 1 : 0} 0,${-r} Z`;
}

/** Oy: sanaga mos haqiqiy fazada, kraterlari va yumshoq nuri bilan. */
function Moon({ tall, opacity = 1, phase }: { tall: boolean; opacity?: number; phase: number }) {
    const r = 20;
    const lit = litPath(phase, r);
    return (
        <svg
            viewBox="-26 -26 52 52"
            aria-hidden="true"
            className={tall ? 'absolute top-3 right-12 size-12 sm:top-4 sm:size-14 md:right-64 md:size-16 lg:top-5 lg:right-80 lg:size-24' : 'absolute top-2 right-5 size-10'}
            style={{ opacity, filter: 'drop-shadow(0 0 12px rgba(244,241,208,.5))' }}
        >
            <defs>
                <radialGradient id="wx-moon-grad" cx="38%" cy="34%" r="75%">
                    <stop offset="0%" stopColor="#fffdf0" />
                    <stop offset="100%" stopColor="#e6dfb4" />
                </radialGradient>
                <clipPath id="wx-moon-clip">
                    <path d={lit} />
                </clipPath>
            </defs>
            <circle r={r} fill="rgba(10,16,44,.55)" stroke="rgba(244,241,208,.14)" strokeWidth="0.6" />
            <path d={lit} fill="url(#wx-moon-grad)" />
            <g clipPath="url(#wx-moon-clip)" fill="rgba(150,140,100,.32)">
                <circle cx="-6" cy="-7" r="4.2" />
                <circle cx="7" cy="-3" r="2.6" />
                <circle cx="-3" cy="8" r="3.4" />
                <circle cx="9" cy="9" r="1.8" />
                <circle cx="-11" cy="2" r="2" />
            </g>
        </svg>
    );
}

function Stars() {
    return (
        <>
            {STARS.map((star, i) => (
                <span
                    key={i}
                    className="wx-anim absolute rounded-full bg-white"
                    style={{ left: star.x, top: star.y, width: star.s, height: star.s, animation: `wx-twinkle 3s ease-in-out ${star.d}s infinite` }}
                />
            ))}
        </>
    );
}

function Cloud({ top, left, w, h, opacity, dur, delay, tint }: { top: string; left: string; w: number; h: number; opacity: number; dur: number; delay: number; tint: string }) {
    const style: CSSProperties = { top, left, width: w, height: h, opacity, background: tint, filter: 'blur(7px)', animation: `wx-drift ${dur}s ease-in-out ${delay}s infinite alternate` };
    return <span className="wx-anim absolute rounded-full" style={style} />;
}

function Rain({ heavy, tall }: { heavy: boolean; tall: boolean }) {
    return (
        <>
            {DROPS.slice(0, tall ? (heavy ? 56 : 36) : heavy ? 16 : 10).map((drop, i) => (
                <span
                    key={i}
                    className="wx-anim absolute top-0 h-3 w-px rounded-full"
                    style={{ left: drop.x, background: 'linear-gradient(to bottom,transparent,rgba(190,220,255,.85))', animation: `wx-fall ${drop.dur}s linear ${drop.delay}s infinite` }}
                />
            ))}
        </>
    );
}

function Snow({ tall }: { tall: boolean }) {
    return (
        <>
            {FLAKES.slice(0, tall ? 40 : 14).map((flake, i) => (
                <span
                    key={i}
                    className="wx-anim absolute top-0 rounded-full bg-white"
                    style={{ left: flake.x, width: flake.size, height: flake.size, animation: `wx-snow ${flake.dur}s linear ${flake.delay}s infinite` }}
                />
            ))}
        </>
    );
}

/** Bosh sahifadagi soat/ob-havo kartochkasining orqa fon sahnasi: quyosh, oy, bulut, yomg‘ir, qor va h.k. */
export function WeatherScene({ condition, isDay, tall = false, dark = false }: { condition: SceneCondition; isDay: boolean; tall?: boolean; dark?: boolean }) {
    const { sky } = paletteOf(condition, isDay, dark);
    const dim = dark && isDay;
    const phase = moonPhase();
    const cloudTint = isDay ? (dim ? 'rgba(225,235,250,.5)' : 'rgba(255,255,255,.9)') : 'rgba(170,180,210,.55)';
    const greyTint = isDay ? (dim ? 'rgba(200,212,230,.35)' : 'rgba(235,240,246,.75)') : 'rgba(150,160,185,.4)';
    return (
        <div className="pointer-events-none absolute inset-0 overflow-hidden" style={{ background: sky, '--wx-fall': tall ? '260px' : '90px' } as CSSProperties} aria-hidden="true">
            {/* Kun: quyosh faqat ochiq va qisman bulutli kunda. Tun: yulduzlar va oy (bulut ortida ham ko‘rinadi). */}
            {isDay && (condition === 'clear' || condition === 'partly') && <Sun tall={tall} dim={dim} />}
            {!isDay && (
                <>
                    {(condition === 'clear' || condition === 'partly' || condition === 'cloudy') && <Stars />}
                    <Moon tall={tall} phase={phase} opacity={MOON_OPACITY[condition]} />
                </>
            )}
            {condition === 'partly' && (
                <>
                    <Cloud top="46%" left="66%" w={96} h={30} opacity={0.9} dur={14} delay={0} tint={cloudTint} />
                    <Cloud top="6%" left="74%" w={70} h={24} opacity={0.75} dur={19} delay={-5} tint={cloudTint} />
                </>
            )}
            {(condition === 'cloudy' || condition === 'drizzle' || condition === 'rain' || condition === 'showers' || condition === 'thunder' || condition === 'snow') && (
                <>
                    <Cloud top="-8%" left="8%" w={150} h={46} opacity={0.9} dur={20} delay={0} tint={greyTint} />
                    <Cloud top="2%" left="52%" w={170} h={50} opacity={0.85} dur={25} delay={-8} tint={greyTint} />
                    {condition === 'cloudy' && <Cloud top="46%" left="30%" w={120} h={36} opacity={0.6} dur={17} delay={-3} tint={greyTint} />}
                </>
            )}
            {(condition === 'drizzle' || condition === 'rain') && <Rain heavy={false} tall={tall} />}
            {(condition === 'showers' || condition === 'thunder') && <Rain heavy tall={tall} />}
            {condition === 'snow' && <Snow tall={tall} />}
            {/* Chaqnash yumshoq va xira (ko‘zni qamashtirmaydi, tez yonib-o‘chmaydi) */}
            {condition === 'thunder' && <span className="wx-anim absolute inset-0" style={{ background: 'rgba(196,205,255,.9)', animation: 'wx-flash 8s ease-in-out infinite' }} />}
            {condition === 'fog' && (
                <>
                    <span className="wx-anim absolute top-[18%] -left-[10%] h-6 w-[120%] rounded-full bg-white/40 blur-md" style={{ animation: 'wx-fog 9s ease-in-out infinite alternate' }} />
                    <span className="wx-anim absolute top-[58%] -left-[10%] h-7 w-[120%] rounded-full bg-white/35 blur-md" style={{ animation: 'wx-fog 12s ease-in-out -4s infinite alternate' }} />
                </>
            )}
        </div>
    );
}
