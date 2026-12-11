import { normalizeUrl, type SiteIconBackground } from '@/storage/model';
import { extractLargestIcoPng, imageDimensions, validateImageFile } from '@/lib/images';
import { validateSvgImage } from '@/lib/svg';
import { Parser } from 'htmlparser2';

export type SiteMetadata = {
  title: string;
  iconUrl?: string;
  iconUrls?: string[];
  touchIconUrls?: string[];
};

type IconCandidate = {
  image: Blob;
  url: string;
  score: number;
  size: number;
  highQuality: boolean;
};
const compareIcons = (a: IconCandidate, b: IconCandidate) =>
  Number(b.highQuality) - Number(a.highQuality) || b.score - a.score;

async function inspectIcon(image: Blob, url: string): Promise<IconCandidate | undefined> {
  const { width, height } = await imageDimensions(image);
  const size = Math.min(width, height);
  const ratio = Math.max(width, height) / size;
  const vector = image.type === 'image/svg+xml';
  // Prefer square artwork; retain a small official favicon when it is the only usable image.
  if (!Number.isFinite(ratio) || ratio > 2 || (!vector && size < 16)) return undefined;
  return {
    image,
    url,
    size: vector ? 1_024 : size,
    score: (vector ? 1_024 : Math.min(size, 512)) / ratio,
    highQuality: ratio <= 1.5 && (vector || size >= 128),
  };
}

function bestIcon(candidates: (IconCandidate | undefined)[]) {
  return candidates
    .filter((candidate): candidate is IconCandidate => Boolean(candidate))
    .sort(compareIcons)[0];
}

export function siteFaviconUrl(rawUrl: string) {
  try {
    const origin = new URL(normalizeUrl(rawUrl)).origin;
    return `${origin}/favicon.ico`;
  } catch {
    return undefined;
  }
}

const KNOWN_DOMAINS: Record<string, string> = {
  'github.com': 'GitHub',
  'chatgpt.com': 'ChatGPT',
  'chat.openai.com': 'ChatGPT',
  'deepseek.com': 'DeepSeek',
  'csdn.net': 'CSDN',
  'google.com': 'Google',
  'gemini.google.com': 'Google Gemini',
  'bilibili.com': '哔哩哔哩',
  'youtube.com': 'YouTube',
  'twitter.com': 'X / Twitter',
  'x.com': 'X',
  'weibo.com': '微博',
  'zhihu.com': '知乎',
  'v2ex.com': 'V2EX',
  'notion.so': 'Notion',
  'juejin.cn': '稀土掘金',
  'douban.com': '豆瓣',
  'taobao.com': '淘宝',
  'jd.com': '京东',
  'baidu.com': '百度',
  'tieba.baidu.com': '贴吧',
  'bing.com': '必应',
  'stackoverflow.com': 'Stack Overflow',
  'reddit.com': 'Reddit',
  'wikipedia.org': '维基百科',
};

export function formatDomainTitle(hostname: string): string {
  const cleanHost = hostname.replace(/^www\./i, '').toLowerCase();
  if (KNOWN_DOMAINS[cleanHost]) return KNOWN_DOMAINS[cleanHost];

  for (const [domain, name] of Object.entries(KNOWN_DOMAINS)) {
    if (cleanHost.endsWith(`.${domain}`)) {
      const sub = cleanHost.slice(0, -(domain.length + 1));
      return `${sub.charAt(0).toUpperCase() + sub.slice(1)} - ${name}`;
    }
  }

  const parts = cleanHost.split('.');
  const name = parts[0] || cleanHost;
  return name.charAt(0).toUpperCase() + name.slice(1);
}

type MetadataElement = {
  tag: string;
  attributes: Record<string, string>;
  text: string;
};

function metadataElements(html: string) {
  const elements: MetadataElement[] = [];
  let textElement: MetadataElement | undefined;
  let templateDepth = 0;
  // Browser DOM parsers can report CSP violations for event attributes even in
  // inert documents. Read metadata as data, without creating browser elements.
  const parser = new Parser(
    {
      onopentag(tag, attributes) {
        if (tag === 'template') templateDepth++;
        if (templateDepth || !['base', 'meta', 'link', 'title'].includes(tag)) return;
        const element = { tag, attributes, text: '' };
        elements.push(element);
        if (tag === 'title') textElement = element;
      },
      ontext(text) {
        if (textElement) textElement.text += text;
      },
      onclosetag(tag) {
        if (tag === 'template') templateDepth--;
        if (textElement?.tag === tag) textElement = undefined;
      },
    },
    { decodeEntities: true },
  );
  parser.end(html);
  return elements;
}

