import { expect, test } from '../fixtures';
import { openSettings, settle } from '../helpers';

test('设置抽屉覆盖首页且不改变几何位置，关闭按钮、Esc 和外部点击均恢复焦点', async ({ newTab }) => {
  await newTab.setViewportSize({ width: 1440, height: 900 });
  await settle(newTab);
  const trigger = newTab.getByRole('button', { name: '设置', exact: true });
  const drawer = newTab.getByRole('dialog', { name: '设置', exact: true });
  const elements = [
    newTab.getByRole('region', { name: '时钟', exact: true, includeHidden: true }),
    newTab.getByRole('search', { includeHidden: true }),
    newTab.getByTestId('site-navigation'),
  ];
  const geometry = () => Promise.all(elements.map((element) => element.boundingBox()));
  const before = await geometry();
  expect(before.every(Boolean)).toBe(true);

  await openSettings(newTab, '通用');
  await settle(newTab);
  const bounds = (await drawer.boundingBox())!;
  const viewport = newTab.viewportSize()!;
  expect(bounds.x).toBeGreaterThan(0);
  expect(bounds.x + bounds.width).toBeCloseTo(viewport.width, 0);
  expect(bounds.y).toBe(0);
  expect(bounds.height).toBe(viewport.height);
  const overlay = newTab.locator('[data-slot="dialog-overlay"]');
  await expect(overlay).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(overlay).toHaveCSS('backdrop-filter', 'none');

  for (const method of ['button', 'escape', 'outside']) {
    if (method !== 'button') await openSettings(newTab, '通用');
    expect(await geometry()).toEqual(before);

    if (method === 'button')
      await drawer.getByRole('button', { name: '关闭', exact: true }).click();
    else if (method === 'escape') await newTab.keyboard.press('Escape');
    else await newTab.mouse.click(bounds.x / 2, viewport.height / 2);
    await expect(drawer).not.toBeVisible();
    await settle(newTab);
    expect(await geometry()).toEqual(before);
    await expect(trigger).toBeFocused();
  }
});

test('设置抽屉保持键盘焦点，嵌套选择及输入法 Escape 不误关闭', async ({ newTab }) => {
  const drawer = await openSettings(newTab, '通用');
  await settle(newTab);
  const general = drawer.getByRole('tab', { name: '通用', exact: true });
  await expect(general).toBeFocused();
  await general.press('ArrowUp');
  await expect(drawer.getByRole('tab', { name: '同步备份', exact: true })).toBeFocused();
  await newTab.keyboard.press('Home');
  await expect(general).toBeFocused();

  const close = drawer.getByRole('button', { name: '关闭', exact: true });
  await close.focus();
  await close.press('Shift+Tab');
  await expect(close).not.toBeFocused();
  await expect
    .poll(() => drawer.evaluate((node) => node.contains(document.activeElement)))
    .toBe(true);
  await newTab.keyboard.press('Tab');
  await expect(close).toBeFocused();

  const language = drawer.getByRole('combobox', { name: '语言', exact: true });
  await language.click();
  await expect(newTab.getByRole('listbox')).toBeVisible();
  await newTab.keyboard.press('Escape');
  await expect(newTab.getByRole('listbox')).not.toBeVisible();
  await expect(drawer).toBeVisible();
  await expect(language).toBeFocused();
  await language.dispatchEvent('keydown', { key: 'Escape', code: 'Escape', isComposing: true });
  await settle(newTab);
  await expect(drawer).toBeVisible();
  await expect(language).toBeFocused();
  await language.press('Escape');
  await expect(drawer).not.toBeVisible();
  await expect(newTab.getByRole('button', { name: '设置', exact: true })).toBeFocused();
});
