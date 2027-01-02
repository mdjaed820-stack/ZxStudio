import {
  ChevronLeft,
  ChevronRight,
  Download,
  LayoutGrid,
  Maximize2,
  Minimize2,
  Smartphone,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { downloadPosterSlidePng } from '../lib/posterCanvasExport';
import {
  getNextSlideIndex,
  getPrevSlideIndex,
  POSTER_SLIDES,
  type PosterSlideConfig,
} from '../lib/posterSlides';
import { PosterSlideCard } from './PosterSlideCard';

interface PosterGalleryViewProps {
  onTryLiveDemo: () => void;
  onNotify?: (kind: 'success' | 'error' | 'info', text: string) => void;
}

type GalleryMode = 'grid' | 'stage';

export function PosterGalleryView({ onTryLiveDemo, onNotify }: PosterGalleryViewProps) {
  const [mode, setMode] = useState<GalleryMode>('grid');
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [screenshotCleanView, setScreenshotCleanView] = useState<boolean>(false);
  const [cleanViewScope, setCleanViewScope] = useState<'single' | 'all'>('single');

  const activeSlide = POSTER_SLIDES[activeIndex] ?? POSTER_SLIDES[0];

  useEffect(() => {
    if (!screenshotCleanView) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setScreenshotCleanView(false);
      } else if (e.key === 'ArrowRight' && cleanViewScope === 'single') {
        setActiveIndex((cur) => getNextSlideIndex(cur));
      } else if (e.key === 'ArrowLeft' && cleanViewScope === 'single') {
        setActiveIndex((cur) => getPrevSlideIndex(cur));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [screenshotCleanView, cleanViewScope]);

  const handleDownloadSlide = (slide: PosterSlideConfig) => {
    const ok = downloadPosterSlidePng(slide);
    if (ok) {
      onNotify?.('success', `Downloaded ${slide.shortLabel} (1080×1920 PNG).`);
    }
  };

  const handleDownloadAll = () => {
    POSTER_SLIDES.forEach((slide, idx) => {
      window.setTimeout(() => {
        downloadPosterSlidePng(slide);
      }, idx * 180);
    });
    onNotify?.('success', 'Downloading all 4 promotional posters (1080×1920 PNG).');
  };

  const openCleanView = (scope: 'single' | 'all', index?: number) => {
    if (typeof index === 'number') {
      setActiveIndex(index);
    }
    setCleanViewScope(scope);
    setScreenshotCleanView(true);
  };

  if (screenshotCleanView) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Screenshot Ready Clean View"
        data-testid="poster-clean-view"
        className="fixed inset-0 z-[100] overflow-y-auto bg-[#020308] flex flex-col items-center justify-center p-4 sm:p-8"
      >
        {cleanViewScope === 'single' ? (
          <div className="my-auto flex flex-col items-center gap-6">
            <PosterSlideCard slide={activeSlide} />

            {/* Unobtrusive navigation outside the 9:16 card frame */}
            <div className="flex items-center gap-2 rounded-full border border-white/[0.12] bg-[#090d1a]/90 px-2.5 py-1.5 backdrop-blur-md">
              <button
                type="button"
                onClick={() => setActiveIndex((cur) => getPrevSlideIndex(cur))}
                aria-label="Previous slide"
                className="h-8 w-8 rounded-full text-slate-300 hover:text-white hover:bg-white/[0.08] inline-flex items-center justify-center transition-colors"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              </button>
              {POSTER_SLIDES.map((s, idx) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setActiveIndex(idx)}
                  className={`px-2.5 py-1 rounded-full text-xs font-mono transition-colors ${
                    idx === activeIndex
                      ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/40'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {s.order}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setActiveIndex((cur) => getNextSlideIndex(cur))}
                aria-label="Next slide"
                className="h-8 w-8 rounded-full text-slate-300 hover:text-white hover:bg-white/[0.08] inline-flex items-center justify-center transition-colors"
              >
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        ) : (
          <div className="my-auto grid grid-cols-1 md:grid-cols-2 gap-8 justify-items-center max-w-4xl w-full py-10">
            {POSTER_SLIDES.map((slide) => (
              <PosterSlideCard key={slide.id} slide={slide} />
            ))}
          </div>
        )}

        <button
          type="button"
          onClick={() => setScreenshotCleanView(false)}
          className="fixed top-4 right-4 z-50 h-10 px-4 rounded-xl border border-white/[0.16] bg-[#0a0f1f]/90 hover:bg-[#111831] text-xs font-semibold text-white inline-flex items-center gap-2 backdrop-blur-md transition-colors"
        >
          <Minimize2 className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" />
          <span>Exit Clean View</span>
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Gallery Header & Controls (kept completely outside the 9:16 poster frames) */}
      <section className="awd-surface rounded-2xl p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="space-y-1.5">
          <p className="font-mono text-xs uppercase tracking-[0.14em] text-cyan-300">
            ZxStudio | jahid.one
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white [text-wrap:balance]">
            Vertical Promotional Poster Gallery
          </h1>
          <p className="text-sm text-slate-400 max-w-2xl">
            Four crisp 360×640 (9:16) dark neon tech slides ready for Reels, Stories, Shorts, or 1080×1920 PNG download.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div
            role="group"
            aria-label="Poster layout mode"
            className="inline-flex items-center gap-1 p-1 rounded-xl bg-white/[0.04] border border-white/[0.08]"
          >
            <button
              type="button"
              onClick={() => setMode('grid')}
              aria-pressed={mode === 'grid'}
              className={`h-9 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                mode === 'grid'
                  ? 'awd-btn-primary text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
              <span>All 4 Slides</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('stage')}
              aria-pressed={mode === 'stage'}
              className={`h-9 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                mode === 'stage'
                  ? 'awd-btn-primary text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Focus Stage</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => openCleanView(mode === 'grid' ? 'all' : 'single', activeIndex)}
            className="h-10 px-4 rounded-xl border border-cyan-400/35 bg-cyan-500/12 hover:bg-cyan-500/20 text-xs font-semibold text-cyan-200 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Screenshot Ready</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadAll}
            className="awd-btn-primary h-10 px-4 rounded-xl text-xs font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Download All PNG</span>
          </button>
        </div>
      </section>

      {mode === 'grid' ? (
        <section
          aria-label="All 4 Promotional Slides"
          data-testid="poster-grid"
          className="grid grid-cols-1 md:grid-cols-2 gap-8 justify-items-center max-w-4xl mx-auto"
        >
          {POSTER_SLIDES.map((slide, idx) => (
            <div key={slide.id} className="w-full max-w-[360px] flex flex-col items-center gap-3.5">
              <PosterSlideCard
                slide={slide}
                interactiveCta={slide.id === 'cta'}
                onCtaClick={onTryLiveDemo}
              />

              {/* External Slide Action Bar (strictly outside the poster frame) */}
              <div className="w-full flex items-center justify-between gap-2 px-1">
                <span className="font-mono text-xs text-slate-400">{slide.shortLabel}</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openCleanView('single', idx)}
                    aria-label={`Open clean screenshot view for ${slide.shortLabel}`}
                    className="h-9 px-3 rounded-lg border border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.08] text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                  >
                    <Maximize2 className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" />
                    <span>Clean View</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadSlide(slide)}
                    aria-label={`Download PNG for ${slide.shortLabel}`}
                    className="h-9 px-3 rounded-lg border border-indigo-400/35 bg-indigo-500/15 hover:bg-indigo-500/25 text-xs font-medium text-indigo-200 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>PNG</span>
                  </button>
                </div>
              </div>
            </div>
          ))}
        </section>
      ) : (
        <section
          aria-label="Single Poster Focus Stage"
          data-testid="poster-stage"
          className="flex flex-col items-center gap-6"
        >
          {/* Slide Selector Strip */}
          <div className="flex flex-wrap items-center justify-center gap-2">
            {POSTER_SLIDES.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setActiveIndex(idx)}
                className={`h-9 px-3.5 rounded-xl text-xs font-medium whitespace-nowrap transition-colors border ${
                  idx === activeIndex
                    ? 'border-cyan-400/50 bg-cyan-500/15 text-cyan-200'
                    : 'border-white/[0.08] bg-white/[0.03] text-slate-400 hover:text-white'
                }`}
              >
                {s.shortLabel}
              </button>
            ))}
          </div>

          <div className="flex items-center justify-center gap-4 sm:gap-6 w-full">
            <button
              type="button"
              onClick={() => setActiveIndex((cur) => getPrevSlideIndex(cur))}
              aria-label="Previous poster slide"
              className="hidden sm:inline-flex h-11 w-11 rounded-xl border border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.09] text-slate-200 items-center justify-center transition-colors shrink-0"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </button>

            <PosterSlideCard
              slide={activeSlide}
              interactiveCta={activeSlide.id === 'cta'}
              onCtaClick={onTryLiveDemo}
            />

            <button
              type="button"
              onClick={() => setActiveIndex((cur) => getNextSlideIndex(cur))}
              aria-label="Next poster slide"
              className="hidden sm:inline-flex h-11 w-11 rounded-xl border border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.09] text-slate-200 items-center justify-center transition-colors shrink-0"
            >
              <ChevronRight className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => openCleanView('single', activeIndex)}
              className="h-10 px-4 rounded-xl border border-cyan-400/35 bg-cyan-500/12 hover:bg-cyan-500/20 text-xs font-semibold text-cyan-200 inline-flex items-center gap-1.5"
            >
              <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Clean Fullscreen</span>
            </button>
            <button
              type="button"
              onClick={() => handleDownloadSlide(activeSlide)}
              className="awd-btn-primary h-10 px-4 rounded-xl text-xs font-semibold text-white inline-flex items-center gap-1.5"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Download {activeSlide.shortLabel} (PNG)</span>
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