function cleanSiteTitle(rawTitle: string, pageUrl: string): string {
  const parsed = new URL(pageUrl);
  const cleanHost = parsed.hostname.replace(/^www\./i, '').toLowerCase();
  const isRootPage = /^\/(?:index\.[a-z]+)?$/i.test(parsed.pathname);
  if (isRootPage && KNOWN_DOMAINS[cleanHost]) return KNOWN_DOMAINS[cleanHost];
  const trimmed = rawTitle.replace(/\s+/g, ' ').trim();
  if (!trimmed) return formatDomainTitle(parsed.hostname);
  if (trimmed.length <= 6) return trimmed;
  // Strip noisy SEO taglines separated by common delimiters (e.g. "Brand - Tagline", "Brand | Tagline", "Brand: Tagline", "Brand, the ...").
  const stripped = trimmed
    .split(/\s+(?:[-–—|·•])\s+|\s*[:：]\s+|,\s+|\s*\([^)]*干杯[^)]*\)/)[0]
    ?.trim();
  return stripped && stripped.length >= 2 ? stripped : trimmed;
}

function iconResolution(sizes = '') {
  return Math.max(
    0,
    ...Array.from(sizes.matchAll(/(\d+)x(\d+)/g), (match) =>
      Math.min(Number(match[1]), Number(match[2])),
    ),
  );
}

const MAX_ICON_CANDIDATES = 6;

function linkIcons(elements: MetadataElement[], base: string, relPattern: RegExp) {
  return [
    ...new Set(
      elements
        .filter(
          (element) =>
            element.tag === 'link' &&
            'href' in element.attributes &&
            relPattern.test(element.attributes.rel ?? ''),
        )
        .flatMap(({ attributes }) => {
          const href = resolveImageUrl(attributes.href, base);
          if (!href) return [];
          const url = new URL(href);
          const sizes = attributes.sizes ?? '';
          return [
            {
              href,
              score:
                /\bany\b/i.test(sizes) ||
                attributes.type === 'image/svg+xml' ||
                /\.svg$/i.test(url.pathname)
                  ? 10_000
                  : iconResolution(sizes),
            },
          ];
        })
        .sort((a, b) => b.score - a.score)
        .map(({ href }) => href),
    ),
  ].slice(0, MAX_ICON_CANDIDATES);
}

export function extractSiteMetadata(html: string, pageUrl: string): SiteMetadata {
  const elements = metadataElements(html);
  const meta = (attribute: 'name' | 'property', value: string) =>
    elements
      .find(
        (element) =>
          element.tag === 'meta' && element.attributes[attribute]?.toLowerCase() === value,
      )
      ?.attributes.content?.trim();
  const base =
    resolveImageUrl(
      elements.find((element) => element.tag === 'base' && 'href' in element.attributes)?.attributes
        .href,
      pageUrl,
    ) ?? pageUrl;
  const rawTitle =
    meta('property', 'og:site_name') ||
    meta('name', 'application-name') ||
    meta('property', 'og:title') ||
    elements.find((element) => element.tag === 'title')?.text.trim() ||
    '';
  const title = cleanSiteTitle(rawTitle, pageUrl);
  // Only read browser-displayed link icons so forgotten PWA manifest, Windows tile,
  // or JSON-LD boilerplate logos never displace the site's actual tab icon.
  const iconUrls = linkIcons(elements, base, /(^|\s)icon(\s|$)/i);
  const touchIconUrls = linkIcons(elements, base, /(^|\s)apple-touch-icon(?:-precomposed)?(\s|$)/i);
  return {
    title: title.slice(0, 80),
    iconUrl: iconUrls[0] ?? touchIconUrls[0],
    iconUrls,
    touchIconUrls,
  };
}

function fetchPublic(url: string, timeout: number, signal?: AbortSignal) {
  const deadline = AbortSignal.timeout(signal ? timeout : 6_000);
  return fetch(url, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    cache: 'no-cache',
    redirect: 'follow',
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
  });
}

export async function fetchSiteMetadata(
  rawUrl: string,
  signal?: AbortSignal,
): Promise<SiteMetadata> {
  const url = normalizeUrl(rawUrl);
  const parsedUrl = new URL(url);

  // Manifest host permissions already cover user-initiated HTTP(S) lookups.
  try {
    const response = await fetchPublic(url, 3_000, signal);
    if (response.ok) {
      const contentType = response.headers.get('content-type') ?? '';
      if (contentType.includes('text/html')) {
        return extractSiteMetadata(await response.text(), response.url || url);
      }
    }
  } catch {
    // If fetch failed (CORS, network error, or offline), gracefully fallback without throwing error
  }

  // A direct favicon remains available when the page cannot be read.
  return {
    title: formatDomainTitle(parsedUrl.hostname),
  };
}

