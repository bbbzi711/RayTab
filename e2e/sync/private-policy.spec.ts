import { z } from 'zod';
import { addSite, expect, test } from '../fixtures';
import { addGroup, encryptGroup, openSettings, parseNormalBackup, unlockGroup } from '../helpers';
import { appPassword, username, webDavFixture } from './webdav-fixture';

test('锁定时只同步普通分组，当天解锁不重复请求，下次到期可同步加密分组', async ({
  newTab,
  background,
}) => {
  const remote = await webDavFixture();
  const group = '私密同步策略验收组';
  const site = '私密同步策略验收网站';
  const url = 'https://private-policy.example.test/secret';
  const vaultPassword = 'private-policy-vault';
  const syncPassword = 'private-policy-sync-secret';
  const day = 24 * 60 * 60_000;

  const alarmTime = () =>
    background.evaluate(async () => {
      const api = (globalThis as typeof globalThis & { chrome: typeof browser }).chrome;
      return (await api.alarms.get('raytab-sync'))?.scheduledTime ?? 0;
    });
  const fireAlarm = () =>
    background.evaluate(async () => {
      const api = (globalThis as typeof globalThis & { chrome: typeof browser }).chrome;
      await api.alarms.create('raytab-sync', { when: Date.now() + 100 });
    });
  const lastSuccess = () =>
    background.evaluate(async () => {
      const api = (globalThis as typeof globalThis & { chrome: typeof browser }).chrome;
      const status = (await api.storage.local.get('raytab-sync-status'))['raytab-sync-status'];
      return status &&
        typeof status === 'object' &&
        'lastSuccess' in status &&
        typeof status.lastSuccess === 'string'
        ? Date.parse(status.lastSuccess)
        : 0;
    });

  try {
    await addSite(newTab, '普通同步网站', 'https://ordinary-policy.example.test/');
    await addGroup(newTab, group);
    await encryptGroup(newTab, group, vaultPassword);
    await unlockGroup(newTab, group, vaultPassword);
    await addSite(newTab, site, url);
    const settings = await openSettings(newTab, '同步备份');
    await settings.getByRole('button', { name: '连接云端', exact: true }).click();
    await settings.getByLabel('服务器地址', { exact: true }).fill(remote.url);
    await settings.getByLabel('用户名', { exact: true }).fill(username);
    const form = settings.getByRole('form', { name: '同步连接', exact: true });
    await form.getByLabel('密码', { exact: true }).fill(appPassword);
    const automatic = form.getByRole('switch', { name: '每天自动同步', exact: true });
    await expect(automatic).toBeChecked();
    await form.getByRole('switch', { name: '包含加密分组', exact: true }).click();
    await form.getByLabel('加密分组同步密码', { exact: true }).fill(syncPassword);
    await form.getByRole('button', { name: '保存连接', exact: true }).click();
    await expect(form).not.toBeVisible();
    await expect.poll(alarmTime).toBeGreaterThan(Date.now());
    expect(remote.events).toEqual([]);

    await newTab.reload();
    await openSettings(newTab, '同步备份');
    await expect(
      settings.getByText('加密分组已锁定，自动同步暂时只同步未加密分组。'),
    ).toBeVisible();
    await fireAlarm();
    await expect.poll(lastSuccess).toBeGreaterThan(0);
    const firstSuccess = await lastSuccess();
    await expect.poll(alarmTime).toBe(firstSuccess + day);
    expect(remote.events.map(({ method, status }) => [method, status])).toEqual([
      ['GET', 404],
      ['PUT', 201],
    ]);
    const ordinary = remote.content()!;
    expect(parseNormalBackup(ordinary).data.sites).toEqual([
      expect.objectContaining({ title: '普通同步网站' }),
    ]);
    const header = JSON.parse(ordinary);
    expect(header).toMatchObject({ coverage: 'normal' });
    expect(header).not.toHaveProperty('protection');
    const firstRun = [...remote.events];

    await settings.getByRole('button', { name: '关闭', exact: true }).click();
    await unlockGroup(newTab, group, vaultPassword);
    await expect(newTab.getByRole('link', { name: site, exact: true })).toBeVisible();
    await fireAlarm();
    await expect.poll(alarmTime).toBe(firstSuccess + day);
    expect(await lastSuccess()).toBe(firstSuccess);
    expect(remote.events).toEqual(firstRun);

    // Move only the saved completion time. The production alarm must find the unlocked page.
    await background.evaluate(async (day) => {
      const api = (globalThis as typeof globalThis & { chrome: typeof browser }).chrome;
      const key = 'raytab-sync-status';
      const saved = (await api.storage.local.get(key))[key] as { lastSuccess: string };
      await api.storage.local.set({
        [key]: { ...saved, lastSuccess: new Date(Date.now() - 2 * day).toISOString() },
      });
    }, day);
    await expect
      .poll(async () => {
        const next = await alarmTime();
        return next > Date.now() && next < firstSuccess + day;
      })
      .toBe(true);
    await fireAlarm();
    await expect.poll(lastSuccess).toBeGreaterThan(firstSuccess);
    expect(
      remote.events.slice(firstRun.length).map(({ method, status }) => [method, status]),
    ).toEqual([
      ['GET', 200],
      ['PUT', 200],
    ]);
    const content = remote.content()!;
    for (const secret of [group, site, new URL(url).hostname, vaultPassword, syncPassword]) {
      expect(ordinary).not.toContain(secret);
      expect(content).not.toContain(secret);
    }
    const sealed = z
      .object({
        coverage: z.literal('all'),
        groups: z.array(
          z.discriminatedUnion('protection', [
            z.object({ protection: z.literal('none') }),
            z.object({
              protection: z.literal('password'),
              siteIds: z.array(z.string()),
              chunk: z.object({ ciphertext: z.string().min(1) }),
            }),
          ]),
        ),
        protection: z.object({ format: z.literal('groups') }),
      })
      .parse(JSON.parse(content));
    expect(sealed.groups.filter((entry) => entry.protection === 'password')).toEqual([
      expect.objectContaining({ siteIds: [expect.any(String)] }),
    ]);

    await openSettings(newTab, '同步备份');
    await settings.getByRole('button', { name: '连接设置', exact: true }).click();
    await expect(automatic).toBeChecked();
    await automatic.click();
    await form.getByRole('button', { name: '保存连接', exact: true }).click();
    await expect(form).not.toBeVisible();
    await expect.poll(alarmTime).toBe(0);
    const beforeManual = remote.events.length;
    await settings.getByRole('button', { name: '立即同步', exact: true }).click();
    await expect.poll(() => remote.events.length).toBe(beforeManual + 1);
    await expect(settings.getByRole('button', { name: '立即同步', exact: true })).toBeEnabled();
    expect(remote.events.at(-1)).toMatchObject({ method: 'GET', status: 304 });
    const persisted = await newTab.evaluate(async () => {
      const api = (globalThis as typeof globalThis & { chrome: typeof browser }).chrome;
      return { extension: await api.storage.local.get(null), startup: Object.values(localStorage) };
    });
    expect(persisted.extension['raytab-sync-config']).toMatchObject({
      automatic: false,
      includePrivate: true,
    });
    expect(JSON.stringify(persisted)).not.toContain(syncPassword);
    expect(JSON.stringify(persisted)).not.toContain(vaultPassword);
  } finally {
    await remote.close();
  }
});
