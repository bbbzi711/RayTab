import type { Locator } from '@playwright/test';
import { expect, test } from '../fixtures';
import { addSite, addGroup, drag } from '../helpers';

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
