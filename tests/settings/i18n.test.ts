import { afterEach, describe, expect, it } from 'vitest';
import { globSync, readFileSync } from 'node:fs';
import i18n from '@/locales';
import { AppError, errorMessage, serializeError, storedErrorMessage } from '@/lib/errors';

afterEach(async () => {
  await i18n.changeLanguage('zh-CN');
});

function leaves(value: unknown, prefix = ''): string[] {
  if (!value || typeof value !== 'object')
    return [prefix.replace(/_(one|other|zero|two|few|many)$/, '')];
  return Object.entries(value).flatMap(([key, item]) =>
    leaves(item, prefix ? `${prefix}.${key}` : key),
  );
}

describe('internationalization resources and business error boundaries', () => {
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
  it('translates a persisted dynamic failure again after changing language', async () => {
    const stored = serializeError(new AppError('errors.remoteStatus', { status: 503 }));
    expect(stored).toEqual({ code: 'errors.remoteStatus', values: { status: 503 } });
    expect(storedErrorMessage(stored)).toBe('远端服务返回 503');
    await i18n.changeLanguage('en');
    expect(storedErrorMessage(stored)).toBe('The remote service returned 503');
    expect(errorMessage(new AppError('errors.missingBackupResource', { id: 'icon-42' }))).toBe(
      'Required backup resource icon-42 is missing',
    );
  });
  it('uses native interpolation and English plural forms', async () => {
    expect(i18n.t('counts.sites', { count: 2 })).toBe('2 个网站');
    await i18n.changeLanguage('en');
    expect(i18n.t('counts.sites', { count: 1 })).toBe('1 site');
    expect(i18n.t('counts.sites', { count: 2 })).toBe('2 sites');
  });
  it('retains unknown external diagnostics without treating them as translation keys', async () => {
    await i18n.changeLanguage('en');
    expect(errorMessage(new Error('DNS lookup failed'))).toBe(
      'An error occurred. Try again. (DNS lookup failed)',
    );
  });
});
