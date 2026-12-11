import { useEffect, useRef, useState } from 'react';
import { Sparkles, Trophy, X } from 'lucide-react';

interface CompletionCelebrationProps {
  visible: boolean;
  totalTasks: number;
  currentStreak: number;
  dateLabel: string;
  burstNonce: number;
  onReplay: () => void;
  onDismiss: () => void;
}

interface ConfettiParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  width: number;
  height: number;
  color: string;
  rotation: number;
  vRot: number;
  shape: 'rect' | 'circle' | 'ribbon';
  wobble: number;
  wobbleSpeed: number;
}

const CONFETTI_COLORS = [
  '#059669', // DayGrid Emerald
  '#10B981', // Bright Emerald
  '#2563EB', // DayGrid Cobalt
  '#3B82F6', // Sky Blue
  '#F59E0B', // Celebration Amber
  '#8B5CF6', // Violet Accent
  '#EC4899', // Rose Accent
];

const BURST_DURATION_MS = 3400;

export function CompletionCelebration({
  visible,
  totalTasks,
  currentStreak,
  dateLabel,
  burstNonce,
  onReplay,
  onDismiss,
}: CompletionCelebrationProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [animating, setAnimating] = useState(false);

  useEffect(() => {
    if (burstNonce === 0) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReducedMotion) {
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    setAnimating(true);
    let rafId = 0;
    let cancelled = false;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = window.innerWidth;
    const height = window.innerHeight;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const particleCount = width < 640 ? 95 : 150;
    const particles: ConfettiParticle[] = [];

    // Launch from left, center-top, and right cannons so confetti fills mobile & desktop viewports
    for (let i = 0; i < particleCount; i += 1) {
      const originBucket = i % 3;
      const startX =
        originBucket === 0
          ? width * 0.1
          : originBucket === 1
            ? width * 0.5
            : width * 0.9;
      const startY = originBucket === 1 ? height * 0.14 : height * 0.42;

      const baseAngle =
        originBucket === 0
          ? -Math.PI / 3.2
          : originBucket === 1
            ? -Math.PI / 2
            : (-2.2 * Math.PI) / 3.2;
      const spread = (Math.random() - 0.5) * 1.1;
      const angle = baseAngle + spread;
      const speed = 7 + Math.random() * 10;

      const shapeRoll = Math.random();
      const shape: ConfettiParticle['shape'] =
        shapeRoll < 0.5 ? 'rect' : shapeRoll < 0.8 ? 'ribbon' : 'circle';

      particles.push({
        x: startX + (Math.random() - 0.5) * 28,
        y: startY + (Math.random() - 0.5) * 20,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 1.5,
        size: 5 + Math.random() * 4,
        width: shape === 'ribbon' ? 4 + Math.random() * 3.5 : 7 + Math.random() * 5,
        height: shape === 'ribbon' ? 14 + Math.random() * 7 : 6 + Math.random() * 5,
        color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
        rotation: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 0.25,
        shape,
        wobble: Math.random() * Math.PI * 2,
        wobbleSpeed: 0.08 + Math.random() * 0.1,
      });
    }

    const startMs = performance.now();
    let lastMs = startMs;

    const tick = (now: number) => {
      if (cancelled) return;
      const elapsed = now - startMs;
      const dt = Math.min((now - lastMs) / 16.667, 2.2);
      lastMs = now;

      ctx.clearRect(0, 0, width, height);

      const fadeStart = BURST_DURATION_MS * 0.65;
      const globalAlpha =
        elapsed < fadeStart
          ? 1
          : Math.max(0, 1 - (elapsed - fadeStart) / (BURST_DURATION_MS - fadeStart));

      for (const p of particles) {
        p.vy += 0.25 * dt; // Gravity
        p.vx *= Math.pow(0.986, dt); // Air drag
        p.wobble += p.wobbleSpeed * dt;
        p.x += (p.vx + Math.sin(p.wobble) * 0.85) * dt;
        p.y += p.vy * dt;
        p.rotation += p.vRot * dt;

        if (p.y > height + 36) continue;

        ctx.save();
        ctx.globalAlpha = globalAlpha;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);
        ctx.fillStyle = p.color;

        if (p.shape === 'circle') {
          ctx.beginPath();
          ctx.arc(0, 0, p.size * 0.55, 0, Math.PI * 2);
          ctx.fill();
        } else {
          const tiltScale = 0.45 + 0.55 * Math.abs(Math.cos(p.wobble));
          ctx.scale(1, tiltScale);
          ctx.fillRect(-p.width / 2, -p.height / 2, p.width, p.height);
        }
        ctx.restore();
      }

      if (elapsed < BURST_DURATION_MS) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        ctx.clearRect(0, 0, width, height);
        setAnimating(false);
      }
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      ctx.clearRect(0, 0, width, height);
    };
  }, [burstNonce]);

  return (
    <>
      {/* Always mounted so canvasRef.current is guaranteed ready on the exact frame 100% is reached */}
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className={
          animating
            ? 'fixed inset-0 z-50 pointer-events-none'
            : 'fixed inset-0 z-50 pointer-events-none hidden'
        }
      />

      {visible && (
        <div className="max-w-[1160px] mx-auto px-3 sm:px-6 mb-3 animate-celebration-pop">
          <div
            role="status"
            aria-live="polite"
            className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-2xl border border-emerald-200 dark:border-emerald-800/80 bg-emerald-50/95 dark:bg-emerald-950/40 text-emerald-950 dark:text-emerald-100 shadow-xs transition-colors"
          >
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <span
                className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-emerald-600 dark:bg-emerald-500 text-white shrink-0 shadow-xs"
                aria-hidden="true"
              >
                <Trophy className="w-5 h-5" />
              </span>
              <div className="min-w-0">
                <p className="font-display text-sm sm:text-[15px] font-semibold text-emerald-950 dark:text-emerald-50 leading-snug">
                  Congratulations! 🎉 — 100% Complete
                </p>
                <p className="text-xs text-emerald-800 dark:text-emerald-200/90 font-mono-tabular truncate">
                  All {totalTasks} {totalTasks === 1 ? 'task' : 'tasks'} finished for{' '}
                  {dateLabel}
                  {currentStreak > 0
                    ? ` · ${currentStreak}-day streak active`
                    : ''}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={onReplay}
                className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 dark:bg-emerald-500 dark:hover:bg-emerald-400 text-white dark:text-emerald-950 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Celebrate</span>
              </button>
              <button
                type="button"
                onClick={onDismiss}
                aria-label="Dismiss 100% completion celebration banner"
                className="inline-flex items-center justify-center w-9 h-9 rounded-xl text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
