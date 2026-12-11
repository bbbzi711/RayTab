import { describe, expect, it, vi } from 'vitest';
import { curatedHostnames, curatedIcon } from '@/features/navigation/curated-icons';
import {
  extractSiteMetadata,
  resolveWebsiteIcon,
  selectedCuratedIcon,
} from '@/features/navigation/site-metadata';

const lookup = (host: string) => curatedIcon(new URL('https://' + host));

describe('local website artwork', () => {
  it('matches explicit hosts only and keeps every lookup offline, including the favicon', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const hosts = [...curatedHostnames()];
    expect(hosts.length).toBeGreaterThanOrEqual(90);
    for (const hostname of hosts) {
      const result = await resolveWebsiteIcon('https://WWW.' + hostname + '/a?x=y');
      expect(result.iconSource?.kind, hostname).toBe('curated');
      expect(result.icon?.type, hostname).toBe('image/svg+xml');
      expect(result.iconBackground?.mode, hostname).toBe('color');
    }
    for (const host of [
      'tenant.github.io',
      'tenant.vercel.app',
      'tenant.netlify.app',
      'gist.github.com',
      'github.com.example.org',
      'other.google.com',
      'tieba.baidu.com',
      'ctrip.com',
      'miyoushe.com',
      'quark.cn',
      'doubao.com',
      'unmapped.example.org',
    ])
      expect(lookup(host), host).toBeUndefined();
    expect(lookup('music.163.com')?.title).toBe('网易云音乐');
    expect(lookup('mp.weixin.qq.com')?.title).toBe('微信公众平台');
    expect(await lookup('mp.weixin.qq.com')?.icon?.text()).not.toBe(
      await lookup('weixin.qq.com')?.icon?.text(),
    );
    expect(lookup('mail.google.com')?.title).toBe('Gmail');
    expect(lookup('douyin.com')?.title).toBe('抖音');
    expect(lookup('feishu.cn')?.title).toBe('飞书');
    expect(lookup('chatgpt.com')?.title).toBe('ChatGPT');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['github.com', '#18181b', '#ffffff'],
    ['vercel.com', '#18181b', '#ffffff'],
    ['react.dev', '#20232a', '#61dafb'],
    ['huggingface.co', '#ffd21e', '#18181b'],
    ['javascript.com', '#f7df1e', '#18181b'],
    ['meituan.com', '#ffd100', '#18181b'],
    ['youtube.com', '#ffffff', '#ff0000'],
    ['notion.so', '#ffffff', '#000000'],
    ['zhihu.com', '#0084ff', '#ffffff'],
    ['douban.com', '#2d963d', '#ffffff'],
  ])('keeps the background editable separately from the %s glyph', async (host, color, ink) => {
    const { icon, iconBackground } = lookup(host)!;
    expect(iconBackground).toEqual({ mode: 'color', color });
    expect(await icon!.text()).toContain(`fill="${ink}"`);
    expect(await icon!.text()).not.toContain(`fill="${color}"`);
  });

  it('recognizes a saved selection by its bytes rather than its host or SVG dimensions', async () => {
    const host = 'github.com';
    const original = lookup(host)!.icon!;
    const copy = new Blob([original], { type: original.type });
    expect((await selectedCuratedIcon(host, copy))?.iconSource?.kind).toBe('curated');
    const recolored = new Blob([(await original.text()).replace('#ffffff', '#123456')], {
      type: original.type,
    });
    expect(recolored.size).toBe(copy.size);
    expect(await selectedCuratedIcon(host, recolored)).toBeUndefined();
    expect(await selectedCuratedIcon('x.com', copy)).toBeUndefined();
  });

  it('bypasses the catalog on request and returns the website favicon', async () => {
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn().mockResolvedValue({ width: 32, height: 32, close() {} }),
    );
    const fetch = vi.fn(async (url: string) =>
      url.endsWith('/favicon.ico')
        ? new Response(new Blob(['bitmap'], { type: 'image/png' }))
        : new Response(null, { status: 404 }),
    );
    vi.stubGlobal('fetch', fetch);
    const result = await resolveWebsiteIcon('github.com', undefined, { bypassCurated: true });
    expect(fetch).toHaveBeenCalled();
    expect(result.iconSource).toEqual({ kind: 'favicon', url: 'https://github.com/favicon.ico' });
    expect(result.iconBackground).toBeUndefined();
  });
});

describe('official website icon discovery', () => {
  it('collects only browser-used link icons and ignores manifest, Windows tile, and JSON-LD logos', () => {
    const url = 'https://example.com/';
    const metadata = extractSiteMetadata(
      '<link rel="shortcut icon" href="/tab-32.png" sizes="32x32">' +
        '<link rel="icon" href="/tab-192.png" sizes="192x192">' +
        '<link rel="apple-touch-icon" href="/apple-180.png" sizes="180x180">' +
        '<link rel="manifest" href="/manifest.json">' +
        '<meta name="msapplication-TileImage" content="/tile.png">' +
        '<script type="application/ld+json">{"@type":"WebSite","url":"/","logo":"/schema-logo.png"}</script>',
      url,
    );
    expect(metadata.iconUrls).toEqual([url + 'tab-192.png', url + 'tab-32.png']);
    expect(metadata.touchIconUrls).toEqual([url + 'apple-180.png']);
    expect(metadata.iconUrl).toBe(url + 'tab-192.png');
  });

  it('prefers a crisp declared tab icon without fetching manifest or blind root touch icons', async () => {
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn().mockResolvedValue({ width: 64, height: 64, close() {} }),
    );
    const requested: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        requested.push(input);
        if (input === 'https://example.com/')
          return new Response(
            '<link rel="icon" href="/tab.png"><link rel="apple-touch-icon" href="/stale-touch.png"><link rel="manifest" href="/manifest.json">',
            { headers: { 'content-type': 'text/html' } },
          );
        if (input === 'https://example.com/tab.png')
          return new Response(new Blob(['tab'], { type: 'image/png' }));
        return new Response(null, { status: 404 });
      }),
    );
    const result = await resolveWebsiteIcon('https://example.com/');
    expect(result.iconSource).toEqual({ kind: 'website', url: 'https://example.com/tab.png' });
    expect(requested).not.toContain('https://example.com/manifest.json');
    expect(requested).not.toContain('https://example.com/stale-touch.png');
    expect(requested).not.toContain('https://example.com/apple-touch-icon.png');
  });
});
