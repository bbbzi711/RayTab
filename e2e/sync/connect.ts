import { expect, type Page } from '@playwright/test';
import { openSettings } from '../helpers';
import { username, appPassword } from './webdav-fixture';

export async function connect(page: Page, url: string, syncPassword?: string) {
  const settings = await openSettings(page, '同步备份');
  await settings.getByRole('button', { name: '连接云端', exact: true }).click();
  const form = settings.getByRole('form', { name: '同步连接', exact: true });
  await form.getByLabel('服务器地址', { exact: true }).fill(url);
  await form.getByLabel('用户名', { exact: true }).fill(username);
  await form.getByLabel('密码', { exact: true }).fill(appPassword);
  await form.getByRole('switch', { name: '每天自动同步', exact: true }).click();
  if (syncPassword) {
    await form.getByRole('switch', { name: '包含加密分组', exact: true }).click();
    await form.getByLabel('加密分组同步密码', { exact: true }).fill(syncPassword);
  }
  await form.getByRole('button', { name: '保存连接', exact: true }).click();
  await expect(settings.getByRole('button', { name: '立即同步', exact: true })).toBeEnabled();
  return settings;
}
