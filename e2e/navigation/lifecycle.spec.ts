import { addSite, expect, test } from '../fixtures';

test('首页与 Popup 保存会刷新其他已打开的新标签页，重载后保留完整网址', async ({
  newTab,
  context,
  extensionId,
}) => {
  const other = await context.newPage();
  await other.goto(`chrome-extension://${extensionId}/newtab.html`);
  await expect(other.getByRole('button', { name: '设置', exact: true })).toBeVisible();

  const url = 'page.example.test/Docs%2FPage?tag=One&tag=two&empty=#Section-2';
  await addSite(newTab, '跨页首页网站', url);
  const saved = other.getByRole('link', { name: '跨页首页网站', exact: true });
  await expect(saved).toHaveAttribute('href', `https://${url}`);

  await context.route('https://popup.example.test/**', (route) => route.abort());
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await popup.getByLabel('名称', { exact: true }).fill('跨页 Popup 网站');
  await popup.getByLabel('网址', { exact: true }).fill('https://popup.example.test');
  await popup.getByRole('button', { name: '添加网站', exact: true }).click();
  await popup.getByRole('button', { name: '以文字占位图标添加', exact: true }).click();
  await expect(popup.getByRole('status').getByText('已添加网站', { exact: true })).toBeVisible();
  await expect(newTab.getByRole('link', { name: '跨页 Popup 网站', exact: true })).toBeVisible();
  await expect(other.getByRole('link', { name: '跨页 Popup 网站', exact: true })).toBeVisible();
  await other.reload();
  await expect(saved).toHaveAttribute('href', `https://${url}`);
  await expect(other.getByRole('button', { name: '进入首页', exact: true })).not.toBeVisible();
  await expect(other.getByRole('link', { name: '跨页 Popup 网站', exact: true })).toBeVisible();
});

test('扩展页面与后台共享 Web Locks，关闭持锁页面后释放', async ({
  newTab,
  context,
  extensionId,
  background,
}) => {
  const contender = await context.newPage();
  await contender.goto(`chrome-extension://${extensionId}/newtab.html`);
  await expect(contender.getByRole('button', { name: '设置', exact: true })).toBeVisible();

  await newTab.evaluate(
    () =>
      new Promise<void>((acquired) => {
        void navigator.locks.request('raytab-sync', async () => {
          acquired();
          await new Promise<void>(() => {});
        });
      }),
  );
  const pageAcquired = await contender.evaluate(() =>
    navigator.locks.request('raytab-sync', { ifAvailable: true }, (lock) => Boolean(lock)),
  );
  const backgroundAcquired = await background.evaluate(() =>
    navigator.locks.request('raytab-sync', { ifAvailable: true }, (lock) => Boolean(lock)),
  );
  expect(pageAcquired).toBe(false);
  expect(backgroundAcquired).toBe(false);

  await newTab.close();
  await expect
    .poll(() =>
      background.evaluate(() =>
        navigator.locks.request('raytab-sync', { ifAvailable: true }, (lock) => Boolean(lock)),
      ),
    )
    .toBe(true);
});
