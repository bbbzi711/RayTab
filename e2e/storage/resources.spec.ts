import { storedState } from './inspect';
import { RAY_DATABASE_NAME } from '../../src/storage/connection';
import { encryptGroup, noHorizontalOverflow, openSettings, unlockGroup } from '../helpers';
import type { Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import type { encodeBackup } from '../../src/features/backup/group-codec';
import type { GroupCatalog } from '../../src/storage/catalog';
import { expect, test } from '../fixtures';

const icon = (color: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><rect width="128" height="128" fill="${color}"/></svg>`;

async function prepareResources(page: Page) {
  await page.evaluate(
    async ({ image, wallpaper, databaseName }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(databaseName);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        const tx = db.transaction(['state', 'resources'], 'readwrite');
        const done = new Promise<void>((resolve, reject) => {
          tx.oncomplete = () => resolve();
          tx.onabort = () => reject(tx.error);
          tx.onerror = () => reject(tx.error);
        });
        const state = await new Promise<GroupCatalog>((resolve, reject) => {
          const request = tx.objectStore('state').get('current');
          request.onsuccess = () => resolve(request.result as GroupCatalog);
          request.onerror = () => reject(request.error);
        });
        const home = state.groups.find((entry) => entry.storage === 'plain');
        if (!home) throw new Error('The onboarding fixture needs a home group');
        const site = {
          groupId: home.group.id,
          folderId: null,
          createdAt: 1,
          updatedAt: 1,
          iconBackground: { mode: 'auto' as const },
        };
        home.sites = ['共享图标一', '共享图标二'].map((title, index) => ({
          ...site,
          id: `shared-site-${index}`,
          changeId: `shared-change-${index}`,
          title,
          url: `https://shared-${index}.example.test/`,
          icon: { source: 'resource', resourceId: 'shared-icon' },
          order: index,
        }));
        const privateGroup = {
          ...home.group,
          id: 'private-resource-group',
          name: '私密资源分组',
          order: 1,
          changeId: 'new-group',
        };
        state.groups.push({
          storage: 'plain',
          group: privateGroup,
          folders: [],
          sites: [
            {
              ...site,
              id: 'private-resource-site',
              groupId: privateGroup.id,
              changeId: 'private-change',
              folderId: null,
              title: '私密图片网站',
              url: 'https://private-resource.example.test/',
              icon: { source: 'resource', resourceId: 'private-icon' },
              order: 0,
            },
          ],
        });
        state.settings.background = 'custom';
        state.settings.wallpaperId = 'shared-wallpaper';
        state.settings.onlineWallpaperUrl = undefined;
        state.revision++;
        tx.objectStore('resources').put(
          new Blob([image], { type: 'image/svg+xml' }),
          'shared-icon',
        );
        tx.objectStore('resources').put(
          new Blob([image], { type: 'image/svg+xml' }),
          'private-icon',
        );
        tx.objectStore('resources').put(
          new Blob([wallpaper], { type: 'image/svg+xml' }),
          'shared-wallpaper',
        );
        tx.objectStore('state').put(state, 'current');
        await done;
      } finally {
        db.close();
      }
    },
    { image: icon('#cc3344'), wallpaper: icon('#336699'), databaseName: RAY_DATABASE_NAME },
  );
  await page.reload();
  await expect(
    page.getByRole('link', { name: '共享图标一', exact: true }).locator('img'),
  ).toBeVisible();
  await expect(page.getByTestId('wallpaper')).toHaveCSS('background-color', 'rgb(51, 102, 153)');
}

test('首次引导适应窄屏、隔离键盘，保存失败后可以重试', async ({ page, extensionId }) => {
  await page.setViewportSize({ width: 320, height: 480 });
  await page.goto(`chrome-extension://${extensionId}/newtab.html`);
  const onboarding = page.getByRole('dialog', {
    name: '从常用网站开始，整理你的浏览入口',
    exact: true,
  });
  await expect(onboarding).toBeVisible();
  await expect(onboarding.getByRole('heading', { level: 1 })).toBeFocused();
  const finish = onboarding.getByRole('button', { name: '进入首页', exact: true });
  for (const height of [480, 360]) {
    await page.setViewportSize({ width: 320, height });
    const heading = onboarding.getByRole('heading', { level: 1 });
    await heading.scrollIntoViewIfNeeded();
    await expect(onboarding).toBeInViewport({ ratio: 1 });
    await noHorizontalOverflow(onboarding);
    await expect(heading).toBeInViewport({ ratio: 1 });
    await finish.scrollIntoViewIfNeeded();
    await expect(finish).toBeInViewport({ ratio: 1 });
  }

  for (const key of ['Shift+Tab', 'Tab', 'Tab', 'Shift+Tab']) {
    await page.keyboard.press(key);
    expect(await onboarding.evaluate((element) => element.contains(document.activeElement))).toBe(
      true,
    );
  }
  await page.keyboard.press('Escape');
  await page.mouse.click(2, 2);
  await expect(onboarding).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    let pending = true;
    IDBObjectStore.prototype.put = function (
      this: IDBObjectStore,
      ...args: Parameters<typeof put>
    ) {
      if (pending && this.name === 'state') {
        pending = false;
        throw new DOMException('Onboarding save fixture', 'QuotaExceededError');
      }
      return Reflect.apply(put, this, args);
    };
  });

  await finish.click();
  await expect(onboarding.getByRole('alert')).toBeVisible();
  expect((await storedState(page)).local.onboardingComplete).toBe(false);
  await expect(finish).toBeEnabled();
  await finish.click();
  await expect(onboarding).not.toBeVisible();
  await page.reload();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await storedState(page)).local.onboardingComplete).toBe(true);
});

