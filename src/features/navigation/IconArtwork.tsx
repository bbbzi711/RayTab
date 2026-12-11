import { useState, type CSSProperties } from 'react';
import { cachedFit, rememberFit, type ArtworkFit } from './artwork-fit-cache';

const ORIGINAL_FIT: ArtworkFit = { scale: 1, x: 0, y: 0 };
const MARK_FIT: ArtworkFit = { scale: 0.72, x: 0, y: 0 };
const TILE_FIT: ArtworkFit = { scale: 1.02, x: 0, y: 0, tile: true };
const SAMPLE_SIZE = 128;

function linearChannel(channel: number) {
  const s = channel / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function measureArtwork(image: HTMLImageElement, normalize: boolean): ArtworkFit | undefined {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SAMPLE_SIZE;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context || !image.naturalWidth || !image.naturalHeight) return;
  const ratio = Math.min(SAMPLE_SIZE / image.naturalWidth, SAMPLE_SIZE / image.naturalHeight);
  const width = image.naturalWidth * ratio;
  const height = image.naturalHeight * ratio;
  context.drawImage(image, (SAMPLE_SIZE - width) / 2, (SAMPLE_SIZE - height) / 2, width, height);
  const pixels = context.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
  const { data } = pixels;
  // Check the whole fitted square, including the outermost corners and every edge pixel.
  let opaqueTile = image.naturalWidth === image.naturalHeight;
  for (let i = 3; opaqueTile && i < data.length; i += 4) opaqueTile = data[i] === 255;
  if (opaqueTile && image.naturalWidth > SAMPLE_SIZE) {
    // Downsampling can skip a single transparent corner or edge pixel in a large PNG.
    const last = image.naturalWidth - 1;
    const positions = [0, Math.floor(last / 2), last];
    context.clearRect(0, 0, 3, 3);
    positions.forEach((x, col) =>
      positions.forEach((y, row) => context.drawImage(image, x, y, 1, 1, col, row, 1, 1)),
    );
    const samples = context.getImageData(0, 0, 3, 3).data;
    opaqueTile = samples.every((channel, i) => i % 4 !== 3 || channel === 255);
  }
  if (opaqueTile) return TILE_FIT;

  let left = SAMPLE_SIZE;
  let top = SAMPLE_SIZE;
  let right = -1;
  let bottom = -1;
  let coverage = 0;
  let luminanceSum = 0;
  let contrastingCoverage = 0;
  for (let y = 0; y < SAMPLE_SIZE; y++) {
    for (let x = 0; x < SAMPLE_SIZE; x++) {
      const offset = (y * SAMPLE_SIZE + x) * 4;
      const opacity = data[offset + 3];
      if (opacity <= 24) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
      const weight = opacity / 255;
      coverage += weight;
      const luminance =
        0.2126 * linearChannel(data[offset]) +
        0.7152 * linearChannel(data[offset + 1]) +
        0.0722 * linearChannel(data[offset + 2]);
      luminanceSum += luminance * weight;
      if (luminance < 0.55) contrastingCoverage += weight;
    }
  }
  if (!coverage) return;
  // Transparent marks that are almost purely white/very pale vanish on the default light surface.
  // Require low contrasting-pixel share so white rounded badges with dark/colored logos stay light.
  const darkSurface =
    luminanceSum / coverage >= 0.72 && contrastingCoverage / coverage < 0.08 ? true : undefined;
  if (!normalize) return darkSurface ? { ...ORIGINAL_FIT, darkSurface } : ORIGINAL_FIT;
  // Balance visual weight: let already-framed badges/squircles fill cleanly without clunky double borders,
  // while keeping free-standing brand marks harmoniously padded (~11-12% breathing room).
  const boxW = right - left + 1;
  const boxH = bottom - top + 1;
  const extent = Math.max(boxW, boxH) / SAMPLE_SIZE;
  const fillDensity = coverage / (boxW * boxH);
  const aspectRatio = Math.max(boxW, boxH) / Math.min(boxW, boxH);
  const isSquareSilhouette = extent >= 0.72 && aspectRatio <= 1.18;
  // Rounded square tiles (fill >= 0.86) fill edge-to-edge; circles (~pi/4 = 0.785) keep balanced margin.
  const isRoundedTile = isSquareSilhouette && fillDensity >= 0.86;
  const isCircularBadge = isSquareSilhouette && fillDensity >= 0.68 && !isRoundedTile;
  const scale = isRoundedTile
    ? Math.min(1.25, 1 / extent)
    : isCircularBadge
      ? Math.min(1.1, 0.82 / extent)
      : Math.min(4, 0.78 / extent, Math.sqrt((0.52 * SAMPLE_SIZE ** 2) / coverage));
  return {
    scale,
    x: (0.5 - (left + right + 1) / (2 * SAMPLE_SIZE)) * scale,
    y: (0.5 - (top + bottom + 1) / (2 * SAMPLE_SIZE)) * scale,
    darkSurface,
  };
}

/** Measure a small raster preview; the displayed and saved artwork stays in its original format. */
export function IconArtwork({
  src,
  identity,
  normalize,
  onError,
}: {
  src: string;
  identity: string;
  normalize: boolean;
  onError: () => void;
}) {
  const [fit, setFit] = useState(() => cachedFit(identity));

  function measure(image: HTMLImageElement) {
    // A restore can replace the blob under an existing ID. Refresh its cached fit on load.
    try {
      const measured = measureArtwork(image, normalize);
      if (measured) {
        rememberFit(identity, measured);
        setFit(measured);
        return;
      }
    } catch {
      // Canvas readback is optional. Reveal the original image even when measurement fails.
    }
    setFit(normalize ? MARK_FIT : ORIGINAL_FIT);
  }

  return (
    <span
      className="icon-artwork"
      data-artwork-pending={fit ? undefined : 'true'}
      data-artwork-tile={fit?.tile ? 'true' : undefined}
      data-artwork-surface={fit?.darkSurface ? 'dark' : undefined}
      style={
        fit &&
        ({
          '--artwork-scale': fit.scale,
          '--artwork-x': `${fit.x * 100}%`,
          '--artwork-y': `${fit.y * 100}%`,
        } as CSSProperties)
      }
    >
      <img
        src={src}
        alt=""
        className="icon-frame__image"
        draggable={false}
        onLoad={(event) => measure(event.currentTarget)}
        onError={onError}
      />
    </span>
  );
}
