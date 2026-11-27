import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createBackup, parseBackup, restoreBackup } from '../../src/features/backup/backup';
import { Clock } from '../../src/widgets/clock/Clock';
import {
  createInitialState,
  effectiveSettings,
  rayStateSchema,
  searchEngineSchema,
} from '../../src/storage/model';
import { applyCommand } from '../../src/storage/operations';
import { createRepository } from '../../src/storage/database';
import { openRayDatabase } from '../../src/storage/connection';

describe('home preferences', () => {
  it('defaults to Bing without browser search and preserves a chosen engine across reload and restore', async () => {
    const name = crypto.randomUUID();
    let repo = createRepository(name);
    try {
      expect((await repo.read()).normalSettings.searchEngine).toBe('bing');
      const searchEngine = 'google';
      await repo.update((state) =>
        applyCommand(state, { type: 'settings', spaceId: 'normal', patch: { searchEngine } }),
      );
      await repo.close();
      repo = createRepository(name);
      const saved = await repo.read();
      expect(saved.normalSettings.searchEngine).toBe(searchEngine);
      expect(effectiveSettings(saved, 'private').searchEngine).toBe(searchEngine);
      const backup = await parseBackup(
        JSON.stringify(await createBackup(saved, new Map(), 'normal')),
      );
      const restored = await restoreBackup(createInitialState(), backup, 'replace');
      expect(restored.state.normalSettings.searchEngine).toBe(searchEngine);
    } finally {
      await repo.close();
    }
  });

  it.each([
    { engineIds: ['google', 'bing'], expected: 'bing' },
    { engineIds: ['google'], expected: 'google' },
  ])(
    'resolves a legacy browser choice to $expected with engines $engineIds',
    async ({ engineIds, expected }) => {
      const state = createInitialState();
      state.normalSettings.searchEngine = 'browser';
      state.normalSettings.searchEngines = engineIds.map((id) =>
        state.normalSettings.searchEngines.find((engine) => engine.id === id)!,
      );
      const name = crypto.randomUUID();
      const db = await openRayDatabase(name);
      await db.put('state', state, 'current');
      db.close();

      const repo = createRepository(name);
      try {
        const saved = await repo.read();
        expect(effectiveSettings(saved, 'normal').searchEngine).toBe(expected);
        expect(effectiveSettings(saved, 'private').searchEngine).toBe(expected);
        const backup = await createBackup(saved, new Map(), 'normal');
        const legacyFile = {
          ...backup,
          spaces: { normal: { ...backup.spaces.normal, settings: state.normalSettings } },
        };
        const restored = await restoreBackup(
          createInitialState(),
          await parseBackup(JSON.stringify(legacyFile)),
          'replace',
        );
        expect(effectiveSettings(restored.state, 'normal').searchEngine).toBe(expected);
      } finally {
        await repo.close();
      }
    },
  );

  it('shows time, date and greeting independently according to their switches', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 8, 29, 9, 30));
    const text = (showClock: boolean, showDate: boolean, showGreeting: boolean) =>
      renderToStaticMarkup(
        <Clock
          language="en"
          hour12={false}
          showClock={showClock}
          showDate={showDate}
          showLunar={false}
          showGreeting={showGreeting}
        />,
      )
        .replace(/<[^>]*>/g, '')
        .trim();
    const time = text(true, false, false);
    const date = text(false, true, false);
    const greeting = text(false, false, true);
    expect(time).toBe('09:30');
    expect(date).toContain('9/29');
    expect(date).not.toContain(time);
    expect(greeting).not.toBe('');
    expect(text(false, true, true)).toContain(date);
    expect(text(false, true, true)).toContain(greeting);
    expect(text(false, true, true)).not.toContain(time);
    expect(text(false, false, false)).toBe('');
  });

  it('uses a valid private engine when its inherited engine list changes', async () => {
    const state = createInitialState();
    applyCommand(state, {
      type: 'settings',
      spaceId: 'private',
      patch: { searchEngine: 'google' },
    });
    applyCommand(state, {
      type: 'settings',
      spaceId: 'normal',
      patch: {
        searchEngines: state.normalSettings.searchEngines.filter((e) => e.id !== 'google'),
      },
    });
    expect(effectiveSettings(state, 'private').searchEngine).toBe('bing');
    expect(rayStateSchema.safeParse(state).success).toBe(true);
    const backup = await createBackup(state, new Map(), 'private');
    expect(backup.spaces.private).toMatchObject({
      protected: false,
      payload: { settings: { searchEngine: 'bing' } },
    });
  });

  it('allows a private engine list with a different default and resets the pair together', () => {
    const state = createInitialState();
    applyCommand(state, {
      type: 'settings',
      spaceId: 'normal',
      patch: { searchEngine: 'bing' },
    });
    applyCommand(state, {
      type: 'settings',
      spaceId: 'private',
      patch: {
        searchEngines: [{ id: 'custom', name: 'Custom', url: 'https://example.com/?q=%s' }],
        searchEngine: 'custom',
      },
    });
    applyCommand(state, { type: 'reset-private-setting', keys: ['searchEngine'] });
    expect(effectiveSettings(state, 'private').searchEngine).toBe('custom');
    expect(rayStateSchema.safeParse(state).success).toBe(true);
    applyCommand(state, { type: 'reset-private-setting', keys: ['searchEngines'] });
    expect(effectiveSettings(state, 'private').searchEngine).toBe('bing');
    expect(state.privateSettingOverrides).toEqual({});
  });

  it('can unlock private settings after an inherited engine was deleted while locked', async () => {
    const repo = createRepository(crypto.randomUUID());
    await repo.update((state) =>
      applyCommand(state, {
        type: 'settings',
        spaceId: 'private',
        patch: { searchEngine: 'google' },
      }),
    );
    await repo.protectPrivate('settings-test-password');
    await repo.update((state) =>
      applyCommand(state, {
        type: 'settings',
        spaceId: 'normal',
        patch: {
          searchEngines: state.normalSettings.searchEngines.filter((e) => e.id !== 'google'),
        },
      }),
    );
    const state = await repo.unlockPrivate('settings-test-password');
    expect(effectiveSettings(state, 'private').searchEngine).toBe('bing');
    await repo.close();
  });

  it('resets private icon size while preserving spacing and normal settings', async () => {
    const repo = createRepository(crypto.randomUUID());
    try {
      await repo.update((state) => {
        applyCommand(state, {
          type: 'settings',
          spaceId: 'normal',
          patch: { cardSize: 120, iconSizeRatio: 0.5 },
        });
        applyCommand(state, {
          type: 'settings',
          spaceId: 'private',
          patch: { cardSize: 150, iconSizeRatio: 0.6, iconSpacing: 32 },
        });
      });
      const before = await repo.read();
      expect(effectiveSettings(before, 'private').cardSize).toBe(150);
      expect(effectiveSettings(before, 'private').iconSizeRatio).toBe(0.6);
      const restored = await repo.update((state) =>
        applyCommand(state, {
          type: 'reset-private-setting',
          keys: ['cardSize', 'iconSizeRatio'],
        }),
      );
      expect(restored.normalSettings).toEqual(before.normalSettings);
      expect(restored.privateSettingOverrides).toEqual({ iconSpacing: 32 });
      expect(effectiveSettings(restored, 'private')).toMatchObject({
        cardSize: 120,
        iconSizeRatio: 0.5,
        iconSpacing: 32,
      });
      const reloaded = await repo.read();
      expect(reloaded.privateSettingOverrides).toEqual({ iconSpacing: 32 });
      expect(reloaded.normalSettings).toEqual(before.normalSettings);
    } finally {
      await repo.close();
    }
  });

  it('accepts safe search templates and requires a query placeholder', () => {
    expect(
      searchEngineSchema.safeParse({
        id: 'custom',
        name: 'Custom',
        url: 'https://example.com/?q=%s',
      }).success,
    ).toBe(true);
    expect(
      searchEngineSchema.safeParse({ id: 'bad', name: 'Bad', url: 'https://example.com/' }).success,
    ).toBe(false);
  });
});
