export type PosterSlideId = 'hook' | 'catalog' | 'tech' | 'cta';

export interface PosterCatalogProduct {
  id: string;
  title: string;
  badge: string;
  accent: 'cyan' | 'violet' | 'emerald';
  categoryHint: string;
}

export interface PosterTechBadge {
  id: string;
  label: string;
  detail: string;
  accent: 'cyan' | 'indigo' | 'emerald';
}

export interface PosterSlideConfig {
  id: PosterSlideId;
  order: 1 | 2 | 3 | 4;
  shortLabel: string;
  brandBadge: string;
  headline: string;
  subtext?: string;
  products?: PosterCatalogProduct[];
  techBadges?: PosterTechBadge[];
  ctaButtonText?: string;
  footerText: string;
}

export const POSTER_WIDTH = 360;
export const POSTER_HEIGHT = 640;
export const POSTER_EXPORT_SCALE = 3; // 1080x1920 crisp 9:16 PNG export

export const POSTER_SLIDES: readonly PosterSlideConfig[] = [
  {
    id: 'hook',
    order: 1,
    shortLabel: 'Slide 1 · Hook',
    brandBadge: 'ZxStudio | jahid.one',
    headline: 'Launch a Website, Shop or TG Bot in 2 Minutes ⚡',
    subtext: 'No Coding • No Server Setup',
    footerText: 'jahid.one',
  },
  {
    id: 'catalog',
    order: 2,
    shortLabel: 'Slide 2 · Catalog',
    brandBadge: 'ZxStudio | jahid.one',
    headline: 'Ready-to-Launch Storefronts & Bots',
    subtext: 'Pick a proven template and test live in seconds',
    products: [
      {
        id: 'topup-buzz',
        title: 'Topup Buzz (Gaming Store)',
        badge: 'Live Demo Available',
        accent: 'cyan',
        categoryHint: 'Instant Top-up & Order Tracking',
      },
      {
        id: 'telesync-cloud',
        title: 'TeleSync Cloud (TG Auto-Post)',
        badge: 'Live Demo Available',
        accent: 'violet',
        categoryHint: 'Automated Channel Scheduling',
      },
      {
        id: 'tele-shop',
        title: 'Tele Shop (E-commerce Bot)',
        badge: 'Live Demo Available',
        accent: 'emerald',
        categoryHint: 'Telegram Mini App & Web Shop',
      },
    ],
    footerText: 'jahid.one',
  },
  {
    id: 'tech',
    order: 3,
    shortLabel: 'Slide 3 · Cloud Tech',
    brandBadge: 'ZxStudio | jahid.one',
    headline: '100% Automated Cloud Setup',
    subtext: 'Edge provisioning engineered for zero downtime',
    techBadges: [
      {
        id: 'free-subdomain',
        label: 'Free *.jahid.host Domain',
        detail: 'Instant live address provisioned automatically',
        accent: 'cyan',
      },
      {
        id: 'auto-ssl-d1',
        label: 'Auto SSL & Dedicated D1',
        detail: 'Isolated database + HTTPS edge certificates',
        accent: 'indigo',
      },
      {
        id: 'custom-domain',
        label: 'Custom Domain Ready',
        detail: 'Connect your own brand domain anytime',
        accent: 'emerald',
      },
    ],
    footerText: 'jahid.one',
  },
  {
    id: 'cta',
    order: 4,
    shortLabel: 'Slide 4 · Launch CTA',
    brandBadge: 'ZxStudio | jahid.one',
    headline: 'Ready to Launch Your Business?',
    subtext: 'Go live today in under 2 minutes — zero coding needed',
    ctaButtonText: 'Try Live Demo at jahid.one',
    footerText: 'Powered by ZxStudio',
  },
] as const;

export function getPosterSlideById(id: PosterSlideId): PosterSlideConfig {
  return POSTER_SLIDES.find((slide) => slide.id === id) ?? POSTER_SLIDES[0];
}

export function getNextSlideIndex(currentIndex: number, total = POSTER_SLIDES.length): number {
  if (total <= 0) return 0;
  return (Math.max(0, currentIndex) + 1) % total;
}

export function getPrevSlideIndex(currentIndex: number, total = POSTER_SLIDES.length): number {
  if (total <= 0) return 0;
  return (Math.max(0, currentIndex) - 1 + total) % total;
}

export function getPosterDownloadFilename(slide: PosterSlideConfig): string {
  return `zxstudio-poster-${slide.order}-${slide.id}-1080x1920.png`;
}
