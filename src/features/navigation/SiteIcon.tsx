import { useEffect, useState, type CSSProperties } from 'react';
import { IconFrame } from '@/components/ui/icon-frame';
import { useResourceUrl } from '@/storage/useResourceUrl';
import type { Site } from '@/storage/model';
import { cn } from '@/lib/utils';
import { IconArtwork } from './IconArtwork';

type SiteIconSource = Pick<Site, 'title' | 'url' | 'icon' | 'iconBackground'>;

const letterColors = [
  '#446894',
  '#585f93',
  '#715c89',
  '#426c83',
  '#426d5c',
  '#88643d',
  '#89566e',
  '#3d706e',
];

function letterColor(seed: string) {
  let hash = 0;
  for (const char of seed) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  return letterColors[hash % letterColors.length];
}

export function SiteIcon({
  site,
  previewUrl,
  size = 'site',
  interactive = false,
  radius,
}: {
  site: SiteIconSource;
  previewUrl?: string;
  size?: 'site' | 'preview' | 'mini';
  interactive?: boolean;
  radius?: number;
}) {
  const resourceId = 'resourceId' in site.icon ? site.icon.resourceId : undefined;
  const resource = useResourceUrl(previewUrl ? undefined : resourceId);
  const imageUrl = site.icon.source === 'text' ? undefined : (previewUrl ?? resource.url);
  const [failedUrl, setFailedUrl] = useState<string>();
  useEffect(() => setFailedUrl(undefined), [imageUrl]);
  const hasImage = Boolean(imageUrl && failedUrl !== imageUrl);
  const loading = resource.status === 'loading' && !imageUrl;
  const imageFrame = loading || hasImage;
  const normalize = site.icon.source === 'auto' && site.icon.fit !== 'original';
  const identity = `${resourceId && !previewUrl ? 'saved' : 'preview'}/${normalize ? 'auto' : 'original'}/${resourceId ?? previewUrl ?? site.url}`;
  const autoSurface = imageFrame
    ? 'var(--icon-image-surface)'
    : letterColor(site.url || site.title);
  const background = site.iconBackground.mode === 'color' ? site.iconBackground.color : autoSurface;
  const foreground =
    site.iconBackground.mode === 'color' ? readableTextColor(background) : 'var(--letter-ink)';
  return (
    <IconFrame
      data-testid="site-icon"
      size={size}
      image={imageFrame}
      interactive={interactive}
      className={cn(
        'site-icon-frame',
        loading && 'site-icon-frame--loading',
        site.iconBackground.mode !== 'color' &&
          (imageFrame ? 'site-icon-frame--glass' : 'site-icon-frame--letter'),
        site.icon.source === 'text' && 'site-icon-frame--text',
      )}
      style={{
        background,
        color: foreground,
        borderRadius: radius === undefined ? 'var(--site-icon-radius, 24%)' : `${radius}%`,
      }}
    >
      {hasImage && imageUrl ? (
        <IconArtwork
          key={identity}
          identity={identity}
          src={imageUrl}
          normalize={normalize}
          onError={() => setFailedUrl(imageUrl)}
        />
      ) : loading ? null : (
        <span
          className="icon-frame__letter"
          style={
            site.icon.source === 'text'
              ? ({ '--icon-text-length': Array.from(site.icon.text).length } as CSSProperties)
              : undefined
          }
        >
          {site.icon.source === 'text'
            ? site.icon.text
            : (Array.from(site.title.trim())[0]?.toUpperCase() ?? '')}
        </span>
      )}
    </IconFrame>
  );
}

function readableTextColor(color: string) {
  const hex = color.match(/^#([\da-f]{6})$/i)?.[1];
  if (!hex) return '#ffffff';
  const [red, green, blue] = [0, 2, 4].map((index) =>
    Number.parseInt(hex.slice(index, index + 2), 16),
  );
  const [r, g, b] = [red, green, blue].map((value) => {
    const s = value / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return r * 0.2126 + g * 0.7152 + b * 0.0722 > 0.179 ? '#000000' : '#ffffff';
}
