import { expect, test } from '../fixtures';
import { deferred, openSettings } from '../helpers';
import { connect } from './connect';
import { webDavFixture } from './webdav-fixture';

test('另一个页面同步时保留配置草稿，完成后可重试保存', async ({ newTab, context }) => {
  const remote = await webDavFixture();
  const release = deferred();
  try {
    const settings = await connect(newTab, remote.url);
    const otherPage = await context.newPage();
    await otherPage.goto(newTab.url());
    const other = await openSettings(otherPage, '同步备份');
    await other.getByRole('button', { name: '连接设置', exact: true }).click();
    const form = other.getByRole('form', { name: '同步连接', exact: true });
    const account = form.getByLabel('用户名', { exact: true });
    await account.fill('replacement-account');
    let waitingForResponse = false;
    await newTab.route(remote.url, async (route) => {
      if (route.request().method() === 'GET') {
        waitingForResponse = true;
        await release.promise;
      }
      await route.continue();
    });
    await settings.getByRole('button', { name: '立即同步', exact: true }).click();
    await expect.poll(() => waitingForResponse).toBe(true);
    await form.getByRole('button', { name: '保存连接', exact: true }).click();
    await expect(form.getByRole('alert')).toContainText('另一个页面正在同步');
    await expect(account).toHaveValue('replacement-account');

    release.resolve();
    await expect(settings.getByText(/上次成功：/)).toBeVisible();
    expect(remote.content()).toBeDefined();
    await form.getByRole('button', { name: '保存连接', exact: true }).click();
    await expect(form).not.toBeVisible();
    await otherPage.reload();
    const saved = await openSettings(otherPage, '同步备份');
    await saved.getByRole('button', { name: '连接设置', exact: true }).click();
    await expect(saved.getByLabel('用户名', { exact: true })).toHaveValue('replacement-account');
  } finally {
    release.resolve();
    await remote.close();
  }
});
