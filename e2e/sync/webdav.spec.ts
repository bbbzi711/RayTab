import { connect } from './connect';
import type { Worker } from '@playwright/test';
import { z } from 'zod';
import { expect, test } from '../fixtures';
import { openSettings } from '../helpers';

import { username, appPassword, webDavFixture } from './webdav-fixture';
const syncStateSchema = z.object({
  configured: z.boolean(),
  status: z
    .object({
      lastSuccess: z.string().optional(),
      lastError: z
        .object({
          code: z.string(),
          values: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
        })
        .optional(),
    })
    .optional(),
});

async function syncState(background: Worker) {
  return syncStateSchema.parse(
    await background.evaluate(async () => {
      const api = (globalThis as typeof globalThis & { chrome: typeof browser }).chrome;
      const saved = await api.storage.local.get(['raytab-sync-config', 'raytab-sync-status']);
      // Return only configuration existence and status from this test's isolated profile.
      return {
        configured: saved['raytab-sync-config'] !== undefined,
        status: saved['raytab-sync-status'],
      };
    }),
  );
}

test('坚果云首次创建备份，重载后节省流量并上传本地修改，校验失败保留草稿', async ({
  newTab,
  background,
  context,
}) => {
  const remote = await webDavFixture({ nutstore: true });
  try {
    await context.route('https://dav.jianguoyun.com/**', async (route) => {
      const requestUrl = new URL(route.request().url());
      const response = await context.request.fetch(remote.origin + requestUrl.pathname, {
        method: route.request().method(),
        headers: route.request().headers(),
        data: route.request().postDataBuffer() ?? undefined,
        ignoreHTTPSErrors: true,
        maxRedirects: 0,
      });
      await route.fulfill({ response });
    });
    const serverAddress = 'https://dav.jianguoyun.com/dav/';
    const settings = await openSettings(newTab, '同步备份');
    await settings.getByRole('button', { name: '连接云端', exact: true }).click();
    const address = settings.getByLabel('服务器地址', { exact: true });
    const account = settings.getByLabel('用户名', { exact: true });
    const password = settings
      .getByRole('form', { name: '同步连接', exact: true })
      .getByLabel('密码', { exact: true });
    await account.fill(username);
    await password.fill(appPassword);
    await settings.getByRole('switch', { name: '每天自动同步', exact: true }).click();
    const invalidAddress = 'http://127.0.0.1/dav/';
    await address.fill(invalidAddress);
    await settings.getByRole('button', { name: '保存连接', exact: true }).click();
    await expect(address).toHaveAttribute('aria-invalid', 'true');
    await expect(
      settings.getByRole('alert').filter({ hasText: /请输入.*WebDAV 服务器地址/ }),
    ).toBeVisible();
    await expect(address).toHaveValue(invalidAddress);
    await expect(account).toHaveValue(username);
    expect(await password.evaluate((input: HTMLInputElement) => input.value.length)).toBe(
      appPassword.length,
    );
    expect((await syncState(background)).configured).toBe(false);
    await expect(settings.getByRole('button', { name: '立即同步', exact: true })).toHaveCount(0);
    expect(remote.events).toEqual([]);
    await address.fill(serverAddress);
    await settings.getByRole('button', { name: '保存连接', exact: true }).click();
    await expect(settings.getByRole('button', { name: '立即同步', exact: true })).toBeVisible();
    expect((await syncState(background)).configured).toBe(true);
    expect(remote.events).toEqual([]);
    await settings.getByRole('button', { name: '立即同步', exact: true }).click();
    await expect.poll(async () => (await syncState(background)).status?.lastSuccess).toBeTruthy();
    await expect(settings.getByRole('button', { name: '立即同步', exact: true })).toBeEnabled();
    const firstSync = [
      { method: 'GET', path: remote.filePath, status: 404 },
      { method: 'MKCOL', path: '/dav/RayTab/', status: 201 },
      { method: 'PUT', path: remote.filePath, status: 201 },
    ];
    expect(remote.events.map(({ method, path, status }) => ({ method, path, status }))).toEqual(
      firstSync,
    );
    expect(remote.events.at(-1)?.ifNoneMatch).toBe('*');
    expect(remote.events.at(-1)?.ifMatch).toBeUndefined();
    expect(
      z
        .object({ format: z.literal('raytab-backup'), version: z.literal(4) })
        .parse(JSON.parse(remote.content() ?? '')),
    ).toEqual({ format: 'raytab-backup', version: 4 });

    await newTab.reload();
    const reloaded = await openSettings(newTab, '同步备份');
    await expect(reloaded.getByText('WebDAV 同步', { exact: true })).toBeVisible();
    await expect(reloaded.getByText(/上次成功：/)).toBeVisible();
    await reloaded.getByRole('button', { name: '连接设置', exact: true }).click();
    await expect(reloaded.getByLabel('服务器地址', { exact: true })).toHaveValue(serverAddress);
    await expect(
      reloaded.getByRole('switch', { name: '每天自动同步', exact: true }),
    ).not.toBeChecked();
    const beforeCheck = (await syncState(background)).status?.lastSuccess;
    const beforeContent = remote.content();
    await reloaded.getByRole('button', { name: '立即同步', exact: true }).click();
    await expect
      .poll(async () => (await syncState(background)).status?.lastSuccess)
      .not.toBe(beforeCheck);
    await expect(reloaded.getByRole('button', { name: '立即同步', exact: true })).toBeEnabled();
    const saved = await syncState(background);
    expect(saved.status?.lastSuccess).toBeTruthy();
    expect(saved.status?.lastError).toBeUndefined();
    expect(remote.events.slice(firstSync.length)).toEqual([
      {
        method: 'GET',
        path: remote.filePath,
        status: 304,
        responseBytes: 0,
        ifNoneMatch: '"1"',
        ifMatch: undefined,
      },
    ]);
    expect(remote.content()).toBe(beforeContent);

    await reloaded.getByRole('tab', { name: '图标布局', exact: true }).click();
    const showTitle = reloaded.getByRole('switch', { name: '显示网站标题', exact: true });
    const nextValue = !(await showTitle.isChecked());
    await showTitle.click();
    await expect(reloaded.getByRole('status', { name: '保存状态', exact: true })).toHaveText(
      '已保存',
    );
    await reloaded.getByRole('tab', { name: '同步备份', exact: true }).click();
    await reloaded.getByRole('button', { name: '立即同步', exact: true }).click();
    await expect.poll(() => remote.events.length).toBe(firstSync.length + 3);
    await expect(reloaded.getByRole('button', { name: '立即同步', exact: true })).toBeEnabled();
    expect(
      remote.events
        .slice(firstSync.length + 1)
        .map(({ method, path, status }) => ({ method, path, status })),
    ).toEqual([
      { method: 'GET', path: remote.filePath, status: 200 },
      { method: 'PUT', path: remote.filePath, status: 200 },
    ]);
    expect(remote.events.at(-1)?.ifMatch).toBe('"1"');
    expect(remote.events.at(-1)?.ifNoneMatch).toBeUndefined();
    const changed = z
      .object({
        preferences: z.object({ settings: z.object({ showSiteTitle: z.boolean() }) }),
      })
      .parse(JSON.parse(remote.content() ?? ''));
    expect(changed.preferences.settings.showSiteTitle).toBe(nextValue);
    await expect(reloaded.getByRole('alert')).toHaveCount(0);
  } finally {
    await remote.close();
  }
});

