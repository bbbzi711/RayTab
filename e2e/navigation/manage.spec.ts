import { seedLargeNavigation } from '../storage/inspect';
import { addSite, expect, test } from '../fixtures';
import { addGroup, settle, noHorizontalOverflow, openDesktopMenu } from '../helpers';
test('键盘和右键均可编辑网站，取消保留原值，保存与重载保留修改', async ({ newTab }) => {
  await addSite(newTab, '菜单网站', 'https://menu.example.test/path?q=1#fragment');
  const site = newTab.getByRole('link', { name: '菜单网站', exact: true });
  await site.focus();
  await site.press('Shift+F10');
  const menu = newTab.getByRole('menu');
  await expect(menu).toBeVisible();
  await menu.press('Escape');
  await expect(site).toBeFocused();
  await site.press('Shift+F10');
  await newTab.getByRole('menuitem', { name: '编辑网站', exact: true }).click();
  const editor = newTab.getByRole('dialog', { name: '编辑网站', exact: true });
  await expect(editor.getByLabel('网址', { exact: true })).toBeFocused();
  await editor.getByLabel('名称', { exact: true }).fill('取消的名字');
  await editor.getByRole('button', { name: '取消', exact: true }).click();
  await newTab
    .getByRole('alertdialog')
    .getByRole('button', { name: '放弃更改', exact: true })
    .click();
  await expect(site).toBeVisible();
  await site.click({ button: 'right' });
  await newTab.getByRole('menuitem', { name: '编辑网站', exact: true }).click();
  await editor.getByLabel('名称', { exact: true }).fill('更新的网站');
  await editor.getByRole('button', { name: '保存', exact: true }).click();
  await expect(editor).not.toBeVisible();
  await newTab.reload();
  await expect(newTab.getByRole('link', { name: '更新的网站', exact: true })).toHaveAttribute(
    'href',
    'https://menu.example.test/path?q=1#fragment',
  );
});

