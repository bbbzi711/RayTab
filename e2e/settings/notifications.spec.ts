import type { Locator, Page } from '@playwright/test';
import { expect, test } from '../fixtures';
import { noHorizontalOverflow, openSettings, settle } from '../helpers';
import { appPassword, username, webDavFixture } from '../sync/webdav-fixture';

async function assertNotificationUsable(notification: Locator, page: Page) {
  await expect(notification).toBeVisible();
  await settle(page);
  await expect(notification).toBeInViewport({ ratio: 1 });
  await noHorizontalOverflow(notification);
  const bounds = (await notification.boundingBox())!;
  // Notifications belong in the upper area, without fixing the theme's padding or coordinates.
  expect(bounds.y + bounds.height).toBeLessThan(page.viewportSize()!.height / 3);
  await expect
    .poll(() =>
      notification.evaluate((node) => {
        const rect = node.getBoundingClientRect();
        return [0.25, 0.5, 0.75].every((x) =>
          node.contains(
            document.elementFromPoint(rect.x + rect.width * x, rect.y + rect.height / 2),
          ),
        );
      }),
    )
    .toBe(true);
}

test('宽屏和窄屏上的失败通知不遮挡操作，清除连接可取消', async ({ newTab }) => {
  const remote = await webDavFixture({ failure: 401 });
  try {
    await newTab.setViewportSize({ width: 1280, height: 800 });
    const settings = await openSettings(newTab, '同步备份');
    await settings.getByRole('button', { name: '连接云端', exact: true }).click();
    await settings.getByLabel('服务器地址', { exact: true }).fill(remote.url);
    await settings.getByLabel('用户名', { exact: true }).fill(username);
    await settings.getByLabel('密码', { exact: true }).fill(appPassword);
    await settings.getByRole('switch', { name: '每天自动同步', exact: true }).click();
    await settings.getByRole('button', { name: '保存连接', exact: true }).click();
    const sync = settings.getByRole('button', { name: '立即同步', exact: true });
    await expect(sync).toBeEnabled();
    const notifications = newTab
      .getByRole('region', { name: /^Notifications/, includeHidden: true })
      .getByRole('listitem', { includeHidden: true });
    await expect(notifications).toHaveCount(0);
    await sync.click();
    const failure = notifications.filter({ hasText: /WebDAV 认证失败.*HTTP 401，GET/ });
    await expect(failure).toHaveCount(1);
    await failure.hover();
    for (const viewport of [
      { width: 1280, height: 800 },
      { width: 320, height: 640 },
    ]) {
      await newTab.setViewportSize(viewport);
      await assertNotificationUsable(failure, newTab);
      await sync.click({ trial: true });
    }
    await expect(failure).toBeVisible();
    await settings.getByRole('button', { name: '恢复', exact: true }).click();
    await expect(settings.getByRole('button', { name: '云端备份', exact: true })).toBeEnabled();
    await settings.getByRole('button', { name: '连接设置', exact: true }).click();
    await expect(
      settings.getByRole('button', { name: '用本机数据替换云端', exact: true }),
    ).toBeEnabled();
    await settings.getByRole('button', { name: '清除连接', exact: true }).click();
    const confirmation = newTab.getByRole('alertdialog');
    await expect(confirmation).toBeInViewport({ ratio: 1 });
    await noHorizontalOverflow(confirmation);
    await expect
      .poll(() => confirmation.evaluate((node) => node.contains(document.activeElement)))
      .toBe(true);
    await confirmation.getByRole('button', { name: '取消', exact: true }).click();
    await expect(confirmation).not.toBeVisible();
    await expect(settings).toBeVisible();
    await expect(sync).toBeEnabled();
  } finally {
    await remote.close();
  }
});

test('Popup 失败通知在滚动后仍可读，表单和主操作保持可用', async ({ context, extensionId }) => {
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 350, height: 420 });
  await popup.emulateMedia({ colorScheme: 'dark' });
  await popup.addInitScript(() => {
    const api = (globalThis as typeof globalThis & { chrome: typeof browser }).chrome;
    api.tabs.create = () => Promise.reject(new Error('errors.invalidInput'));
  });
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await popup.getByLabel('名称', { exact: true }).fill('失败后保留的草稿');
  await popup.getByRole('button', { name: '打开主页', exact: true }).click();
  const notification = popup
    .getByRole('region', { name: /^Notifications/, includeHidden: true })
    .getByRole('listitem', { includeHidden: true })
    .last();
  await notification.hover();
  await assertNotificationUsable(notification, popup);
  await popup.getByLabel('名称', { exact: true }).scrollIntoViewIfNeeded();
  await assertNotificationUsable(notification, popup);
  await expect(popup.getByLabel('名称', { exact: true })).toHaveValue('失败后保留的草稿');
  await popup.getByRole('button', { name: '添加网站', exact: true }).click({ trial: true });
});
