import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Globe,
  Inbox,
  Radio,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react';

export type MicroBadgeVariant =
  | 'instant'
  | 'popular'
  | 'verified'
  | 'live'
  | 'preview';

interface MicroBadgeProps {
  variant: MicroBadgeVariant;
  label: string;
  className?: string;
}

const BADGE_STYLES: Record<
  MicroBadgeVariant,
  { container: string; icon: typeof Zap }
> = {
  instant: {
    container:
      'border-amber-400/25 bg-amber-500/10 text-amber-200',
    icon: Zap,
  },
  popular: {
    container:
      'border-indigo-400/30 bg-indigo-500/12 text-indigo-200',
    icon: Sparkles,
  },
  verified: {
    container:
      'border-emerald-400/25 bg-emerald-500/10 text-emerald-200',
    icon: ShieldCheck,
  },
  live: {
    container:
      'border-emerald-400/30 bg-emerald-500/12 text-emerald-200',
    icon: Radio,
  },
  preview: {
    container:
      'border-sky-400/25 bg-sky-500/10 text-sky-200',
    icon: Globe,
  },
};

export function MicroBadge({
  variant,
  label,
  className = '',
}: MicroBadgeProps) {
  const style = BADGE_STYLES[variant];
  const Icon = style.icon;

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide whitespace-nowrap ${style.container} ${className}`}
    >
      <Icon className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

interface AnimatedCounterProps {
  value: number;
  suffix?: string;
  format?: (value: number) => string;
  className?: string;
  durationMs?: number;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function AnimatedCounter({
  value,
  suffix = '',
  format,
  className = '',
  durationMs = 520,
}: AnimatedCounterProps) {
  const target = Number.isFinite(value) ? value : 0;
  const [display, setDisplay] = useState<number>(target);
  const previousRef = useRef<number>(target);
  const formatRef = useRef<typeof format>(format);
  formatRef.current = format;

  useEffect(() => {
    const startValue = previousRef.current;
    const endValue = target;

    if (startValue === endValue || prefersReducedMotion() || durationMs <= 0) {
      previousRef.current = endValue;
      setDisplay(endValue);
      return;
    }

    let frameId = 0;
    const startTime = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(elapsed / durationMs, 1);
      // Cubic ease-out for crisp settling without overshoot
      const eased = 1 - Math.pow(1 - progress, 3);
      const nextValue = Math.round(startValue + (endValue - startValue) * eased);

      setDisplay(nextValue);

      if (progress < 1) {
        frameId = window.requestAnimationFrame(step);
      } else {
        previousRef.current = endValue;
        setDisplay(endValue);
      }
    };

    frameId = window.requestAnimationFrame(step);
    return () => {
      window.cancelAnimationFrame(frameId);
      previousRef.current = endValue;
    };
  }, [target, durationMs]);

  const formatted = formatRef.current
    ? formatRef.current(display)
    : display.toLocaleString('en-US');

  return (
    <span className={`tabular-nums ${className}`}>
      {formatted}
      {suffix}
    </span>
  );
}

interface HighlightTextProps {
  text: string;
  query: string;
  className?: string;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function HighlightText({
  text,
  query,
  className = '',
}: HighlightTextProps) {
  const safeText = text ?? '';
  const trimmed = (query ?? '').trim();

  const parts = useMemo(() => {
    if (!trimmed) return null;
    const pattern = new RegExp(`(${escapeRegex(trimmed)})`, 'gi');
    return safeText.split(pattern);
  }, [safeText, trimmed]);

  if (!parts || !trimmed) {
    return <span className={className}>{safeText}</span>;
  }

  const lowerNeedle = trimmed.toLowerCase();

  return (
    <span className={className}>
      {parts.map((part, index) =>
        part.toLowerCase() === lowerNeedle ? (
          <mark
            key={`${index}-${part}`}
            className="rounded bg-indigo-500/30 px-0.5 text-indigo-100"
          >
            {part}
          </mark>
        ) : (
          <span key={`${index}-${part}`}>{part}</span>
        )
      )}
    </span>
  );
}

interface EmptyStateIllustrationProps {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  className?: string;
}

export function EmptyStateIllustration({
  title,
  description,
  actionLabel,
  onAction,
  className = '',
}: EmptyStateIllustrationProps) {
  return (
    <div
      className={`awd-surface rounded-2xl px-6 py-12 text-center flex flex-col items-center justify-center ${className}`}
    >
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-indigo-400/20 bg-indigo-500/10 text-indigo-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]">
        <Inbox className="h-5 w-5" aria-hidden="true" />
      </div>
      <h3 className="text-base sm:text-lg font-semibold text-white">
        {title}
      </h3>
      <p className="mt-1.5 max-w-md text-xs sm:text-sm leading-relaxed text-slate-400">
        {description}
      </p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="awd-btn-primary mt-5 inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold text-white cursor-pointer"
        >
          <span>{actionLabel}</span>
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
