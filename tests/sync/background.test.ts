import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  loadSyncConfig,
  loadSyncStatus,
  SyncBusyError,
  synchronizeAutomatically,
} from '../../src/sync/core/engine';

vi.mock('../../src/sync/core/engine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/sync/core/engine')>()),
  loadSyncConfig: vi.fn(),
  loadSyncStatus: vi.fn(),
  synchronizeAutomatically: vi.fn(),
}));

describe('background synchronization', () => {
  const installed = vi.fn<(listener: () => Promise<void>) => void>();
  const startup = vi.fn<(listener: () => Promise<void>) => void>();
  const alarm = vi.fn<(listener: (alarm: { name: string }) => Promise<void> | undefined) => void>();
  const changed =
    vi.fn<
      (
        listener: (changes: Record<string, unknown>, area: string) => Promise<void> | undefined,
      ) => void
    >();
  const deadlines = new Map<string, number>();
  const syncAlarm = 'raytab-sync';
  const now = Date.parse('2026-11-26T13:00:00Z');
  const day = 24 * 60 * 60_000;
  const config = {
    connection: {
      type: 'webdav' as const,
      url: 'https://dav.test/',
      username: 'user',
      password: 'password',
    },
    automatic: true,
    includePrivate: false,
  };
  const status = { schemaVersion: 1 as const, conflicts: [] };

  beforeEach(async () => {
    vi.clearAllMocks();
    deadlines.clear();
    vi.spyOn(Date, 'now').mockReturnValue(now);
    vi.mocked(loadSyncConfig).mockReset().mockResolvedValue(config);
    vi.mocked(loadSyncStatus).mockReset().mockResolvedValue(status);
    vi.mocked(synchronizeAutomatically).mockReset().mockResolvedValue(undefined);
    vi.stubGlobal('defineBackground', (main: () => void) => ({ main }));
    vi.stubGlobal('browser', {
      runtime: { onInstalled: { addListener: installed }, onStartup: { addListener: startup } },
      storage: { onChanged: { addListener: changed } },
      commands: { onCommand: { addListener: vi.fn() } },
      alarms: {
        async create(name: string, { when }: { when: number }) {
          deadlines.set(name, when);
        },
        async get(name: string) {
          const scheduledTime = deadlines.get(name);
          return scheduledTime === undefined ? undefined : { name, scheduledTime };
        },
        async clear(name: string) {
          return deadlines.delete(name);
        },
        onAlarm: { addListener: alarm },
      },
    });
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const entrypoint = await import('../../src/entrypoints/background');
    entrypoint.default.main();
  });

  it('restores the same 24-hour deadline on install, browser startup and early alarms', async () => {
    vi.mocked(loadSyncStatus).mockResolvedValue({
      ...status,
      lastSuccess: new Date(now - day + 90_000).toISOString(),
    });
    for (const event of [installed, startup]) {
      await event.mock.calls[0][0]();
      expect(deadlines.get(syncAlarm)).toBe(now + 90_000);
    }
    await alarm.mock.calls[0][0]({ name: syncAlarm });
    expect(deadlines.get(syncAlarm)).toBe(now + 90_000);
    expect(synchronizeAutomatically).not.toHaveBeenCalled();
  });

  it('catches up once on startup and moves the deadline when a manual or automatic sync succeeds', async () => {
    vi.mocked(loadSyncStatus).mockResolvedValue({
      ...status,
      lastSuccess: new Date(now - 3 * day).toISOString(),
    });
    vi.mocked(synchronizeAutomatically).mockImplementationOnce(async () => {
      vi.mocked(loadSyncStatus).mockResolvedValue({
        ...status,
        lastSuccess: new Date(now).toISOString(),
      });
    });
    await startup.mock.calls[0][0]();
    expect(synchronizeAutomatically).toHaveBeenCalledOnce();
    await startup.mock.calls[0][0]();
    expect(synchronizeAutomatically).toHaveBeenCalledOnce();
    const later = now + 2 * 60 * 60_000;
    vi.mocked(Date.now).mockReturnValue(later);
    vi.mocked(loadSyncStatus).mockResolvedValue({
      ...status,
      lastSuccess: new Date(later).toISOString(),
    });
    await changed.mock.calls[0][0]({ 'raytab-sync-status': {} }, 'local');
    expect(deadlines.get(syncAlarm)).toBe(later + day);
    expect(synchronizeAutomatically).toHaveBeenCalledOnce();
  });

  it('schedules a newly enabled connection once and cancels scheduling when disabled or disconnected', async () => {
    const onChange = changed.mock.calls[0][0];
    const connectionChange = { 'raytab-sync-config': {} };
    await onChange(connectionChange, 'local');
    expect(deadlines.get(syncAlarm)).toBe(now + 60_000);
    vi.mocked(Date.now).mockReturnValue(now + 1000);
    await onChange({ 'raytab-sync-status': {} }, 'local');
    expect(deadlines.get(syncAlarm)).toBe(now + 60_000);
    vi.mocked(loadSyncConfig).mockResolvedValue({ ...config, automatic: false });
    await onChange(connectionChange, 'local');
    expect(deadlines.has(syncAlarm)).toBe(false);
    deadlines.set(syncAlarm, now + day);
    vi.mocked(loadSyncConfig).mockResolvedValue(undefined);
    await startup.mock.calls[0][0]();
    expect(deadlines.has(syncAlarm)).toBe(false);
    expect(synchronizeAutomatically).not.toHaveBeenCalled();
  });

  it('preserves a later retry deadline and ignores unrelated alarms and storage events', async () => {
    const onAlarm = alarm.mock.calls[0][0];
    await onAlarm({ name: 'another-alarm' });
    await changed.mock.calls[0][0]({ unrelated: {} }, 'local');
    await changed.mock.calls[0][0]({ 'raytab-sync-status': {} }, 'session');
    expect(deadlines.size).toBe(0);
    expect(synchronizeAutomatically).not.toHaveBeenCalled();
    vi.mocked(loadSyncStatus).mockResolvedValue({
      ...status,
      lastSuccess: new Date(now - 2 * day).toISOString(),
      nextRetryAt: new Date(now + 10 * 60_000).toISOString(),
    });
    await onAlarm({ name: syncAlarm });
    expect(deadlines.get(syncAlarm)).toBe(now + 10 * 60_000);
    expect(synchronizeAutomatically).not.toHaveBeenCalled();
  });

  it('rechecks a busy local lock without treating contention as a sync failure', async () => {
    vi.mocked(synchronizeAutomatically).mockRejectedValueOnce(new SyncBusyError());
    await alarm.mock.calls[0][0]({ name: syncAlarm });
    expect(deadlines.get(syncAlarm)).toBe(now + 60_000);
    expect(console.error).not.toHaveBeenCalled();
  });

  it('leaves a daily wake-up if the attempt fails without a status update and logs no sensitive details', async () => {
    vi.mocked(synchronizeAutomatically).mockRejectedValueOnce(new Error('sensitive-details'));
    await alarm.mock.calls[0][0]({ name: syncAlarm });
    expect(deadlines.get(syncAlarm)).toBe(now + day);
    expect(console.error).toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('sensitive-details');
  });
});