async function fetchIcon(src: string, signal?: AbortSignal): Promise<IconCandidate | undefined> {
  if (signal?.aborted) return undefined;
  try {
    const response = await fetchPublic(src, 2_500, signal);
    if (!response.ok) return undefined;
    const blob = await response.blob();
    const type = blob.type.toLowerCase().split(';')[0].trim();
    const isImage =
      type.startsWith('image/') ||
      ((!type || type === 'application/octet-stream') &&
        /\.(ico|png|jpe?g|webp|svg)(\?.*)?$/i.test(src));
    if (!isImage || blob.size === 0) return undefined;
    const normalizedType =
      type && type !== 'application/octet-stream'
        ? type
        : /\.ico(\?.*)?$/i.test(src)
          ? 'image/x-icon'
          : /\.svg(\?.*)?$/i.test(src)
            ? 'image/svg+xml'
            : 'image/png';
    const image = normalizedType === blob.type ? blob : new Blob([blob], { type: normalizedType });
    validateImageFile(image);
    if (normalizedType === 'image/svg+xml') await validateSvgImage(image);
    if (
      /^image\/(?:x-icon|vnd\.microsoft\.icon|ico)$/.test(normalizedType) ||
      /\.ico$/i.test(new URL(src).pathname)
    ) {
      const frame = await extractLargestIcoPng(image);
      if (frame !== image) {
        const candidate = await inspectIcon(frame, src).catch(() => undefined);
        if (candidate) return candidate;
      }
    }
    return await inspectIcon(image, src);
  } catch {
    return undefined;
  }
}

export async function fetchSiteIcon(urls: string[], signal?: AbortSignal) {
  return bestIcon(
    await Promise.all(
      [...new Set(urls)].slice(0, MAX_ICON_CANDIDATES).map((url) => fetchIcon(url, signal)),
    ),
  );
}

function resolveImageUrl(src: string | null | undefined, base: string) {
  if (!src) return undefined;
  try {
    const url = new URL(src, base);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

export type WebsiteIconResult = {
  title: string;
  icon?: Blob;
  iconBackground?: SiteIconBackground;
  iconSource?: {
    kind: 'curated' | 'website' | 'favicon';
    url: string;
  };
};

async function lookupCuratedIcon(website: URL) {
  const { curatedIcon } = await import('./curated-icons');
  return curatedIcon(website);
}

/** Recognize an unchanged selection after reopening the editor, without storing provenance. */
export async function selectedCuratedIcon(rawUrl: string, selected?: Blob) {
  if (selected?.type !== 'image/svg+xml') return;
  const local = await lookupCuratedIcon(new URL(normalizeUrl(rawUrl)));
  if (!local?.icon || local.icon.size !== selected.size) return;
  const [current, original] = await Promise.all([selected.text(), local.icon.text()]);
  if (current === original) return local;
}

/** Use the local catalog first, then discover browser-displayed icons declared by the website. */
export async function resolveWebsiteIcon(
  rawUrl: string,
  externalSignal?: AbortSignal,
  options?: { bypassCurated?: boolean },
): Promise<WebsiteIconResult> {
  const url = normalizeUrl(rawUrl);
  const website = new URL(url);
  externalSignal?.throwIfAborted();
  if (!options?.bypassCurated) {
    const curated = await lookupCuratedIcon(website);
    externalSignal?.throwIfAborted();
    if (curated) return curated;
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  const signal = externalSignal
    ? AbortSignal.any([externalSignal, controller.signal])
    : controller.signal;
  // Keep /favicon.ico ready as the standard browser fallback.
  const fallback = fetchIcon(siteFaviconUrl(url)!, signal);
  const result = (
    title: string,
    candidate: IconCandidate | undefined,
    kind: 'website' | 'favicon',
  ): WebsiteIconResult => ({
    title,
    icon: candidate?.image,
    iconSource: candidate ? { kind, url: candidate.url } : undefined,
  });
  try {
    const metadata = await fetchSiteMetadata(url, signal);
    const declared = await fetchSiteIcon(metadata.iconUrls ?? [], signal);
    // Keep a crisp declared tab icon as-is instead of risking a stale apple-touch-icon.
    if (declared && (declared.highQuality || declared.size >= 64))
      return result(metadata.title, declared, 'website');
    const touch = metadata.touchIconUrls?.length
      ? await fetchSiteIcon(metadata.touchIconUrls, signal)
      : undefined;
    const bestDeclared = bestIcon([declared, touch]);
    if (bestDeclared?.highQuality) return result(metadata.title, bestDeclared, 'website');
    const favicon = await fallback;
    if (bestDeclared && (!favicon || bestDeclared.score >= favicon.score))
      return result(metadata.title, bestDeclared, 'website');
    return result(metadata.title, favicon ?? bestDeclared, favicon ? 'favicon' : 'website');
  } finally {
    clearTimeout(timeout);
    controller.abort();
  }
}
