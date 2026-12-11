import { curatedHostnames } from '../src/features/navigation/curated-icons';
import { test, expect } from './fixtures';
import { addSite, openSettings } from './helpers';

test('bookmark hydration validates and decodes every curated SVG offline', async ({
  newTab: page,
}, testInfo) => {
  const hosts = [...curatedHostnames()];
  // The real bookmark pipeline calls validateSvgImage with the browser's native XML parser.
  const session = await page.context().newCDPSession(page);
  let parsedCatalog = false;
  session.on('Debugger.scriptParsed', ({ url }) => {
    if (url.includes('/chunks/curated-icons-')) parsedCatalog = true;
  });
  await session.send('Debugger.enable');
  expect(parsedCatalog).toBe(false);
  const settings = await openSettings(page, '数据');
  await settings.getByRole('button', { name: '导入书签' }).click();
  await settings.getByLabel('书签 HTML 文件').setInputFiles({
    name: 'icons.html',
    mimeType: 'text/html',
    buffer: Buffer.from(
      '<DL>' + hosts.map((host) => `<DT><A HREF="https://${host}">${host}</A>`).join('') + '</DL>',
    ),
  });
  await settings.getByRole('button', { name: '预览文件' }).click();
  await settings.getByRole('button', { name: '确认导入' }).click();
  await expect(settings.getByRole('button', { name: '确认导入' })).toBeHidden();
  await settings.getByRole('button', { name: '关闭' }).click();
  const icons = page
    .getByTestId('site-navigation')
    .locator('a .icon-artwork:not([data-artwork-pending]) img');
  await expect(icons).toHaveCount(hosts.length, { timeout: 20_000 });
  expect(parsedCatalog).toBe(true);
  expect(
    await icons.evaluateAll((all) =>
      all.every((el) => el instanceof HTMLImageElement && el.naturalWidth === 128),
    ),
  ).toBe(true);
  for (const [host, color] of [
    ['github.com', 'rgb(24, 24, 27)'],
    ['zhihu.com', 'rgb(0, 132, 255)'],
    ['youtube.com', 'rgb(255, 255, 255)'],
  ]) {
    await expect(
      page.getByRole('link', { name: host, exact: true }).getByTestId('site-icon'),
    ).toHaveCSS('background-color', color);
  }
  await page.setViewportSize({ width: 1440, height: 3200 });
  await testInfo.attach('curated-icons', {
    body: await page.getByTestId('site-navigation').screenshot(),
    contentType: 'image/png',
  });
  parsedCatalog = false;
  await page.reload();
  await expect(icons).toHaveCount(hosts.length, { timeout: 20_000 });
  expect(parsedCatalog).toBe(false);
  await session.detach();
});

test('refresh switches a saved curated SVG to an official small bitmap, respecting manual color', async ({
  newTab: page,
  context,
}) => {
  const url = 'https://github.com/';
  // An isolated, deterministic 32px official image exercises the SVG quality guard.
  const png = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 32;
    c.getContext('2d')!.fillRect(0, 0, 32, 32);
    return c.toDataURL().split(',')[1];
  });
  await addSite(page, 'Saved GitHub', url);
  await page.reload();
  const link = page.getByRole('link', { name: 'Saved GitHub' });
  await expect(link.getByTestId('site-icon')).toHaveCSS('background-color', 'rgb(24, 24, 27)');
  await link.click({ button: 'right' });
  await page.getByRole('menuitem', { name: '编辑网站', exact: true }).click();
  const editor = page.getByRole('dialog', { name: '编辑网站' });
  const refresh = editor.getByRole('button', { name: '获取网站图标' });
  await context.route('https://github.com/**', (route) =>
    route.request().url().endsWith('/logo.png')
      ? route.fulfill({ contentType: 'image/png', body: Buffer.from(png, 'base64') })
      : route.request().url() === url
        ? route.fulfill({ contentType: 'text/html', body: '<link rel="icon" href="/logo.png">' })
        : route.fulfill({ status: 404, body: '' }),
  );
  await refresh.click();
  await expect(editor.getByRole('button', { name: '自动配色' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const artwork = editor.getByTestId('site-icon').locator('.icon-artwork');
  await expect(artwork).toHaveAttribute('data-artwork-tile', 'true');
  await editor.getByRole('button', { name: '蓝色', exact: true }).click();
  await refresh.click();
  await expect(artwork).not.toHaveAttribute('data-artwork-tile', 'true');
  await expect(editor.getByTestId('site-icon')).toHaveCSS('background-color', 'rgb(22, 119, 255)');
  await editor.getByRole('button', { name: '自动配色', exact: true }).click();
  await expect(editor.getByTestId('site-icon')).toHaveCSS('background-color', 'rgb(24, 24, 27)');
  await editor.getByRole('button', { name: '蓝色', exact: true }).click();
  await refresh.click();
  await expect(artwork).toHaveAttribute('data-artwork-tile', 'true');
  await expect(editor.getByTestId('site-icon')).toHaveCSS('background-color', 'rgb(22, 119, 255)');
  await editor.getByLabel(/^网址/).fill('https://react.dev/');
  await expect(editor.getByTestId('site-icon')).toHaveCSS('background-color', 'rgb(32, 35, 42)');
});
