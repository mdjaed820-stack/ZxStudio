import {
  getPosterDownloadFilename,
  POSTER_EXPORT_SCALE,
  POSTER_HEIGHT,
  POSTER_WIDTH,
  type PosterSlideConfig,
} from './posterSlides';

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function drawPosterBackdrop(ctx: CanvasRenderingContext2D, slide: PosterSlideConfig) {
  const W = POSTER_WIDTH;
  const H = POSTER_HEIGHT;

  // Deep dark obsidian neon base
  const baseGrad = ctx.createLinearGradient(0, 0, W, H);
  baseGrad.addColorStop(0, '#04060E');
  baseGrad.addColorStop(0.5, '#070B1A');
  baseGrad.addColorStop(1, '#04050C');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, W, H);

  // Subtle ambient neon glows per slide
  const topGlow = ctx.createRadialGradient(
    W * 0.5,
    H * 0.14,
    10,
    W * 0.5,
    H * 0.14,
    240
  );
  if (slide.id === 'hook') {
    topGlow.addColorStop(0, 'rgba(34, 211, 238, 0.24)');
    topGlow.addColorStop(0.5, 'rgba(99, 102, 241, 0.12)');
  } else if (slide.id === 'catalog') {
    topGlow.addColorStop(0, 'rgba(139, 92, 246, 0.24)');
    topGlow.addColorStop(0.5, 'rgba(34, 211, 238, 0.10)');
  } else if (slide.id === 'tech') {
    topGlow.addColorStop(0, 'rgba(16, 185, 129, 0.20)');
    topGlow.addColorStop(0.5, 'rgba(56, 189, 248, 0.12)');
  } else {
    topGlow.addColorStop(0, 'rgba(99, 102, 241, 0.28)');
    topGlow.addColorStop(0.5, 'rgba(34, 211, 238, 0.12)');
  }
  topGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = topGlow;
  ctx.fillRect(0, 0, W, H);

  // Crisp subtle tech grid
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
  ctx.lineWidth = 0.75;
  for (let gx = 0; gx <= W; gx += 30) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, H);
    ctx.stroke();
  }
  for (let gy = 0; gy <= H; gy += 30) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(W, gy);
    ctx.stroke();
  }

  // Top laser accent bar
  const beamGrad = ctx.createLinearGradient(40, 0, W - 40, 0);
  beamGrad.addColorStop(0, 'rgba(34, 211, 238, 0)');
  beamGrad.addColorStop(0.5, 'rgba(56, 189, 248, 0.9)');
  beamGrad.addColorStop(1, 'rgba(168, 85, 247, 0)');
  ctx.fillStyle = beamGrad;
  ctx.fillRect(36, 0, W - 72, 2);
}

function drawBrandBadge(ctx: CanvasRenderingContext2D, text: string, x: number, y: number) {
  ctx.font = '600 11px "JetBrains Mono", ui-monospace, monospace';
  const metrics = ctx.measureText(text);
  const bw = metrics.width + 26;
  const bh = 28;
  drawRoundedRect(ctx, x, y, bw, bh, 999);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = '#E0F2FE';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(text, x + 13, y + bh / 2 + 0.5);
}

