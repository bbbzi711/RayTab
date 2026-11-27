import { addSite, expect, test } from '../fixtures';
import { openSettings, settle, noHorizontalOverflow } from '../helpers';

test('窄屏可用键盘调整图标大小，首页即时预览且重载保留', async ({ newTab }) => {
  await addSite(newTab, '布局网站', 'https://layout.example.test');
  await newTab.setViewportSize({ width: 320, height: 360 });
  const settings = await openSettings(newTab, '图标布局');
  await settle(newTab);
  await noHorizontalOverflow(settings);
  await expect(settings.getByRole('button', { name: '关闭', exact: true })).toBeInViewport({
    ratio: 1,
  });
  const icon = newTab
    .getByRole('link', { name: '布局网站', exact: true, includeHidden: true })
    .getByTestId('site-icon');
  const before = (await icon.boundingBox())!.width;
  const size = settings.getByRole('slider', { name: '图标大小', exact: true });
  const initial = Number(await size.getAttribute('aria-valuenow'));
  await size.focus();
  await size.press('ArrowRight');
  await expect.poll(async () => (await icon.boundingBox())!.width).toBeGreaterThan(before);
  const saved = Number(await size.getAttribute('aria-valuenow'));
  expect(saved).toBeGreaterThan(initial);
  await expect(settings.getByRole('status', { name: '保存状态', exact: true })).toHaveText(
    '已保存',
  );
  await settings.getByRole('button', { name: '关闭', exact: true }).click();
  await newTab.reload();
  const reopened = await openSettings(newTab, '图标布局');
  await expect(reopened.getByRole('slider', { name: '图标大小', exact: true })).toHaveAttribute(
    'aria-valuenow',
    String(saved),
  );
  await reopened.getByRole('tab', { name: '首页组件', exact: true }).click();
  await expect(reopened.getByRole('tab', { name: '首页组件', exact: true })).toBeFocused();
  await expect(reopened.getByRole('switch', { name: '显示搜索', exact: true })).toBeVisible();
  await expect(reopened.getByRole('switch', { name: '显示时钟', exact: true })).toBeVisible();
  await reopened.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(reopened).not.toBeVisible();
});
