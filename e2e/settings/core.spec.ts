import { expect, test } from '../fixtures';
import { addSite, openSettings } from '../helpers';

test('all four settings tabs are available and layout changes render on the grid and survive reload', async ({
  newTab: page,
}) => {
  await addSite(page, 'Preview', 'https://layout.example.test');
  const settings = await openSettings(page, '布局');
  await expect(settings.getByRole('tab')).toHaveText(['外观', '布局', '常规', '数据']);
  const size = settings.getByRole('slider', { name: '图标大小' });
  const initial = await size.getAttribute('aria-valuenow');
  const icon = page
    .getByRole('link', { name: 'Preview', includeHidden: true })
    .getByTestId('site-icon');
  const grid = page.getByTestId('site-navigation').locator('.site-grid');
  const columns = () =>
    grid.evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(' ').length);
  // Keep the pointer down to observe the live preview before the slider commits.
  await size.scrollIntoViewIfNeeded();
  const thumb = await size.boundingBox();
  if (!thumb) throw new Error('Icon size slider must be visible');
  const x = thumb.x + thumb.width / 2;
  const y = thumb.y + thumb.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 36, y, { steps: 5 });
  await expect(size).not.toHaveAttribute('aria-valuenow', initial!);
  const pixels = await size.getAttribute('aria-valuenow');
  await expect(icon).toHaveCSS('width', pixels + 'px');
  await page.mouse.up();
  await settings.getByRole('button', { name: '圆形', exact: true }).click();
  await expect(icon).toHaveCSS('border-radius', '50%');
  await expect.poll(columns).toBeGreaterThan(4);
  await settings.getByRole('slider', { name: '每行最多' }).press('Home');
  await expect.poll(columns).toBe(4);
  await settings.getByRole('button', { name: '关闭' }).click();
  await page.reload();
  await expect(icon).toHaveCSS('width', pixels + 'px');
  await expect(icon).toHaveCSS('border-radius', '50%');
  await expect.poll(columns).toBe(4);
  await openSettings(page, '布局');
  await expect(size).toHaveAttribute('aria-valuenow', pixels!);
  await expect(settings.getByRole('slider', { name: '每行最多' })).toHaveAttribute(
    'aria-valuenow',
    '4',
  );
  await expect(settings.getByRole('button', { name: '圆形' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test('theme and gradient wallpaper are applied to the page and persist', async ({
  newTab: page,
}) => {
  const settings = await openSettings(page, '外观');
  await settings.getByRole('button', { name: '深色', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await settings.getByRole('button', { name: '渐变纯色', exact: true }).click();
  const swatch = settings.getByRole('button', { name: '渐变背景 2', exact: true });
  const gradient = await swatch.evaluate((node) => getComputedStyle(node).backgroundImage);
  expect(gradient).toContain('gradient(');
  await swatch.click();
  const wallpaper = page.locator('.page-background');
  await expect(wallpaper).toHaveCSS('background-image', gradient);
  await settings.getByRole('button', { name: '关闭' }).click();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(wallpaper).toHaveCSS('background-image', gradient);
  await openSettings(page, '外观');
  await expect(swatch).toHaveAttribute('aria-pressed', 'true');
});

test('preferences disclose search engines and persist the selected language', async ({
  newTab: page,
}) => {
  const settings = await openSettings(page, '常规');
  const disclosure = settings.getByRole('button', { name: '管理搜索引擎' });
  const addEngine = settings.getByRole('button', { name: '添加搜索引擎' });
  await expect(disclosure).toHaveAttribute('aria-expanded', 'false');
  await expect(addEngine).toBeHidden();
  await disclosure.click();
  await expect(disclosure).toHaveAttribute('aria-expanded', 'true');
  await expect(addEngine).toBeVisible();
  await expect(settings.getByText('Google', { exact: true })).toBeVisible();
  await disclosure.click();
  await expect(addEngine).toBeHidden();
  await settings.getByRole('combobox', { name: '语言' }).click();
  await page.getByRole('option', { name: 'English' }).click();
  const translated = page.getByRole('dialog', { name: 'Settings', exact: true });
  await translated.getByRole('button', { name: 'Close', exact: true }).click();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeVisible();
});