export function renderPosterToCanvas(
  slide: PosterSlideConfig,
  canvas: HTMLCanvasElement
): void {
  const scale = POSTER_EXPORT_SCALE;
  canvas.width = POSTER_WIDTH * scale;
  canvas.height = POSTER_HEIGHT * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.scale(scale, scale);

  drawPosterBackdrop(ctx, slide);
  const W = POSTER_WIDTH;
  const H = POSTER_HEIGHT;
  const padX = 28;

  // Brand badge at top
  drawBrandBadge(ctx, slide.brandBadge, padX, 28);

  if (slide.id === 'hook') {
    // Bold Headline
    ctx.font = '800 28px "Plus Jakarta Sans", Inter, system-ui, sans-serif';
    ctx.fillStyle = '#FFFFFF';
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    const lines = wrapTextLines(ctx, slide.headline, W - padX * 2);
    let cy = 96;
    for (const line of lines) {
      ctx.fillText(line, padX, cy);
      cy += 36;
    }

    // Subtext
    if (slide.subtext) {
      ctx.font = '600 13.5px "Plus Jakarta Sans", Inter, system-ui, sans-serif';
      ctx.fillStyle = '#67E8F9';
      ctx.fillText(slide.subtext, padX, cy + 12);
    }

    // Center Neon Visual Architecture Card
    const cardY = cy + 56;
    const cardH = 228;
    drawRoundedRect(ctx, padX, cardY, W - padX * 2, cardH, 18);
    ctx.fillStyle = 'rgba(13, 18, 36, 0.92)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.38)';
    ctx.lineWidth = 1.25;
    ctx.stroke();

    // Mini launch nodes inside card
    const items = [
      { title: 'Website', tag: '2-Min Deploy', color: '#22D3EE' },
      { title: 'Online Shop', tag: 'bKash • Nagad • USDT', color: '#A78BFA' },
      { title: 'Telegram Bot', tag: 'Webhook Auto-Ready', color: '#34D399' },
    ];
    items.forEach((item, idx) => {
      const iy = cardY + 20 + idx * 64;
      drawRoundedRect(ctx, padX + 16, iy, W - padX * 2 - 32, 52, 12);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = item.color;
      ctx.beginPath();
      ctx.arc(padX + 34, iy + 26, 4.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.font = '700 13px "Plus Jakarta Sans", Inter, system-ui, sans-serif';
      ctx.fillStyle = '#F8FAFC';
      ctx.fillText(item.title, padX + 48, iy + 13);

      ctx.font = '500 11px "JetBrains Mono", monospace';
      ctx.fillStyle = '#94A3B8';
      ctx.fillText(item.tag, padX + 48, iy + 30);
    });
  } else if (slide.id === 'catalog') {
    ctx.font = '800 23px "Plus Jakarta Sans", Inter, system-ui, sans-serif';
    ctx.fillStyle = '#FFFFFF';
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    const lines = wrapTextLines(ctx, slide.headline, W - padX * 2);
    let cy = 78;
    for (const line of lines) {
      ctx.fillText(line, padX, cy);
      cy += 30;
    }

    if (slide.subtext) {
      ctx.font = '500 12px "Plus Jakarta Sans", Inter, system-ui, sans-serif';
      ctx.fillStyle = '#94A3B8';
      ctx.fillText(slide.subtext, padX, cy + 6);
    }

    const products = slide.products ?? [];
    const startY = cy + 40;
    products.forEach((product, idx) => {
      const py = startY + idx * 124;
      const borderCol =
        product.accent === 'cyan'
          ? 'rgba(34, 211, 238, 0.45)'
          : product.accent === 'violet'
            ? 'rgba(167, 139, 250, 0.45)'
            : 'rgba(52, 211, 153, 0.45)';
      const badgeCol =
        product.accent === 'cyan'
          ? '#67E8F9'
          : product.accent === 'violet'
            ? '#C4B5FD'
            : '#6EE7B7';

      drawRoundedRect(ctx, padX, py, W - padX * 2, 108, 16);
      ctx.fillStyle = 'rgba(13, 18, 36, 0.94)';
      ctx.fill();
      ctx.strokeStyle = borderCol;
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Badge pill inside mini card
      drawRoundedRect(ctx, padX + 16, py + 16, 134, 22, 6);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
      ctx.fill();
      ctx.strokeStyle = borderCol;
      ctx.lineWidth = 0.8;
      ctx.stroke();

      ctx.font = '600 10px "JetBrains Mono", monospace';
      ctx.fillStyle = badgeCol;
      ctx.textBaseline = 'middle';
      ctx.fillText(product.badge, padX + 24, py + 27);

      ctx.textBaseline = 'top';
      ctx.font = '700 15.5px "Plus Jakarta Sans", Inter, system-ui, sans-serif';
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(product.title, padX + 16, py + 50);

      ctx.font = '500 11.5px "Plus Jakarta Sans", Inter, system-ui, sans-serif';
      ctx.fillStyle = '#94A3B8';
      ctx.fillText(product.categoryHint, padX + 16, py + 76);
    });
  } else if (slide.id === 'tech') {
    ctx.font = '800 26px "Plus Jakarta Sans", Inter, system-ui, sans-serif';
    ctx.fillStyle = '#FFFFFF';
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    const lines = wrapTextLines(ctx, slide.headline, W - padX * 2);
    let cy = 84;
    for (const line of lines) {
      ctx.fillText(line, padX, cy);
      cy += 33;
    }

    if (slide.subtext) {
      ctx.font = '500 12.5px "Plus Jakarta Sans", Inter, system-ui, sans-serif';
      ctx.fillStyle = '#6EE7B7';
      ctx.fillText(slide.subtext, padX, cy + 8);
    }

    const badges = slide.techBadges ?? [];
    const startY = cy + 48;
    badges.forEach((b, idx) => {
      const by = startY + idx * 102;
      const strokeCol =
        b.accent === 'cyan'
          ? 'rgba(34, 211, 238, 0.45)'
          : b.accent === 'indigo'
            ? 'rgba(129, 140, 248, 0.45)'
            : 'rgba(52, 211, 153, 0.45)';
      const dotCol =
        b.accent === 'cyan'
          ? '#22D3EE'
          : b.accent === 'indigo'
            ? '#818CF8'
            : '#34D399';

      drawRoundedRect(ctx, padX, by, W - padX * 2, 86, 16);
      ctx.fillStyle = 'rgba(13, 18, 36, 0.94)';
      ctx.fill();
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.fillStyle = dotCol;
      ctx.beginPath();
      ctx.arc(padX + 24, by + 30, 5, 0, Math.PI * 2);
      ctx.fill();

      ctx.font = '700 15px "Plus Jakarta Sans", Inter, system-ui, sans-serif';
      ctx.fillStyle = '#F8FAFC';
      ctx.fillText(b.label, padX + 40, by + 21);

      ctx.font = '500 11.5px "Plus Jakarta Sans", Inter, system-ui, sans-serif';
      ctx.fillStyle = '#94A3B8';
      ctx.fillText(b.detail, padX + 40, by + 48);
    });
  } else {
    // CTA Slide 4
    ctx.font = '800 30px "Plus Jakarta Sans", Inter, system-ui, sans-serif';
    ctx.fillStyle = '#FFFFFF';
    ctx.textBaseline = 'top';
    ctx.textAlign = 'center';
    const lines = wrapTextLines(ctx, slide.headline, W - padX * 2);
    let cy = 154;
    for (const line of lines) {
      ctx.fillText(line, W / 2, cy);
      cy += 38;
    }

    if (slide.subtext) {
      ctx.font = '500 13px "Plus Jakarta Sans", Inter, system-ui, sans-serif';
      ctx.fillStyle = '#CBD5E1';
      const subLines = wrapTextLines(ctx, slide.subtext, W - padX * 2 - 12);
      let sy = cy + 16;
      for (const sl of subLines) {
        ctx.fillText(sl, W / 2, sy);
        sy += 20;
      }
      cy = sy;
    }

    // Big glowing CTA button
    const btnW = W - padX * 2;
    const btnH = 60;
    const btnY = Math.max(cy + 46, 360);
    drawRoundedRect(ctx, padX, btnY, btnW, btnH, 16);
    const btnGrad = ctx.createLinearGradient(padX, btnY, padX + btnW, btnY + btnH);
    btnGrad.addColorStop(0, '#06B6D4');
    btnGrad.addColorStop(0.5, '#6366F1');
    btnGrad.addColorStop(1, '#7C3AED');
    ctx.fillStyle = btnGrad;
    ctx.fill();
    ctx.strokeStyle = 'rgba(165, 243, 252, 0.7)';
    ctx.lineWidth = 1.25;
    ctx.stroke();

    ctx.font = '700 15px "Plus Jakarta Sans", Inter, system-ui, sans-serif';
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(slide.ctaButtonText ?? 'Try Live Demo at jahid.one', W / 2, btnY + btnH / 2);
  }

  // Crisp slide footer
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.font = '600 11.5px "JetBrains Mono", monospace';
  ctx.fillStyle = '#94A3B8';
  ctx.fillText(slide.footerText, W / 2, H - 34);

  ctx.restore();
}

export function downloadPosterSlidePng(slide: PosterSlideConfig): boolean {
  if (typeof document === 'undefined') return false;
  const canvas = document.createElement('canvas');
  renderPosterToCanvas(slide, canvas);
  const dataUrl = canvas.toDataURL('image/png');
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = getPosterDownloadFilename(slide);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  return true;
}
