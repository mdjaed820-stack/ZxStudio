import {
  ArrowRight,
  Bot,
  Check,
  Database,
  Globe,
  Layers,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Zap,
} from 'lucide-react';
import type { PosterSlideConfig } from '../lib/posterSlides';

interface PosterSlideCardProps {
  slide: PosterSlideConfig;
  interactiveCta?: boolean;
  onCtaClick?: () => void;
}

const PRODUCT_CARD_STYLES = {
  cyan: {
    border: 'border-cyan-400/40 shadow-[0_0_24px_-10px_rgba(34,211,238,0.45)]',
    badge: 'border-cyan-400/45 bg-cyan-500/15 text-cyan-200',
    iconBg: 'bg-cyan-500/15 border-cyan-400/35 text-cyan-300',
  },
  violet: {
    border: 'border-violet-400/40 shadow-[0_0_24px_-10px_rgba(167,139,250,0.45)]',
    badge: 'border-violet-400/45 bg-violet-500/15 text-violet-200',
    iconBg: 'bg-violet-500/15 border-violet-400/35 text-violet-300',
  },
  emerald: {
    border: 'border-emerald-400/40 shadow-[0_0_24px_-10px_rgba(52,211,153,0.42)]',
    badge: 'border-emerald-400/45 bg-emerald-500/15 text-emerald-200',
    iconBg: 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300',
  },
} as const;

const TECH_BADGE_STYLES = {
  cyan: {
    border: 'border-cyan-400/40 shadow-[0_0_22px_-10px_rgba(34,211,238,0.42)]',
    iconBox: 'bg-cyan-500/15 border-cyan-400/40 text-cyan-300',
  },
  indigo: {
    border: 'border-indigo-400/40 shadow-[0_0_22px_-10px_rgba(129,140,248,0.42)]',
    iconBox: 'bg-indigo-500/15 border-indigo-400/40 text-indigo-300',
  },
  emerald: {
    border: 'border-emerald-400/40 shadow-[0_0_22px_-10px_rgba(52,211,153,0.42)]',
    iconBox: 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300',
  },
} as const;