test('WebDAV 权限不足时显示 HTTP 403 和请求方法，保留连接且不写入云端', async ({
  newTab,
  background,
}) => {
  const status = 403;
  const remote = await webDavFixture({ failure: status });
  try {
    const settings = await connect(newTab, remote.url);
    const overview = settings
      .getByRole('region', { name: '同步状态', exact: true })
      .getByRole('status');
    await expect(overview).toHaveText('尚未完成首次同步');
    await settings.getByRole('button', { name: '立即同步', exact: true }).click();
    const error = settings
      .getByRole('alert')
      .filter({ hasText: `HTTP ${status}，GET` })
      .first();
    await expect(error).toBeVisible();
    await expect(error).toContainText('服务器禁止此操作');
    await expect(settings.getByRole('button', { name: '立即同步', exact: true })).toBeEnabled();
    const saved = await syncState(background);
    expect(saved.status?.lastError).toEqual({
      code: 'errors.sync.forbidden',
      values: { status, method: 'GET' },
    });
    expect(saved.status?.lastSuccess).toBeUndefined();
    await expect(overview).toBeVisible();
    await expect(overview).toHaveText('尚未完成首次同步');
    expect(remote.events.map(({ method, path, status }) => ({ method, path, status }))).toEqual([
      { method: 'GET', path: '/dav/raytab.json', status },
    ]);
    expect(remote.content()).toBeUndefined();
  } finally {
    await remote.close();
  }
});