test('共享资源和上传壁纸在普通保存时保持 URL，跨页同 ID 恢复更新图片字节', async ({
  newTab,
  context,
  extensionId,
}, testInfo) => {
  await prepareResources(newTab);
  const first = newTab.getByRole('link', { name: '共享图标一', exact: true }).locator('img');
  const second = newTab.getByRole('link', { name: '共享图标二', exact: true }).locator('img');
  const original = await first.getAttribute('src');
  expect(await second.getAttribute('src')).toBe(original);
  const wallpaper = await newTab
    .getByTestId('wallpaper-image')
    .evaluate((element: HTMLElement) => getComputedStyle(element).backgroundImage);
  const widgets = await openSettings(newTab, '首页组件');
  await widgets.getByRole('switch', { name: '显示时钟', exact: true }).click();
  await expect.poll(async () => (await storedState(newTab)).settings.showClock).toBe(false);
  await newTab.evaluate(() => window.dispatchEvent(new Event('focus')));
  await widgets.getByRole('button', { name: '关闭', exact: true }).click();
  expect(await first.getAttribute('src')).toBe(original);
  expect(await second.getAttribute('src')).toBe(original);
  expect(
    await newTab
      .getByTestId('wallpaper-image')
      .evaluate((element: HTMLElement) => getComputedStyle(element).backgroundImage),
  ).toBe(wallpaper);

  const other = await context.newPage();
  await other.goto(`chrome-extension://${extensionId}/newtab.html`);
  const restore = await openSettings(other, '同步备份');
  const download = other.waitForEvent('download');
  await restore.getByRole('button', { name: '导出', exact: true }).click();
  const path = testInfo.outputPath('existing-resources.json');
  await (await download).saveAs(path);
  const document: ReturnType<typeof encodeBackup> = JSON.parse(await readFile(path, 'utf8'));
  const colors = new Map([
    ['shared-icon', '#22aa66'],
    ['shared-wallpaper', '#448855'],
  ]);
  for (const resource of document.preferences!.resources) {
    const color = colors.get(resource.id);
    if (color) resource.data = Buffer.from(icon(color)).toString('base64');
  }
  await restore.getByRole('button', { name: '恢复', exact: true }).click();
  await restore.getByRole('button', { name: '本地文件', exact: true }).click();
  await restore.getByLabel('备份文件', { exact: true }).setInputFiles({
    name: 'same-id-new-bytes.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(document)),
  });
  await restore.getByRole('button', { name: '预览备份', exact: true }).click();
  await restore.getByRole('combobox', { name: '恢复方式', exact: true }).click();
  await other.getByRole('option', { name: '替换恢复', exact: true }).click();
  await restore.getByRole('button', { name: '替换恢复', exact: true }).click();
  await other
    .getByRole('alertdialog')
    .getByRole('button', { name: '替换恢复', exact: true })
    .click();
  await expect(restore.getByText('备份内容预览', { exact: true })).not.toBeVisible();
  await expect(first).not.toHaveAttribute('src', original!);
  expect(await second.getAttribute('src')).toBe(await first.getAttribute('src'));
  expect(
    await first.evaluate(async (element: HTMLImageElement) => (await fetch(element.src)).text()),
  ).toBe(icon('#22aa66'));
  await expect(newTab.getByTestId('wallpaper')).toHaveCSS('background-color', 'rgb(68, 136, 85)');
  await newTab.reload();
  await expect(first).toBeVisible();
  expect(
    await first.evaluate(async (element: HTMLImageElement) => (await fetch(element.src)).text()),
  ).toBe(icon('#22aa66'));
  await expect(newTab.getByTestId('wallpaper')).toHaveCSS('background-color', 'rgb(68, 136, 85)');
});

test('私密空间锁定后释放共享缓存中的图片 URL', async ({ newTab }) => {
  await prepareResources(newTab);
  const group = '私密资源分组';
  await encryptGroup(newTab, group, 'private-resource-test');
  await unlockGroup(newTab, group, 'private-resource-test');
  const unlock = newTab.getByRole('dialog', { name: '解锁加密分组', exact: true });
  const image = newTab.getByRole('link', { name: '私密图片网站', exact: true }).locator('img');
  await expect(image).toBeVisible();
  const url = await image.getAttribute('src');
  expect(url).toMatch(/^blob:/);
  await newTab.getByRole('button', { name: '主页', exact: true }).click();
  await expect(image).not.toBeVisible();
  await expect
    .poll(
      async () =>
        await newTab.evaluate(async (target) => {
          try {
            await fetch(target!);
            return true;
          } catch {
            return false;
          }
        }, url),
    )
    .toBe(false);
  await newTab.getByRole('button', { name: group, exact: true }).click();
  await expect(unlock).toBeVisible();
  await expect(unlock.getByLabel('输入分组密码', { exact: true })).toHaveValue('');
});
