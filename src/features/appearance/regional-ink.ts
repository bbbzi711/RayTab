// This page-local sample follows the same center/cover crop and shade as the wallpaper layer.
type Backdrop = { image?: HTMLImageElement; color: string; gradient?: string; overlay: number };
const columns = 128,
  rows = 96;
let canvas: HTMLCanvasElement | undefined;
let backdrop: Backdrop | undefined;
let pixels: ImageData | undefined;
let frame = 0;
let observing = false;

const linear = Array.from({ length: 256 }, (_, i) => {
  const v = i / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});

function pixelLuminance(data: Uint8ClampedArray, x: number, y: number) {
  const i = (y * columns + x) * 4;
  return 0.2126 * linear[data[i]] + 0.7152 * linear[data[i + 1]] + 0.0722 * linear[data[i + 2]];
}

function index(value: number, viewport: number, bins: number) {
  return Math.min(bins - 1, Math.max(0, Math.floor((value / viewport) * bins)));
}

function averageLuminance(data: Uint8ClampedArray, rect: DOMRect) {
  const startX = index(rect.left, innerWidth, columns);
  const endX = index(rect.right, innerWidth, columns);
  const startY = index(rect.top, innerHeight, rows);
  const endY = index(rect.bottom, innerHeight, rows);
  let sum = 0;
  let count = 0;
  for (let y = startY; y <= endY; y++) {
    for (let x = startX; x <= endX; x++) {
      sum += pixelLuminance(data, x, y);
      count++;
    }
  }
  return count ? sum / count : 0;
}

function overallLuminance(data: Uint8ClampedArray) {
  let sum = 0;
  const total = columns * rows;
  for (let i = 0; i < total; i++) {
    const offset = i * 4;
    sum +=
      0.2126 * linear[data[offset]] +
      0.7152 * linear[data[offset + 1]] +
      0.0722 * linear[data[offset + 2]];
  }
  return total ? sum / total : 0;
}

function refreshPixels() {
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.width = columns;
    canvas.height = rows;
  }
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || !backdrop) return;
  const { image, color, gradient, overlay } = backdrop;
  ctx.save();
  ctx.scale(columns / innerWidth, rows / innerHeight);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, innerWidth, innerHeight);
  const stops = gradient?.match(/#[0-9a-f]{6}/gi);
  if (stops && stops.length > 1) {
    const extent = (innerWidth + innerHeight) / 2;
    const fill = ctx.createLinearGradient(0, 0, extent, extent);
    stops.forEach((stop, i) => fill.addColorStop(i / (stops.length - 1), stop));
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, innerWidth, innerHeight);
  } else if (image) {
    const scale = Math.max(innerWidth / image.naturalWidth, innerHeight / image.naturalHeight);
    const w = image.naturalWidth * scale,
      h = image.naturalHeight * scale;
    ctx.drawImage(image, (innerWidth - w) / 2, (innerHeight - h) / 2, w, h);
  }
  ctx.fillStyle = `rgb(0 0 0 / ${overlay})`;
  ctx.fillRect(0, 0, innerWidth, innerHeight);
  ctx.restore();
  pixels = ctx.getImageData(0, 0, columns, rows);
  document.documentElement.dataset.backdropTone =
    overallLuminance(pixels.data) > 0.44 ? 'light' : 'dark';
  schedule();
}

function update() {
  frame = 0;
  if (!pixels) return;
  const data = pixels.data;

  // Keep the entire clock/date/greeting block unified in one ink color.
  const header = document.querySelector<HTMLElement>('.desktop-header section');
  if (header) {
    const rect = header.getBoundingClientRect();
    if (rect.width && rect.height) {
      header.dataset.ink = averageLuminance(data, rect) > 0.44 ? 'dark' : 'light';
    }
  }

  // Group visible site grid cards by visual row so each row stays uniform while adapting across split wallpapers.
  const grid = Array.from(document.querySelectorAll<HTMLElement>('.site-grid')).find(
    (el) => !el.closest('[role="dialog"]'),
  );
  if (grid) {
    const cards = Array.from(
      grid.querySelectorAll<HTMLElement>(':scope > .site-card, :scope > .add-site-card'),
    );
    const rowBuckets = new Map<number, { cards: HTMLElement[]; sum: number; count: number }>();
    let totalSum = 0;
    let totalCount = 0;

    for (const card of cards) {
      const rect = card.getBoundingClientRect();
      if (!rect.width || !rect.height || rect.bottom < 0 || rect.top > innerHeight) continue;
      const footprint = card.querySelector<HTMLElement>('.truncate') ?? card;
      const sampleRect = footprint.getBoundingClientRect();
      const lum = averageLuminance(data, sampleRect.width ? sampleRect : rect);
      const rowKey = Math.round(rect.top / 24);
      const bucket = rowBuckets.get(rowKey) ?? { cards: [], sum: 0, count: 0 };
      bucket.cards.push(card);
      bucket.sum += lum;
      bucket.count++;
      rowBuckets.set(rowKey, bucket);
      totalSum += lum;
      totalCount++;
    }

    for (const bucket of rowBuckets.values()) {
      const ink = bucket.sum / bucket.count > 0.44 ? 'dark' : 'light';
      for (const card of bucket.cards) {
        if (card.dataset.ink !== ink) card.dataset.ink = ink;
      }
    }

    const gridRect = grid.getBoundingClientRect();
    const avg = totalCount
      ? totalSum / totalCount
      : gridRect.width
        ? averageLuminance(data, gridRect)
        : 0;
    grid.dataset.ink = avg > 0.44 ? 'dark' : 'light';
  }
}

function schedule() {
  if (!frame) frame = requestAnimationFrame(update);
}

export function sampleWallpaper(next: Backdrop) {
  backdrop = next;
  document.documentElement.toggleAttribute(
    'data-photo-wallpaper',
    Boolean(next.image && !next.gradient),
  );
  refreshPixels();
  if (observing) return;
  observing = true;
  new MutationObserver(schedule).observe(document.getElementById('root')!, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['class', 'data-sidebar-mode', 'data-theme'],
  });
  window.addEventListener('resize', refreshPixels);
  document.addEventListener('scroll', schedule, true);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', schedule);
  document.addEventListener('transitionend', schedule);
}

export function releaseWallpaperSample() {
  backdrop = undefined;
  pixels = undefined;
  canvas = undefined;
}
