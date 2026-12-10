import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

type ArtworkFit = {
  scale: number;
  pixelated?: boolean;
  x: number;
  y: number;
  tile?: boolean;
  glassPixels?: ImageData;
  lightMark?: boolean;
};
const MARK_FIT: ArtworkFit = { scale: 0.72, x: 0, y: 0 };
const TILE_FIT: ArtworkFit = { scale: 1, x: 0, y: 0, tile: true };
const SAMPLE_SIZE = 128;

// Only neutral surrounds on automatically discovered artwork are presentation mattes.
// Uploaded images, intentional colors and the stored original are kept intact.
function glassArtwork(pixels: ImageData): Pick<ArtworkFit, 'glassPixels' | 'lightMark'> {
  const { width, height, data } = pixels;
  let dark = 0,
    colored = 0,
    visible = 0,
    whiteRim = 0,
    rim = 0;
  for (let y = 0; y < height; y++) {
    let first = -1,
      last = -1;
    for (let x = 0; x < width; x++) {
      const i = 4 * (y * width + x);
      if (data[i + 3] < 180) continue;
      const hi = Math.max(data[i], data[i + 1], data[i + 2]),
        lo = Math.min(data[i], data[i + 1], data[i + 2]);
      visible++;
      if (hi < 100) dark++;
      if (hi - lo > 32) colored++;
      if (first < 0) first = i;
      last = i;
    }
    if (first >= 0)
      for (const i of [first, last]) {
        rim++;
        if (Math.min(data[i], data[i + 1], data[i + 2]) > 238) whiteRim++;
      }
  }
  if (!visible) return {};
  const monochrome = colored < visible * 0.01;
  if (whiteRim < rim * 0.9 || dark + colored < visible * 0.03)
    return { lightMark: monochrome && dark > visible * 0.9 };
  if (monochrome) {
    for (let i = 0; i < data.length; i += 4) {
      const ink = 1 - Math.min(data[i], data[i + 1], data[i + 2]) / 255;
      data[i + 3] = Math.round(data[i + 3] * ink);
      data[i] = data[i + 1] = data[i + 2] = 248;
    }
  } else {
    // Preserve white enclosed details such as eyes and lettering inside colored marks.
    const visited = new Uint8Array(width * height);
    const queue: number[] = [];
    function visit(pos: number) {
      const i = pos * 4;
      if (visited[pos]) return;
      visited[pos] = 1;
      if (data[i + 3] > 24 && Math.min(data[i], data[i + 1], data[i + 2]) < 238) return;
      data[i + 3] = 0;
      queue.push(pos);
    }
    for (let x = 0; x < width; x++) {
      visit(x);
      visit((height - 1) * width + x);
    }
    for (let y = 0; y < height; y++) {
      visit(y * width);
      visit(y * width + width - 1);
    }
    for (let n = 0; n < queue.length; n++) {
      const pos = queue[n],
        x = pos % width;
      if (x > 0) visit(pos - 1);
      if (x + 1 < width) visit(pos + 1);
      if (pos >= width) visit(pos - width);
      if (pos + width < visited.length) visit(pos + width);
    }
  }
  return { glassPixels: pixels };
}

function measureArtwork(image: HTMLImageElement, glass: boolean): ArtworkFit | undefined {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SAMPLE_SIZE;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context || !image.naturalWidth || !image.naturalHeight) return;
  const ratio = Math.min(SAMPLE_SIZE / image.naturalWidth, SAMPLE_SIZE / image.naturalHeight);
  const width = image.naturalWidth * ratio;
  const height = image.naturalHeight * ratio;
  context.drawImage(image, (SAMPLE_SIZE - width) / 2, (SAMPLE_SIZE - height) / 2, width, height);
  const pixels = context.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
  const presentation = glass ? glassArtwork(pixels) : {};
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
    return { ...TILE_FIT, ...presentation };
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
    ...presentation,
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
  tile = false,
  glass = false,
}: {
  children: ReactNode;
  identity: string;
  normalize: boolean;
  tile?: boolean;
  glass?: boolean;
}) {
  const element = useRef<HTMLSpanElement>(null);
  const [measured, setMeasured] = useState<{ identity: string; fit: ArtworkFit }>();
  useEffect(() => {
    if (tile) return;
    const graphic = element.current?.querySelector('img, svg');
    if (!graphic) return;
    let active = true;
    let objectUrl: string | undefined;
    const measure = (image: HTMLImageElement) => {
      try {
        const fit =
          normalize && Math.max(image.naturalWidth, image.naturalHeight) < 32
            ? { scale: 0.48, x: 0, y: 0, pixelated: true }
            : measureArtwork(image, glass);
        if (active && fit) setMeasured({ identity, fit });
      } catch {
        // Measurement is optional presentation metadata; never replace unreadable artwork.
      }
    };
    let image: HTMLImageElement;
    if (graphic instanceof HTMLImageElement) {
      image = graphic;
    } else {
      // Serialized inline marks need an explicit namespace and current foreground color.
      const clone = graphic.cloneNode(true);
      if (!(clone instanceof SVGElement)) return;
      clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      clone.setAttribute('color', getComputedStyle(graphic).color);
      clone.setAttribute('width', String(SAMPLE_SIZE));
      clone.setAttribute('height', String(SAMPLE_SIZE));
      objectUrl = URL.createObjectURL(
        new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' }),
      );
      image = new Image();
      image.src = objectUrl;
    }
    const onLoad = () => measure(image);
    image.addEventListener('load', onLoad);
    if (image.complete && image.naturalWidth) measure(image);
    return () => {
      active = false;
      image.removeEventListener('load', onLoad);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [identity, tile, glass, normalize]);
  const fit =
    !normalize || tile ? TILE_FIT : measured?.identity === identity ? measured.fit : MARK_FIT;
  const appearance = glass && measured?.identity === identity ? measured.fit : undefined;
  return (
    <span
      data-light-mark={appearance?.lightMark || undefined}
      ref={element}
      className="icon-artwork"
      data-artwork-tile={
        tile || (measured?.identity === identity && measured.fit.tile) || undefined
      }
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
      {appearance?.glassPixels && (
        <canvas
          aria-hidden="true"
          width={SAMPLE_SIZE}
          height={SAMPLE_SIZE}
          ref={(node) => {
            if (node && appearance.glassPixels)
              node.getContext('2d')?.putImageData(appearance.glassPixels, 0, 0);
          }}
        />
      )}
    </span>
  );
}
