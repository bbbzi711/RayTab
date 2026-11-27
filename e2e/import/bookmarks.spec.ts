import { expect, test } from '../fixtures';
import { openSettings, failNextWrite, noHorizontalOverflow, exportNormalBackup } from '../helpers';
test('导入预览去重且栏目切换保留文件，保存失败重试后重载只导入一次', async ({ newTab }) => {
  const settings = await openSettings(newTab, '分组管理');
  await settings.getByRole('button', { name: '导入书签', exact: true }).click();
  const urls = Array.from(
    { length: 10 },
    (_, i) => `https://bookmarks.example.test/${i}?keep=1#part`,
  );
  const items = urls.map(
    (url, i) =>
      `<DT><A HREF="${url}">${i === 0 ? '用于检查面板溢出的长书签标题'.repeat(5) : `书签 ${i}`}</A>`,
  );
  await settings.getByLabel('书签 HTML 文件', { exact: true }).setInputFiles({
    name: 'layout-bookmarks.html',
    mimeType: 'text/html',
    buffer: Buffer.from(
      `<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p>${[...items, items[0]].join('\n')}</DL>`,
    ),
  });
  await settings.getByRole('button', { name: '预览文件', exact: true }).click();
  await expect(settings.getByText(/准备导入 10 个网站，已跳过 1 个重复网址/)).toBeVisible();
  await expect(settings.getByText('另有 2 个网站', { exact: true })).toBeVisible();
  await settings.getByRole('tab', { name: '图标布局', exact: true }).click();
  await expect(settings.getByText(/准备导入 10 个网站，已跳过 1 个重复网址/)).not.toBeVisible();
  await settings.getByRole('tab', { name: '分组管理', exact: true }).click();
  await expect(settings.getByText('layout-bookmarks.html', { exact: true })).toBeVisible();
  await expect(settings.getByText(/准备导入 10 个网站，已跳过 1 个重复网址/)).toBeVisible();
  await newTab.setViewportSize({ width: 320, height: 640 });
  await noHorizontalOverflow(settings);
  await settings.getByRole('button', { name: '确认导入', exact: true }).scrollIntoViewIfNeeded();
  await failNextWrite(newTab);
  await settings.getByRole('button', { name: '确认导入', exact: true }).click();
  await expect(settings.getByRole('alert')).toBeVisible();
  await expect(settings.getByText(/准备导入 10 个网站，已跳过 1 个重复网址/)).toBeVisible();
  await settings.getByRole('tab', { name: '图标布局', exact: true }).click();
  await settings.getByRole('tab', { name: '分组管理', exact: true }).click();
  await expect(settings.getByRole('alert')).toBeVisible();
  await settings.getByRole('button', { name: '确认导入', exact: true }).click();
  await expect(settings.getByRole('button', { name: '确认导入', exact: true })).not.toBeVisible();
  await settings.getByRole('button', { name: '关闭', exact: true }).click();
  await newTab.reload();
  const imported = (await exportNormalBackup(newTab)).data.sites
    .filter((site) => site.url.startsWith('https://bookmarks.example.test/'))
    .map((site) => site.url);
  expect(imported.sort()).toEqual(urls.sort());
});
