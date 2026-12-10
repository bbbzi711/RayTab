import type { Locator, Page } from '@playwright/test';
import { expect } from './fixtures';

export async function openSettings(page: Page, category: string) {
  await page.getByRole('button', { name: '设置', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  await dialog.getByRole('tab', { name: category, exact: true }).click();
  return dialog;
}

export async function addGroup(page: Page, name: string) {
  await page.getByRole('button', { name: '添加分组', exact: true }).click();
  const naming = page.getByRole('dialog', { name: '新建分组', exact: true });
  await expect(naming.getByLabel('名称', { exact: true })).toBeFocused();
  await naming.getByLabel('名称', { exact: true }).fill(name);
  await naming.getByLabel('名称', { exact: true }).press('Enter');
  await expect(naming).not.toBeVisible();
}

export async function addSite(page: Page, title: string, url: string) {
  await page.getByRole('button', { name: '添加网站', exact: true }).click();
  const editor = page.getByRole('dialog', { name: '添加网站', exact: true });
  await editor.getByLabel('名称', { exact: true }).fill(title);
  await editor.getByLabel(/^网址/).fill(url);
  await editor.getByRole('button', { name: '保存', exact: true }).click();
  await expect(editor).not.toBeVisible();
  await expect(page.getByRole('link', { name: title, exact: true })).toBeVisible();
}

export async function drag(page: Page, source: Locator, target: Locator, horizontal = 0.5) {
  const from = await source.boundingBox();
  const to = await target.boundingBox();
  if (!from || !to) throw new Error('Drag source and target must be visible.');
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 10, from.y + from.height / 2, { steps: 3 });
  await page.mouse.move(to.x + to.width * horizontal, to.y + to.height / 2, { steps: 20 });
  await page.mouse.up();
  // dnd-kit retains its capture-phase click suppression for 50 ms after pointerup.
  await page.waitForTimeout(60);
}
