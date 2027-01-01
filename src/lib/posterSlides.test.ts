import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getNextSlideIndex,
  getPosterDownloadFilename,
  getPosterSlideById,
  getPrevSlideIndex,
  POSTER_EXPORT_SCALE,
  POSTER_HEIGHT,
  POSTER_SLIDES,
  POSTER_WIDTH,
} from './posterSlides';

describe('posterSlides', () => {
  it('defines crisp 9:16 mobile dimensions and 3x export scale', () => {
    assert.equal(POSTER_WIDTH, 360);
    assert.equal(POSTER_HEIGHT, 640);
    assert.equal(POSTER_WIDTH * 16, POSTER_HEIGHT * 9);
    assert.equal(POSTER_WIDTH * POSTER_EXPORT_SCALE, 1080);
    assert.equal(POSTER_HEIGHT * POSTER_EXPORT_SCALE, 1920);
  });

  it('includes all 4 slides with required ZxStudio copy and badges', () => {
    assert.equal(POSTER_SLIDES.length, 4);

    const hook = getPosterSlideById('hook');
    assert.equal(hook.headline, 'Launch a Website, Shop or TG Bot in 2 Minutes ⚡');
    assert.equal(hook.subtext, 'No Coding • No Server Setup');
    assert.equal(hook.brandBadge, 'ZxStudio | jahid.one');

    const catalog = getPosterSlideById('catalog');
    assert.equal(catalog.products?.length, 3);
    assert.deepEqual(
      catalog.products?.map((p) => p.title),
      [
        'Topup Buzz (Gaming Store)',
        'TeleSync Cloud (TG Auto-Post)',
        'Tele Shop (E-commerce Bot)',
      ]
    );
    assert.ok(catalog.products?.every((p) => p.badge === 'Live Demo Available'));

    const tech = getPosterSlideById('tech');
    assert.equal(tech.headline, '100% Automated Cloud Setup');
    assert.deepEqual(
      tech.techBadges?.map((b) => b.label),
      [
        'Free *.jahid.host Domain',
        'Auto SSL & Dedicated D1',
        'Custom Domain Ready',
      ]
    );

    const cta = getPosterSlideById('cta');
    assert.equal(cta.headline, 'Ready to Launch Your Business?');
    assert.equal(cta.ctaButtonText, 'Try Live Demo at jahid.one');
    assert.equal(cta.footerText, 'Powered by ZxStudio');
  });

  it('cycles slide indexes forward and backward cleanly', () => {
    assert.equal(getNextSlideIndex(0), 1);
    assert.equal(getNextSlideIndex(3), 0);
    assert.equal(getPrevSlideIndex(0), 3);
    assert.equal(getPrevSlideIndex(2), 1);
  });

  it('formats deterministic 1080x1920 PNG filenames', () => {
    assert.equal(getPosterDownloadFilename(POSTER_SLIDES[0]), 'zxstudio-poster-1-hook-1080x1920.png');
    assert.equal(getPosterDownloadFilename(POSTER_SLIDES[3]), 'zxstudio-poster-4-cta-1080x1920.png');
  });
});
