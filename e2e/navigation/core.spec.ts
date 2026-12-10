import type { Locator } from '@playwright/test';
import { expect, test } from '../fixtures';
import { addSite, addGroup, drag, openSettings } from '../helpers';

function names(items: Locator) {
  return items.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')));
}

test('a site can be edited, deleted and restored with its exact URL', async ({ newTab: page }) => {
  const url = 'https://docs.example.test/Api?tag=One#Intro';
  await addSite(page, 'Notes', url);
  const original = page.getByRole('link', { name: 'Notes', exact: true });
  await original.click({ button: 'right' });
  await page.getByRole('menuitem', { name: '编辑网站' }).click();
  const editor = page.getByRole('dialog', { name: '编辑网站' });
  await editor.getByLabel('名称', { exact: true }).fill('API docs');
  await editor.getByRole('button', { name: '保存' }).click();
  const edited = page.getByRole('link', { name: 'API docs' });
  await expect(edited).toHaveAttribute('href', url);
  await expect(original).toHaveCount(0);
  await edited.click({ button: 'right' });
  await page.getByRole('menuitem', { name: '删除', exact: true }).click();
  await expect(edited).toHaveCount(0);
  await page.getByRole('button', { name: '撤销' }).click();
  await expect(edited).toBeVisible();
  await page.reload();
  await expect(edited).toHaveAttribute('href', url);
});

test('dragging to the edge reorders sites and dragging to the center creates a folder that can be dissolved and restored', async ({
  newTab: page,
}) => {
  const a = '网站甲',
    b = '网站乙';
  await addSite(page, a, 'https://first.example.test');
  await addSite(page, b, 'https://second.example.test');
  const first = page.getByRole('link', { name: a });
  const second = page.getByRole('link', { name: b });
  const ordered = () => names(first.or(second));
  await expect.poll(ordered).toEqual([a, b]);
  await drag(page, first, second, 0.1);
  await expect.poll(ordered).toEqual([b, a]);
  await drag(page, first, second);
  const contents = page.getByRole('dialog');
  const rename = contents.getByRole('textbox', { name: '重命名文件夹' });
  await rename.fill('Resources');
  await rename.press('Enter');
  await expect.poll(() => names(contents.getByRole('link'))).toEqual([b, a]);
  await contents.getByRole('button', { name: '关闭' }).click();
  const folder = page.getByRole('button', { name: 'Resources', exact: true });
  await folder.click({ button: 'right' });
  await page.getByRole('menuitem', { name: '解散' }).click();
  await expect(folder).toHaveCount(0);
  await expect.poll(ordered).toEqual([b, a]);
  await page.getByRole('button', { name: '撤销' }).click();
  await expect(folder).toBeVisible();
  await page.reload();
  await folder.click();
  await expect.poll(() => names(contents.getByRole('link'))).toEqual([b, a]);
});

test('a renamed group keeps its drag position and receives a site via the move submenu', async ({
  newTab: page,
}) => {
  const url = 'https://move.example.test/research';
  await addSite(page, 'Paper', url);
  await addGroup(page, 'Work');
  const rail = page.getByRole('navigation', { name: '分组导航' });
  const home = rail.getByRole('button', { name: '主页', exact: true });
  await rail.getByRole('button', { name: 'Work', exact: true }).dblclick();
  const rename = rail.getByRole('textbox');
  await rename.fill('Research');
  await rename.press('Enter');
  const group = rail.getByRole('button', { name: 'Research', exact: true });
  await expect.poll(() => names(home.or(group))).toEqual(['主页', 'Research']);
  await drag(page, group, home);
  await expect.poll(() => names(home.or(group))).toEqual(['Research', '主页']);
  await home.click();
  const site = page.getByRole('link', { name: 'Paper' });
  await site.click({ button: 'right' });
  await page.getByRole('menuitem', { name: '移动', exact: true }).hover();
  await page.getByRole('menuitem', { name: 'Research', exact: true }).click();
  await expect(site).toHaveCount(0);
  await group.click();
  await expect(site).toHaveAttribute('href', url);
  await page.reload();
  await expect.poll(() => names(home.or(group))).toEqual(['Research', '主页']);
  await expect(site).toHaveAttribute('href', url);
});

