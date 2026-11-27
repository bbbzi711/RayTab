import type { Locator, Page } from '@playwright/test';
import { launchExtensionContext } from '../browser';
import { addSite, expect, test as base } from '../fixtures';
import {
  addGroup,
  encryptGroup,
  noHorizontalOverflow,
  openSettings,
  parseNormalBackup,
  unlockGroup,
} from '../helpers';
import { webDavFixture } from './webdav-fixture';
import { connect } from './connect';

const test = base.extend<{ other: Page }>({
  other: async ({ headless, locale, viewport, extensionId }, use) => {
    const peer = await launchExtensionContext({ headless, locale, viewport });
    try {
      await peer.route(/^https?:\/\//, (route) =>
        new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort(),
      );
      const page = await peer.newPage();
      await page.goto('chrome-extension://' + extensionId + '/newtab.html');
      await page.getByRole('button', { name: '进入首页', exact: true }).click();
      await use(page);
    } finally {
      await peer.close();
    }
  },
});

async function sync(page: Page, settings: Locator) {
  const success = () =>
    page.evaluate(async () => {
      const api = (globalThis as typeof globalThis & { chrome: typeof browser }).chrome;
      const status = (await api.storage.local.get('raytab-sync-status'))['raytab-sync-status'] as
        { lastSuccess?: string } | undefined;
      return status?.lastSuccess;
    });
  const before = await success();
  const button = settings.getByRole('button', { name: '立即同步', exact: true });
  await button.click();
  await expect.poll(success).not.toBe(before);
  await expect(button).toBeEnabled();
}

async function renameSite(page: Page, name: string) {
  await page.getByRole('link', { name: '初始标题', exact: true }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: '编辑网站', exact: true }).click();
  const editor = page.getByRole('dialog', { name: '编辑网站', exact: true });
  await editor.getByLabel('名称', { exact: true }).fill(name);
  await editor.getByRole('button', { name: '保存', exact: true }).click();
  await expect(editor).not.toBeVisible();
}

async function changeTitleAndTheme(page: Page, name: string, theme: string) {
  await renameSite(page, name);
  const settings = await openSettings(page, '主题壁纸');
  await settings.getByRole('button', { name: theme, exact: true }).click();
  await expect(settings.getByRole('status', { name: '保存状态', exact: true })).toHaveText(
    '已保存',
  );
  await settings.getByRole('tab', { name: '同步备份', exact: true }).click();
  return settings;
}

test('两台设备修改同一网站和主题，采用云端且可独立恢复或忽略本机副本', async ({
  newTab,
  extensionId,
  context,
  other,
}) => {
  test.setTimeout(90_000);
  const remote = await webDavFixture();
  const home = 'chrome-extension://' + extensionId + '/newtab.html';
  try {
    await addSite(newTab, '初始标题', 'https://conflict.example.test');
    const first = await connect(newTab, remote.url);
    await sync(newTab, first);
    await first.getByRole('button', { name: '关闭', exact: true }).click();
    const second = await connect(other, remote.url);
    await sync(other, second);
    await second.getByRole('button', { name: '关闭', exact: true }).click();

    const local = await changeTitleAndTheme(newTab, '本机标题', '明亮');
    const cloud = await changeTitleAndTheme(other, '云端标题', '深色');
    await sync(other, cloud);
    await sync(newTab, local);
    await expect(local.getByRole('heading', { name: '可恢复的本机改动' })).toBeVisible();
    await expect(local.getByRole('button', { name: '恢复本机版本' })).toHaveCount(2);
    expect(parseNormalBackup(remote.content()!).data.sites[0].title).toBe('云端标题');
    expect(remote.content()).not.toContain('本机标题');
    await local.getByRole('button', { name: '关闭', exact: true }).click();
    await expect(newTab.getByRole('link', { name: '云端标题' })).toBeVisible();
    await expect(newTab.locator('html')).toHaveAttribute('data-theme', 'dark');

    await newTab.reload();
    await newTab.setViewportSize({ width: 360, height: 760 });
    const reloaded = await openSettings(newTab, '同步备份');
    const title = reloaded.getByRole('group', { name: '云端标题 · 名称', exact: true });
    await expect(title).toContainText('本机标题');
    await noHorizontalOverflow(title);
    await reloaded.getByRole('button', { name: '连接设置', exact: true }).click();
    await reloaded.getByRole('button', { name: '清除连接', exact: true }).click();
    const confirm = newTab.getByRole('alertdialog');
    await expect(confirm).toContainText('可恢复的本机改动');
    await confirm.getByRole('button', { name: '取消', exact: true }).click();
    const connection = reloaded.getByRole('form', { name: '同步连接', exact: true });
    await connection.getByLabel('服务器地址', { exact: true }).fill(remote.url + '.other');
    await connection.getByRole('button', { name: '保存连接', exact: true }).click();
    await expect(confirm).toContainText('可恢复的本机改动');
    await confirm.getByRole('button', { name: '取消', exact: true }).click();
    await connection.getByRole('button', { name: '取消', exact: true }).click();
    const beforeCheck = remote.events.length;
    await sync(newTab, reloaded);
    expect(remote.events.slice(beforeCheck)).toEqual([
      expect.objectContaining({ method: 'GET', status: 304, responseBytes: 0 }),
    ]);
    await expect(title).toBeVisible();

    const observer = await context.newPage();
    await observer.goto(home);
    await expect(observer.getByRole('link', { name: '云端标题', exact: true })).toBeVisible();
    const beforeRestore = remote.events.length;
    const restore = title.getByRole('button', { name: '恢复本机版本' });
    await restore.focus();
    await restore.press('Enter');
    await expect(title).toHaveCount(0);
    await expect(observer.getByRole('link', { name: '本机标题', exact: true })).toBeVisible();
    const theme = reloaded.getByRole('group', { name: '设置 · 主题', exact: true });
    await expect(theme).toContainText('明亮');
    await expect(theme).toContainText('深色');
    await theme.getByRole('button', { name: '忽略' }).click();
    await expect(reloaded.getByRole('heading', { name: '可恢复的本机改动' })).toHaveCount(0);
    await expect(observer.locator('html')).toHaveAttribute('data-theme', 'dark');
    expect(remote.events).toHaveLength(beforeRestore);
    await sync(newTab, reloaded);
    expect(parseNormalBackup(remote.content()!).data.sites[0].title).toBe('本机标题');
    await sync(other, cloud);
    await cloud.getByRole('button', { name: '关闭', exact: true }).click();
    await expect(other.getByRole('link', { name: '本机标题', exact: true })).toBeVisible();
  } finally {
    await remote.close();
  }
});