export function PosterSlideCard({
  slide,
  interactiveCta = false,
  onCtaClick,
}: PosterSlideCardProps) {
  return (
    <article
      data-testid={`poster-slide-${slide.id}`}
      aria-label={`Promotional slide ${slide.order}: ${slide.headline}`}
      className="zx-poster-frame relative w-full max-w-[360px] aspect-[9/16] sm:w-[360px] sm:h-[640px] rounded-[24px] overflow-hidden flex flex-col justify-between p-6 text-slate-100 select-none shrink-0"
    >
      {/* Clean geometric background grid & top neon rim — zero UI clutter */}
      <div aria-hidden="true" className="zx-poster-grid pointer-events-none absolute inset-0 opacity-85" />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-0 left-8 right-8 h-[2px] bg-gradient-to-r from-transparent via-cyan-300/90 to-transparent"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-20 -right-16 h-48 w-48 rounded-full bg-cyan-500/15 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-24 -left-16 h-52 w-52 rounded-full bg-violet-600/18 blur-3xl"
      />

      {/* Top Brand Badge */}
      <div className="relative z-10 flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 rounded-full border border-cyan-400/40 bg-[#0b1224]/90 px-3.5 py-1.5 font-mono text-[11px] font-semibold tracking-wide text-cyan-100 shadow-[0_0_18px_-6px_rgba(34,211,238,0.55)]">
          {slide.brandBadge}
        </span>
        <span className="font-mono text-[10px] font-semibold tracking-[0.18em] text-slate-400">
          0{slide.order}
        </span>
      </div>

      {/* Main Slide Body */}
      <div className="relative z-10 flex-1 flex flex-col justify-center py-4">
        {slide.id === 'hook' && (
          <div className="space-y-6">
            <div className="space-y-3">
              <h2 className="font-display text-[29px] leading-[1.15] font-extrabold tracking-tight text-white [text-wrap:balance]">
                {slide.headline}
              </h2>
              {slide.subtext && (
                <p className="text-[14px] font-semibold tracking-wide text-cyan-300">
                  {slide.subtext}
                </p>
              )}
            </div>

            {/* Neon Tech Launch Stack Graphic */}
            <div className="rounded-2xl border border-cyan-400/30 bg-[#0b1020]/92 p-4 space-y-2.5 shadow-[0_0_32px_-12px_rgba(34,211,238,0.4)]">
              <div className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-white/[0.03] px-3.5 py-2.5">
                <div className="flex items-center gap-2.5">
                  <span className="h-8 w-8 rounded-lg border border-cyan-400/35 bg-cyan-500/15 flex items-center justify-center text-cyan-300">
                    <Globe className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div>
                    <div className="text-xs font-bold text-white">Website</div>
                    <div className="text-[10px] text-slate-400">Instant Live Subdomain</div>
                  </div>
                </div>
                <span className="font-mono text-[10px] font-semibold text-cyan-300">2 MIN</span>
              </div>

              <div className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-white/[0.03] px-3.5 py-2.5">
                <div className="flex items-center gap-2.5">
                  <span className="h-8 w-8 rounded-lg border border-violet-400/35 bg-violet-500/15 flex items-center justify-center text-violet-300">
                    <ShoppingBag className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div>
                    <div className="text-xs font-bold text-white">Online Shop</div>
                    <div className="text-[10px] text-slate-400">bKash · Nagad · Crypto</div>
                  </div>
                </div>
                <span className="font-mono text-[10px] font-semibold text-violet-300">READY</span>
              </div>

              <div className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-white/[0.03] px-3.5 py-2.5">
                <div className="flex items-center gap-2.5">
                  <span className="h-8 w-8 rounded-lg border border-emerald-400/35 bg-emerald-500/15 flex items-center justify-center text-emerald-300">
                    <Bot className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div>
                    <div className="text-xs font-bold text-white">Telegram Bot</div>
                    <div className="text-[10px] text-slate-400">Auto Webhook &amp; Admin</div>
                  </div>
                </div>
                <span className="font-mono text-[10px] font-semibold text-emerald-300">AUTO</span>
              </div>
            </div>
          </div>
        )}

        {slide.id === 'catalog' && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <h2 className="font-display text-[22px] leading-[1.18] font-extrabold tracking-tight text-white [text-wrap:balance]">
                {slide.headline}
              </h2>
              {slide.subtext && (
                <p className="text-[12px] text-slate-300">{slide.subtext}</p>
              )}
            </div>

            <div className="space-y-3">
              {(slide.products ?? []).map((product, idx) => {
                const style = PRODUCT_CARD_STYLES[product.accent];
                const Icon = idx === 0 ? Zap : idx === 1 ? Layers : Bot;
                return (
                  <div
                    key={product.id}
                    className={`rounded-2xl border bg-[#0b1122]/94 p-3.5 transition-transform ${style.border}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold ${style.badge}`}
                      >
                        <Sparkles className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                        {product.badge}
                      </span>
                      <span
                        className={`h-7 w-7 rounded-lg border flex items-center justify-center shrink-0 ${style.iconBg}`}
                      >
                        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                    </div>
                    <h3 className="mt-2.5 font-display text-[15px] font-bold text-white leading-snug">
                      {product.title}
                    </h3>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      {product.categoryHint}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {slide.id === 'tech' && (
          <div className="space-y-5">
            <div className="space-y-2">
              <h2 className="font-display text-[26px] leading-[1.16] font-extrabold tracking-tight text-white [text-wrap:balance]">
                {slide.headline}
              </h2>
              {slide.subtext && (
                <p className="text-[12.5px] font-medium text-emerald-300">
                  {slide.subtext}
                </p>
              )}
            </div>

            <div className="space-y-3">
              {(slide.techBadges ?? []).map((item, idx) => {
                const style = TECH_BADGE_STYLES[item.accent];
                const Icon = idx === 0 ? Globe : idx === 1 ? Database : ShieldCheck;
                return (
                  <div
                    key={item.id}
                    className={`rounded-2xl border bg-[#0b1122]/94 p-3.5 flex items-start gap-3 ${style.border}`}
                  >
                    <div
                      className={`h-9 w-9 rounded-xl border flex items-center justify-center shrink-0 mt-0.5 ${style.iconBox}`}
                    >
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                        <span className="font-display text-[14px] font-bold text-white leading-snug">
                          {item.label}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-slate-400 leading-relaxed">
                        {item.detail}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {slide.id === 'cta' && (
          <div className="text-center space-y-7">
            <div className="mx-auto h-14 w-14 rounded-2xl border border-cyan-400/45 bg-gradient-to-br from-cyan-500/20 to-indigo-600/25 flex items-center justify-center text-cyan-200 shadow-[0_0_32px_-8px_rgba(34,211,238,0.6)]">
              <Zap className="h-7 w-7" aria-hidden="true" />
            </div>

            <div className="space-y-3">
              <h2 className="font-display text-[30px] leading-[1.14] font-extrabold tracking-tight text-white [text-wrap:balance]">
                {slide.headline}
              </h2>
              {slide.subtext && (
                <p className="text-[13px] text-slate-300 leading-relaxed max-w-[270px] mx-auto">
                  {slide.subtext}
                </p>
              )}
            </div>

            <div className="pt-2">
              {interactiveCta && onCtaClick ? (
                <button
                  type="button"
                  onClick={onCtaClick}
                  className="zx-poster-cta-glow w-full min-h-[56px] px-5 py-3.5 rounded-2xl border border-cyan-300/60 text-[15px] font-bold text-white inline-flex items-center justify-center gap-2 transition-transform hover:scale-[1.015] active:scale-[0.985]"
                >
                  <span>{slide.ctaButtonText}</span>
                  <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                </button>
              ) : (
                <div className="zx-poster-cta-glow w-full min-h-[56px] px-5 py-3.5 rounded-2xl border border-cyan-300/60 text-[15px] font-bold text-white inline-flex items-center justify-center gap-2">
                  <span>{slide.ctaButtonText}</span>
                  <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Bottom Clean Slide Footer */}
      <div className="relative z-10 pt-3 border-t border-white/[0.08] flex items-center justify-center">
        <span className="font-mono text-[11px] font-semibold tracking-wider text-slate-300">
          {slide.footerText}
        </span>
      </div>
    </article>
  );
}