test('简洁模式桌面空白可打开设置，搜索输入保留原生右键行为', async ({ newTab }) => {
  await openDesktopMenu(newTab);
  await newTab.getByRole('menuitem', { name: '进入简洁模式', exact: true }).click();
  await openDesktopMenu(newTab);
  await newTab.getByRole('menuitem', { name: '设置', exact: true }).click();
  const settings = newTab.getByRole('dialog', { name: '设置', exact: true });
  await settings.getByRole('tab', { name: '主题壁纸', exact: true }).click();
  await expect(settings.getByRole('toolbar', { name: '主题', exact: true })).toBeVisible();
  await settings.getByRole('button', { name: '关闭', exact: true }).click();
  const input = newTab.getByRole('textbox', { name: '搜索内容', exact: true });
  const prevented = await input.evaluate((element) => {
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    element.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(prevented).toBe(false);
});

test('窄屏删除长名称的网站时可读完整名称，取消保留，确认后重载仍然删除', async ({ newTab }) => {
  const name = 'W'.repeat(80);
  await addSite(newTab, name, 'https://github.com/extreme');
  await newTab.setViewportSize({ width: 320, height: 360 });
  const site = newTab.getByRole('link', { name, exact: true });
  await site.click({ button: 'right' });
  await newTab.getByRole('menuitem', { name: '删除', exact: true }).click();
  const confirmation = newTab.getByRole('alertdialog');
  await settle(newTab);
  await expect(confirmation).toContainText(name);
  await noHorizontalOverflow(confirmation);
  await noHorizontalOverflow(confirmation.getByText(name));

  await confirmation.getByRole('button', { name: '取消', exact: true }).click();
  await expect(site).toBeVisible();
  await site.click({ button: 'right' });
  await newTab.getByRole('menuitem', { name: '删除', exact: true }).click();
  await confirmation.getByRole('button', { name: '删除', exact: true }).click();
  await expect(site).toHaveCount(0);
  await newTab.reload();
  await expect(newTab.getByRole('button', { name: '设置', exact: true })).toBeVisible();
  await expect(site).toHaveCount(0);
});

test('窄屏网站表单直接保存到当前文件夹，编辑与重载保持位置', async ({ newTab }) => {
  const groupName = 'W'.repeat(80);
  const folderName = '网站位置测试';
  await addGroup(newTab, groupName);
  await newTab.getByRole('button', { name: groupName, exact: true }).click();
  await openDesktopMenu(newTab);
  await newTab.getByRole('menuitem', { name: '新建文件夹', exact: true }).click();
  const naming = newTab.getByRole('dialog', { name: '新建文件夹', exact: true });
  await naming.getByLabel('名称', { exact: true }).fill(folderName);
  await naming.getByRole('button', { name: '保存', exact: true }).click();
  await expect(naming).not.toBeVisible();

  await newTab.setViewportSize({ width: 320, height: 360 });
  const folderCard = newTab.getByRole('button', { name: folderName, exact: true });
  await folderCard.click();
  const folder = newTab.getByRole('dialog', { name: folderName, exact: true });
  await folder.getByRole('button', { name: '添加网站', exact: true }).click();
  const editor = newTab.getByRole('dialog', { name: '添加网站', exact: true });
  await settle(newTab);
  await noHorizontalOverflow(editor);
  await expect(editor.getByLabel('存入位置', { exact: true })).toHaveCount(0);
  await expect(editor.getByLabel('网址', { exact: true })).toBeFocused();
  await newTab.keyboard.press('Tab');
  await expect(editor.getByLabel('名称', { exact: true })).toBeFocused();
  await editor.getByRole('radio', { name: '文字图标', exact: true }).click();
  await editor.getByLabel('网址', { exact: true }).fill('https://folder.example.test/');
  await editor.getByLabel('名称', { exact: true }).fill('文件夹网站');
  await editor.getByRole('button', { name: '保存', exact: true }).click();
  await expect(editor).not.toBeVisible();

  await folder.getByRole('link', { name: '文件夹网站', exact: true }).click({ button: 'right' });
  await newTab.getByRole('menuitem', { name: '编辑网站', exact: true }).click();
  const edit = newTab.getByRole('dialog', { name: '编辑网站', exact: true });
  await expect(edit.getByLabel('存入位置', { exact: true })).toHaveCount(0);
  await edit.getByLabel('名称', { exact: true }).fill('修改后的文件夹网站');
  await edit.getByRole('button', { name: '保存', exact: true }).click();
  await expect(edit).not.toBeVisible();
  await folder.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(folder).not.toBeVisible();
  await expect(newTab.getByRole('link', { name: '修改后的文件夹网站', exact: true })).toHaveCount(
    0,
  );
  await newTab.reload();
  await folderCard.click();
  await expect(
    folder.getByRole('link', { name: '修改后的文件夹网站', exact: true }),
  ).toHaveAttribute('href', 'https://folder.example.test/');
});

test('Esc 只关闭最上层设置和菜单，保留底层整理选择', async ({ newTab }) => {
  await addSite(newTab, '整理选择网站', 'https://selection.example.test');
  await openDesktopMenu(newTab);
  await newTab.getByRole('menuitem', { name: '整理', exact: true }).click();
  const selected = newTab.getByRole('button', { name: '整理选择网站', exact: true });
  await selected.click();
  await expect(selected).toHaveAttribute('aria-pressed', 'true');
  await newTab.getByRole('button', { name: '设置', exact: true }).click();
  const settings = newTab.getByRole('dialog', { name: '设置', exact: true });
  await expect(settings).toBeVisible();
  await settings.press('Escape');
  await expect(settings).not.toBeVisible();
  await expect(selected).toHaveAttribute('aria-pressed', 'true');
  await expect(newTab.getByRole('button', { name: '完成', exact: true })).toBeVisible();
  await newTab.getByRole('button', { name: '切换搜索引擎', exact: true }).click();
  const menu = newTab.getByRole('menu');
  await menu.press('Escape');
  await expect(menu).not.toBeVisible();
  await expect(selected).toHaveAttribute('aria-pressed', 'true');
  await newTab.getByRole('button', { name: '完成', exact: true }).focus();
  await settle(newTab);
  await newTab.keyboard.press('Escape');
  await expect(newTab.getByRole('button', { name: '完成', exact: true })).not.toBeVisible();
});

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 320, height: 360 },
]) {
  test(`大量网站下独立滚动、末尾编辑、搜索和设置均可用（${viewport.width}px）`, async ({
    newTab,
  }) => {
    await newTab.setViewportSize(viewport);
    await seedLargeNavigation(newTab);
    await newTab.reload();
    await expect(newTab.getByRole('link', { name: '批量网站 0', exact: true })).toBeVisible();
    const query = newTab.getByRole('textbox', { name: '搜索内容', exact: true });
    await query.fill('大量数据下的搜索草稿');
    const clock = newTab.getByRole('region', { name: '时钟', exact: true });
    const searchBefore = (await query.boundingBox())!;
    const clockBefore = (await clock.boundingBox())!;
    const navigation = newTab.getByTestId('site-navigation');
    await navigation.hover();
    await newTab.mouse.wheel(0, 100_000);
    const last = newTab.getByRole('link', { name: '批量网站 499', exact: true });
    // Wheel events finish asynchronously. Measure only after the bottom row has
    // entered the viewport, otherwise the centering delta uses its old position.
    await expect(last).toBeInViewport();
    // The add-site tile follows the last website. Center the website within the
    // scroll region instead of requiring it to align with the absolute bottom.
    const lastBounds = (await last.boundingBox())!;
    const navigationBounds = (await navigation.boundingBox())!;
    await newTab.mouse.wheel(
      0,
      lastBounds.y + lastBounds.height / 2 - navigationBounds.y - navigationBounds.height / 2,
    );
    await expect(last).toBeInViewport({ ratio: 1 });
    expect(Math.abs((await query.boundingBox())!.y - searchBefore.y)).toBeLessThan(1);
    expect(Math.abs((await clock.boundingBox())!.y - clockBefore.y)).toBeLessThan(1);
    expect(await newTab.evaluate(() => document.scrollingElement?.scrollTop)).toBe(0);
    await expect(query).toBeInViewport({ ratio: 1 });
    await expect(query).toHaveValue('大量数据下的搜索草稿');
    await last.click({ button: 'right' });
    await newTab.getByRole('menuitem', { name: '编辑网站', exact: true }).click();
    const editor = newTab.getByRole('dialog', { name: '编辑网站', exact: true });
    await editor.getByLabel('名称', { exact: true }).fill('末尾网站已编辑');
    await editor.getByRole('button', { name: '保存', exact: true }).click();
    await expect(editor).not.toBeVisible();
    await navigation.hover();
    await newTab.mouse.wheel(0, -100_000);
    await newTab.getByRole('button', { name: '批量文件夹 0', exact: true }).click();
    const folder = newTab.getByRole('dialog', { name: '批量文件夹 0', exact: true });
    await expect(folder.getByRole('link', { name: '批量网站 500', exact: true })).toBeVisible();
    await expect(folder.getByRole('link', { name: '批量网站 900', exact: true })).toHaveAttribute(
      'href',
      'https://example.test/stress/900',
    );
    await folder.getByRole('button', { name: '关闭', exact: true }).click();
    await newTab.getByRole('button', { name: '设置', exact: true }).click();
    const settings = newTab.getByRole('dialog', { name: '设置', exact: true });
    await settings.getByRole('tab', { name: '图标布局', exact: true }).click();
    await settings.getByRole('switch', { name: '显示网站标题', exact: true }).click();
    await expect(
      settings.getByRole('switch', { name: '显示网站标题', exact: true }),
    ).not.toBeChecked();
    await expect(settings.getByRole('status', { name: '保存状态', exact: true })).toHaveText(
      '已保存',
    );
    await settings.getByRole('button', { name: '关闭', exact: true }).click();
    await expect(settings).not.toBeVisible();
    await expect(query).toHaveValue('大量数据下的搜索草稿');
    await newTab.reload();
    await expect(newTab.getByRole('link', { name: '末尾网站已编辑', exact: true })).toHaveAttribute(
      'href',
      'https://example.test/stress/499',
    );
    await newTab.getByRole('button', { name: '设置', exact: true }).click();
    await settings.getByRole('tab', { name: '图标布局', exact: true }).click();
    await expect(
      settings.getByRole('switch', { name: '显示网站标题', exact: true }),
    ).not.toBeChecked();
    await settings.getByRole('button', { name: '关闭', exact: true }).click();
  });
}
