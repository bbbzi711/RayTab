import { readFile } from 'node:fs/promises';
import { expect, test } from '../fixtures';
import { addSite, openSettings } from '../helpers';

test('an exported backup can replace the collection and restore a deleted site', async ({
  newTab: page,
}, testInfo) => {
  const url = 'https://backup.example.test/path?case=A#top';
  await addSite(page, 'Archive', url);
  const site = page.getByRole('link', { name: 'Archive', exact: true });
  const settings = await openSettings(page, '数据');
  const downloading = page.waitForEvent('download');
  await settings.getByRole('button', { name: '导出', exact: true }).click();
  const path = testInfo.outputPath('ordinary.json');
  await (await downloading).saveAs(path);
  const file = JSON.parse(await readFile(path, 'utf8'));
  expect(file).toMatchObject({
    format: 'raytab-backup',
    groups: [{ sites: [{ title: 'Archive', url }] }],
  });
  await settings.getByRole('button', { name: '关闭' }).click();
  await site.click({ button: 'right' });
  await page.getByRole('menuitem', { name: '删除', exact: true }).click();
  await expect(site).toHaveCount(0);
  await addSite(page, 'Later', 'https://later.example.test');
  await openSettings(page, '数据');
  await settings.getByRole('button', { name: '恢复', exact: true }).click();
  await settings.getByRole('button', { name: '本地文件', exact: true }).click();
  await settings.getByLabel('备份文件', { exact: true }).setInputFiles(path);
  await settings.getByRole('button', { name: '预览备份' }).click();
  await expect(settings.getByText('备份内容预览', { exact: true })).toBeVisible();
  await settings.getByRole('combobox', { name: '恢复方式' }).click();
  await page.getByRole('option', { name: '替换恢复' }).click();
  await settings.getByRole('button', { name: '替换恢复' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: '替换恢复' }).click();
  await expect(page.getByText('已恢复备份', { exact: true })).toBeVisible();
  await settings.getByRole('button', { name: '关闭' }).click();
  await page.reload();
  await expect(site).toHaveAttribute('href', url);
  await expect(page.getByRole('link', { name: 'Later', exact: true })).toHaveCount(0);
});

test('HTML bookmark preview reports duplicates and imports the first title and complete URL once', async ({
  newTab: page,
}) => {
  const settings = await openSettings(page, '数据');
  const url = 'https://book.example.test/guide?lang=en#start';
  await settings.getByRole('button', { name: '导入书签' }).click();
  await settings.getByLabel('书签 HTML 文件').setInputFiles({
    name: 'bookmarks.html',
    mimeType: 'text/html',
    buffer: Buffer.from(`<!DOCTYPE NETSCAPE-Bookmark-file-1><DL>
      <DT><A HREF="${url}">Guide</A>
      <DT><A HREF="${url}">Duplicate</A>
    </DL>`),
  });
  await settings.getByRole('button', { name: '预览文件' }).click();
  await expect(settings.getByText(/准备导入 1 个网站，已跳过 1 个重复网址/)).toBeVisible();
  await settings.getByRole('button', { name: '确认导入' }).click();
  await expect(settings.getByRole('button', { name: '确认导入' })).toBeHidden();
  await settings.getByRole('button', { name: '关闭' }).click();
  await page.reload();
  await expect(page.getByRole('link', { name: 'Guide', exact: true })).toHaveAttribute('href', url);
  await expect(page.locator(`a[href="${url}"]`)).toHaveCount(1);
});
