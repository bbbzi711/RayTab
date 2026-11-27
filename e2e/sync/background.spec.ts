import { addSite, expect, test } from '../fixtures';
import { openSettings } from '../helpers';
import { username, appPassword, webDavFixture } from './webdav-fixture';

test('后台终止后释放锁，闹钟冷启动可完成同步并保留本地网站', async ({
  newTab,
  context,
  background,
}) => {
  const remote = await webDavFixture();
  const protocol = await context.newCDPSession(newTab);
  try {
    await addSite(newTab, '后台恢复网站', 'https://background.example.test/keep?q=1#fragment');
    const settings = await openSettings(newTab, '同步备份');
    await settings.getByRole('button', { name: '连接云端', exact: true }).click();
    await settings.getByLabel('服务器地址', { exact: true }).fill(remote.url);
    await settings.getByLabel('用户名', { exact: true }).fill(username);
    await settings
      .getByRole('form', { name: '同步连接', exact: true })
      .getByLabel('密码', { exact: true })
      .fill(appPassword);
    await expect(settings.getByRole('switch', { name: '每天自动同步', exact: true })).toBeChecked();
    await settings.getByRole('button', { name: '保存连接', exact: true }).click();
    await expect(settings.getByRole('button', { name: '立即同步', exact: true })).toBeVisible();
    await settings.getByRole('button', { name: '关闭', exact: true }).click();
    await background.evaluate(
      () =>
        new Promise<void>((acquired) => {
          void navigator.locks.request('raytab-sync', async () => {
            acquired();
            await new Promise<void>(() => {});
          });
        }),
    );
    expect(
      await newTab.evaluate(() =>
        navigator.locks.request('raytab-sync', { ifAvailable: true }, (lock) => Boolean(lock)),
      ),
    ).toBe(false);
    let stopped = false;
    let restarted = false;
    protocol.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
      if (
        stopped &&
        versions.some(
          (version) =>
            version.scriptURL === background.url() && version.runningStatus === 'running',
        )
      )
        restarted = true;
    });
    await protocol.send('ServiceWorker.enable');
    await protocol.send('ServiceWorker.stopAllWorkers');
    await expect
      .poll(() =>
        newTab.evaluate(() =>
          navigator.locks.request('raytab-sync', { ifAvailable: true }, (lock) => Boolean(lock)),
        ),
      )
      .toBe(true);
    stopped = true;
    const wakeBackground = () =>
      newTab.evaluate(async () => {
        const api = (globalThis as typeof globalThis & { chrome: typeof browser }).chrome;
        await api.alarms.create('raytab-sync', { when: Date.now() + 100 });
      });
    await wakeBackground();
    await expect.poll(() => restarted).toBe(true);
    await expect.poll(() => remote.content()).toContain('后台恢复网站');
    const savedStatus = () =>
      newTab.evaluate(async () => {
        const api = (globalThis as typeof globalThis & { chrome: typeof browser }).chrome;
        return (await api.storage.local.get('raytab-sync-status'))['raytab-sync-status'];
      });
    await expect
      .poll(savedStatus)
      .toMatchObject({ lastSuccess: expect.any(String), conflicts: [] });
    expect(await savedStatus()).not.toHaveProperty('lastError');
    const dailyAlarmDelay = () =>
      newTab.evaluate(async () => {
        const api = (globalThis as typeof globalThis & { chrome: typeof browser }).chrome;
        const alarm = await api.alarms.get('raytab-sync');
        return alarm ? alarm.scheduledTime - Date.now() : 0;
      });
    // A duplicate wake, including a stale alarm left by an older build, cannot transfer data.
    const firstRun = [...remote.events];
    await wakeBackground();
    await expect.poll(dailyAlarmDelay).toBeGreaterThan(23.9 * 3_600_000);
    expect(remote.events).toEqual(firstRun);
    // Simulate returning after several days away. The next wake must only check the ETag once.
    await newTab.evaluate(async () => {
      const api = (globalThis as typeof globalThis & { chrome: typeof browser }).chrome;
      const key = 'raytab-sync-status';
      const saved = (await api.storage.local.get(key))[key] as { lastSuccess: string };
      await api.storage.local.set({
        [key]: { ...saved, lastSuccess: new Date(Date.now() - 3 * 86_400_000).toISOString() },
      });
    });
    await wakeBackground();
    await expect
      .poll(() => remote.events.slice(firstRun.length))
      .toEqual([expect.objectContaining({ method: 'GET', status: 304, ifNoneMatch: '"1"' })]);
    await expect.poll(dailyAlarmDelay).toBeGreaterThan(23.9 * 3_600_000);
    await newTab.reload();
    await expect(newTab.getByRole('link', { name: '后台恢复网站', exact: true })).toHaveAttribute(
      'href',
      'https://background.example.test/keep?q=1#fragment',
    );
  } finally {
    await protocol.detach();
    await remote.close();
  }
});