test('the side rail stays viewport-centered and clear of a scrolling grid across focus mode', async ({
  newTab: page,
}) => {
  await page.setViewportSize({ width: 800, height: 600 });
  const settings = await openSettings(page, '数据');
  const bookmarks = Array.from(
    { length: 26 },
    (_, i) => `<DT><A HREF="https://rail.example.test/${i}">Site ${i}</A>`,
  );
  await settings.getByRole('button', { name: '导入书签' }).click();
  await settings.getByLabel('书签 HTML 文件').setInputFiles({
    name: 'rail.html',
    mimeType: 'text/html',
    buffer: Buffer.from('<!DOCTYPE NETSCAPE-Bookmark-file-1><DL>' + bookmarks.join('') + '</DL>'),
  });
  await settings.getByRole('button', { name: '预览文件' }).click();
  await settings.getByRole('button', { name: '确认导入' }).click();
  await expect(settings.getByRole('button', { name: '确认导入' })).toBeHidden();
  await settings.getByRole('button', { name: '关闭' }).click();

  const rail = page.locator('.home-group-rail');
  const grid = page.getByTestId('site-navigation');
  await expect(grid.getByRole('link')).toHaveCount(26);
  for (const side of ['left', 'right'] as const) {
    if (side === 'right') {
      await openSettings(page, '布局');
      await settings.getByRole('button', { name: '右侧', exact: true }).click();
      await settings.getByRole('button', { name: '关闭' }).click();
    }
    await grid.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    expect(await grid.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    const checkPosition = async () => {
      const box = await rail.boundingBox();
      const gridBox = await grid.boundingBox();
      expect(box).toBeTruthy();
      expect(gridBox).toBeTruthy();
      expect(box!.y + box!.height / 2).toBeCloseTo(300, 0);
      if (side === 'left') {
        expect(box!.x).toBe(16);
        expect(box!.x + box!.width).toBeLessThan(gridBox!.x);
      } else {
        expect(box!.x + box!.width).toBe(784);
        expect(gridBox!.x + gridBox!.width).toBeLessThan(box!.x);
      }
    };
    await checkPosition();
    await page.getByRole('button', { name: '进入简洁模式' }).click();
    await expect(rail).toBeHidden();
    await expect(grid).toBeHidden();
    await page.getByRole('button', { name: '展开导航' }).click();
    await expect(rail).toBeVisible();
    await checkPosition();
  }
});

test('changing the URL during icon discovery saves only the new site and its artwork', async ({
  newTab: page,
  context,
}) => {
  const slow = 'https://slow.example.test/';
  const next = 'https://art.example.test/';
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await context.route(slow, async (route) => {
    await gate;
    await route.fulfill({ contentType: 'text/html', body: '<title>Old site</title>' });
  });
  await context.route(next, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<title>New site</title><link rel="icon" href="/mark.svg">',
    }),
  );
  await context.route(next + 'mark.svg', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#47b"/></svg>',
    }),
  );
  await page.getByRole('button', { name: '添加网站', exact: true }).click();
  const editor = page.getByRole('dialog', { name: '添加网站' });
  const address = editor.getByLabel(/^网址/);
  const firstRequest = page.waitForRequest(slow);
  try {
    await address.fill(slow);
    await firstRequest;
    await address.fill(next);
    await expect(editor.getByLabel('名称', { exact: true })).toHaveValue('New site');
  } finally {
    release();
  }
  await editor.getByRole('button', { name: '保存', exact: true }).click();
  const link = page.getByRole('link', { name: 'New site', exact: true });
  await expect(link).toHaveAttribute('href', next);
  await page.reload();
  await expect(link.locator('img')).toBeVisible();
  await expect
    .poll(() =>
      link
        .locator('img')
        .evaluate((image) => (image instanceof HTMLImageElement ? image.naturalWidth : 0)),
    )
    .toBeGreaterThan(0);
});