test('加密冲突在同步时使用云端版本，本机候选仅在解锁并提供同步密码后可恢复', async ({
  newTab,
  other,
}) => {
  test.setTimeout(90_000);
  const remote = await webDavFixture();
  const group = '加密验收分组';
  const vaultPassword = 'device-vault-passphrase';
  const syncPassword = 'session-sync-passphrase';
  const localName = '仅本机保存的私密标题';
  const remoteName = '先上传的私密标题';
  const url = 'https://sealed.example.test/private';
  try {
    await addGroup(newTab, group);
    await encryptGroup(newTab, group, vaultPassword);
    await unlockGroup(newTab, group, vaultPassword);
    await addSite(newTab, '初始标题', url);
    const local = await connect(newTab, remote.url, syncPassword);
    await sync(newTab, local);
    await local.getByRole('button', { name: '关闭', exact: true }).click();

    const cloud = await connect(other, remote.url, syncPassword);
    await cloud.getByRole('button', { name: '恢复', exact: true }).click();
    await cloud.getByRole('button', { name: '云端备份', exact: true }).click();
    await other.getByRole('alertdialog').getByRole('button', { name: '继续', exact: true }).click();
    await expect(cloud.getByText(/上次成功：/)).toBeVisible();
    await other.reload();
    await unlockGroup(other, group, syncPassword);
    await renameSite(other, remoteName);
    await renameSite(newTab, localName);
    await openSettings(other, '同步备份');
    await sync(other, cloud);
    await openSettings(newTab, '同步备份');
    await sync(newTab, local);
    await expect(local.getByRole('heading', { name: '可恢复的本机改动' })).toBeVisible();
    await local.getByRole('button', { name: '关闭', exact: true }).click();
    await expect(newTab.getByRole('link', { name: remoteName, exact: true })).toBeVisible();

    // A new extension page starts locked; clear only the test profile's ephemeral sync password, as on browser restart.
    await newTab.reload();
    const persisted = await newTab.evaluate(async () => {
      const api = (globalThis as typeof globalThis & { chrome: typeof browser }).chrome;
      await api.storage.session.remove('raytab-sync-private-password');
      return JSON.stringify(await api.storage.local.get(null));
    });
    for (const secret of [localName, remoteName, url, syncPassword, vaultPassword]) {
      expect(persisted).not.toContain(secret);
      expect(remote.content()).not.toContain(secret);
    }
    await openSettings(newTab, '同步备份');
    const restore = local.getByRole('button', { name: '恢复本机版本' });
    await expect(restore).toBeDisabled();
    await expect(local).not.toContainText(localName);
    await expect(local).not.toContainText(remoteName);
    await local.getByRole('button', { name: '关闭', exact: true }).click();
    await unlockGroup(newTab, group, vaultPassword);
    await openSettings(newTab, '同步备份');
    await expect(restore).toBeDisabled();
    await local.getByRole('button', { name: '连接设置', exact: true }).click();
    const form = local.getByRole('form', { name: '同步连接', exact: true });
    await form.getByLabel('加密分组同步密码', { exact: true }).fill(syncPassword);
    await form.getByRole('button', { name: '保存连接', exact: true }).click();
    await expect(restore).toBeEnabled();
    const beforeRestore = remote.events.length;
    await restore.click();
    await expect(restore).toHaveCount(0);
    expect(remote.events).toHaveLength(beforeRestore);
    await local.getByRole('button', { name: '关闭', exact: true }).click();
    await expect(newTab.getByRole('link', { name: localName, exact: true })).toBeVisible();
    await openSettings(newTab, '同步备份');
    await sync(newTab, local);
    await sync(other, cloud);
    await cloud.getByRole('button', { name: '关闭', exact: true }).click();
    await expect(other.getByRole('link', { name: localName, exact: true })).toBeVisible();
    expect(remote.content()).not.toContain(localName);
  } finally {
    await remote.close();
  }
});
