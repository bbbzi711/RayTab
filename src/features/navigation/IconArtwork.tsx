import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

type ArtworkFit = {
  scale: number;
  pixelated?: boolean;
  x: number;
  y: number;
  tile?: boolean;
};
const MARK_FIT: ArtworkFit = { scale: 0.72, x: 0, y: 0 };
const TILE_FIT: ArtworkFit = { scale: 1, x: 0, y: 0, tile: true };
const SAMPLE_SIZE = 128;

function measureArtwork(image: HTMLImageElement): ArtworkFit | undefined {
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
  const alpha = (x: number, y: number) => data[(y * SAMPLE_SIZE + x) * 4 + 3];
  // Rounded app tiles keep their own backgrounds and fill the frame; do not double-pad them.
  if (
    [0.12, 0.5, 0.88].every((x) =>
      [0.12, 0.5, 0.88].every(
        (y) => alpha(Math.floor(x * SAMPLE_SIZE), Math.floor(y * SAMPLE_SIZE)) > 240,
      ),
    )
  )
    return TILE_FIT;
  let left = SAMPLE_SIZE;
  let top = SAMPLE_SIZE;
  let right = -1;
  let bottom = -1;
  let coverage = 0;
  for (let y = 0; y < SAMPLE_SIZE; y++) {
    for (let x = 0; x < SAMPLE_SIZE; x++) {
      const opacity = alpha(x, y);
      if (opacity <= 24) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
      coverage += opacity / 255;
    }
  }
  if (!coverage) return;
  // Balance visual weight: let already-framed badges/squircles fill cleanly without clunky double borders,
  // while keeping free-standing brand marks harmoniously padded (~11-12% breathing room).
  const boxW = right - left + 1;
  const boxH = bottom - top + 1;
  const extent = Math.max(boxW, boxH) / SAMPLE_SIZE;
  const fillDensity = coverage / (boxW * boxH);
  const aspectRatio = Math.max(boxW, boxH) / Math.min(boxW, boxH);
  const isFramedBadge = extent >= 0.72 && aspectRatio <= 1.18 && fillDensity >= 0.68;
  const scale = isFramedBadge
    ? Math.min(1.15, 0.92 / extent)
    : Math.min(4, 0.78 / extent, Math.sqrt((0.52 * SAMPLE_SIZE ** 2) / coverage));
  return {
    ...(isFramedBadge && extent >= 0.84 ? { tile: true } : {}),
    scale,
    x: (0.5 - (left + right + 1) / (2 * SAMPLE_SIZE)) * scale,
    y: (0.5 - (top + bottom + 1) / (2 * SAMPLE_SIZE)) * scale,
  };
}

/** Measure a small raster preview; the displayed and saved artwork stays in its original format. */
export function IconArtwork({
  children,
  identity,
  normalize,
}: {
  children: ReactNode;
  identity: string;
  normalize: boolean;
}) {
  const element = useRef<HTMLSpanElement>(null);
  const [measured, setMeasured] = useState<{ identity: string; fit: ArtworkFit }>();
  useEffect(() => {
    const image = element.current?.querySelector('img');
    if (!image) return;
    const measure = () => {
      try {
        const fit =
          normalize && Math.max(image.naturalWidth, image.naturalHeight) < 32
            ? { scale: 0.48, x: 0, y: 0, pixelated: true }
            : measureArtwork(image);
        if (fit) setMeasured({ identity, fit });
      } catch {
        // Measurement is optional presentation metadata; never replace unreadable artwork.
      }
    };
    image.addEventListener('load', measure);
    if (image.complete && image.naturalWidth) measure();
    return () => image.removeEventListener('load', measure);
  }, [identity, normalize]);
  const currentFit = measured?.identity === identity ? measured.fit : undefined;
  const fit = normalize ? (currentFit ?? MARK_FIT) : TILE_FIT;
  return (
    <span
      ref={element}
      className="icon-artwork"
      data-artwork-tile={currentFit?.tile || undefined}
      style={
        {
          imageRendering: fit.pixelated ? 'pixelated' : undefined,
          '--artwork-scale': fit.scale,
          '--artwork-x': `${fit.x * 100}%`,
          '--artwork-y': `${fit.y * 100}%`,
        } as CSSProperties
      }
    >
      {children}
    </span>
  );
}
