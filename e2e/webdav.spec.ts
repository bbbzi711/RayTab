import { expect, test } from './fixtures';
import { addSite, openSettings } from './helpers';

for (const nutstore of [true, false]) {
  test(
    'syncs a changed collection with ' + (nutstore ? 'an unquoted Nutstore ETag' : 'a WebDAV lock'),
    async ({ context, newTab: page }) => {
      const url = nutstore
        ? 'https://dav.jianguoyun.com/dav/'
        : 'https://dav.example.test:8443/files/';
      const folder = nutstore ? url + 'RayTab/' : url;
      const token = '<urn:uuid:00000000-0000-4000-8000-000000000001>';
      const methods: string[] = [];
      let content = '';
      let blocked = false;
      const tag = (): Record<string, string> => (nutstore ? { ETag: '0123abcd' } : {});
      await context.route(url + '**', async (route) => {
        const req = route.request();
        const method = req.method();
        methods.push(method);
        const headers = await req.allHeaders();
        expect(headers.authorization).toBe(
          'Basic ' + Buffer.from('用户:测试密码').toString('base64'),
        );
        expect(req.url()).toBe(method === 'MKCOL' ? folder : folder + 'raytab.json');
        if (blocked) return route.fulfill({ status: 401 });
        if (method === 'GET')
          return content
            ? route.fulfill({ status: 200, headers: tag(), body: content })
            : route.fulfill({ status: 404 });
        if (method === 'MKCOL') return route.fulfill({ status: 201 });
        if (method === 'LOCK')
          return route.fulfill({ status: 200, headers: { 'Lock-Token': token } });
        if (method === 'UNLOCK') {
          expect(headers['lock-token']).toBe(token);
          return route.fulfill({ status: 204 });
        }
        expect(method).toBe('PUT');
        if (!content) expect(headers['if-none-match']).toBe('*');
        else if (nutstore) expect(headers['if-match']).toBe('0123abcd');
        else expect(headers.if).toBe('(' + token + ')');
        content = req.postData()!;
        return route.fulfill({ status: 204, headers: tag() });
      });
      const settings = await openSettings(page, '数据');
      await settings.getByRole('button', { name: '连接云端' }).click();
      await settings.getByLabel('服务器地址', { exact: true }).fill(url);
      await settings.getByLabel('用户名', { exact: true }).fill('用户');
      await settings.getByLabel('密码', { exact: true }).fill('测试密码');
      await settings.getByRole('button', { name: '保存连接' }).click();
      const sync = settings.getByRole('button', { name: '立即同步' });
      await sync.click();
      await expect(settings.getByText(/上次成功/)).toBeVisible();
      await settings.getByRole('button', { name: '关闭' }).click();
      await addSite(page, 'Example', 'https://added.example.test/');
      await page.reload();
      await openSettings(page, '数据');
      await sync.click();
      await expect.poll(() => content).toContain('added.example.test');
      await expect(sync).toBeEnabled();
      expect(methods).toEqual(
        nutstore
          ? ['GET', 'MKCOL', 'PUT', 'GET', 'PUT']
          : ['GET', 'PUT', 'GET', 'LOCK', 'GET', 'PUT', 'UNLOCK'],
      );
      expect(content).not.toContain('测试密码');
      blocked = true;
      await sync.click();
      await expect(settings.getByText(/WebDAV 认证失败/).first()).toBeVisible();
      await expect(settings.getByText(/自动重试/)).toHaveCount(0);
    },
  );
}
