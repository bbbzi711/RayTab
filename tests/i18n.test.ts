import { describe, expect, it } from 'vitest';
import { globSync, readFileSync } from 'node:fs';
import i18n from '@/locales';

function leaves(value: unknown, prefix = ''): string[] {
  if (!value || typeof value !== 'object')
    return [prefix.replace(/_(one|other|zero|two|few|many)$/, '')];
  return Object.entries(value).flatMap(([key, item]) =>
    leaves(item, prefix ? `${prefix}.${key}` : key),
  );
}

describe('translation resources', () => {
  it('maintains matching Chinese and English semantic resources', () => {
    const keys = (language: string) =>
      [...new Set(leaves(i18n.getResourceBundle(language, 'translation')))].sort();
    expect(keys('en')).toEqual(keys('zh-CN'));
  });
  it('has Chinese and English resources for every static product translation key', () => {
    const missing: string[] = [];
    for (const path of globSync('src/**/*.{ts,tsx}')) {
      const source = readFileSync(path, 'utf8');
      for (const match of source.matchAll(
        /['"]((?:messages|errors|navigation|settings|clock|onboarding|errorBoundary|popup|counts)\.[\w.]+)['"]/g,
      )) {
        if (match[1].endsWith('.')) continue;
        for (const language of ['zh-CN', 'en'])
          if (
            !i18n.exists(match[1], { lng: language, fallbackLng: false, count: 1 }) &&
            !i18n.exists(match[1], { lng: language, fallbackLng: false })
          )
            missing.push(`${language}: ${match[1]} (${path})`);
      }
    }
    expect(missing).toEqual([]);
  });
});
