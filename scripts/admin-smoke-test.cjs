const { chromium } = require('playwright');
const path = require('path');
const { pathToFileURL } = require('url');

(async () => {
  const browser = await chromium.launch({ headless: true });
  const results = [];
  try {
    for (const viewport of [
      { name: 'desktop', width: 1440, height: 900 },
      { name: 'mobile', width: 390, height: 844 }
    ]) {
      const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', error => pageErrors.push(error.message));
      await page.addInitScript(() => {
        window.tailwind = { config: {} };
        const result = (data) => ({
          data, error: null,
          then(resolve, reject) { return Promise.resolve({ data, error: null }).then(resolve, reject); }
        });
        const query = (table) => {
          let data = [];
          if (table === 'user_roles') data = [{ role_id: 1, roles: { is_full_admin: true, name: 'Full Administrator' }, user_id: 'test-admin' }];
          const q = {
            select() { return q; }, eq() { return q; }, order() { return q; },
            limit() { return q; }, maybeSingle() { return Promise.resolve({ data: null, error: null }); },
            single() { return Promise.resolve({ data: { id: 1 }, error: null }); },
            insert() { return q; }, update() { return q; }, delete() { return q; },
            then(resolve, reject) { return Promise.resolve({ data, error: null }).then(resolve, reject); }
          };
          return q;
        };
        window.supabase = {
          createClient: () => ({
            auth: { getSession: async () => ({ data: { session: { user: { id: 'test-admin', email: 'test-admin@example.com' } } }, error: null }), signOut: async () => ({ error: null }) },
            from: query,
            rpc: async () => ({ data: [], error: null }),
            functions: { invoke: async () => ({ data: { success: true }, error: null }) }
          })
        };
      });
      await page.route('**/*', route => {
        if (route.request().url().includes('cdn.jsdelivr.net/npm/@supabase/supabase-js')) return route.abort();
        return route.continue();
      });
      await page.goto(pathToFileURL(path.resolve('admin.html')).href, { waitUntil: 'domcontentloaded', timeout: 15000 });
      await page.waitForTimeout(800);
      await page.waitForFunction(() => document.getElementById('statCurrent')?.textContent === 'test-admin');
      await page.getByRole('button', { name: /Add New Administrator/i }).click();
      await page.waitForFunction(() => document.getElementById('view-add')?.classList.contains('active'));
      if (!(await page.locator('#newAdminEmail').isVisible())) throw new Error(viewport.name + ': Add Administrator email field is not visible');
      if (!(await page.locator('#addAdminSave').isVisible())) throw new Error(viewport.name + ': Save Administrator button is not visible');
      const dimensions = await page.evaluate(() => {
        const overflowing = [...document.querySelectorAll('body *')].map(el => {
          const rect = el.getBoundingClientRect();
          return { tag: el.tagName, id: el.id, className: String(el.className || '').slice(0,100), left: Math.round(rect.left), right: Math.round(rect.right), width: Math.round(rect.width) };
        }).filter(el => el.width > 0 && (el.left < -2 || el.right > document.documentElement.clientWidth + 2)).slice(0,12);
        return { width: document.documentElement.clientWidth, scrollWidth: document.documentElement.scrollWidth, overflowing };
      });
      if (dimensions.scrollWidth > dimensions.width + 2) throw new Error(viewport.name + ': Add Administrator view causes horizontal overflow ' + JSON.stringify(dimensions));
      await page.getByRole('button', { name: /Back to Users/i }).click();
      await page.waitForFunction(() => document.getElementById('view-list')?.classList.contains('active'));
      await page.getByRole('button', { name: /Create Role/i }).click();
      await page.waitForFunction(() => document.getElementById('view-role')?.classList.contains('active'));
      const permissionRows = await page.locator('#matrixBody tr').count();
      if (permissionRows < 1) throw new Error(viewport.name + ': Existing role permission matrix did not render');
      if (pageErrors.length) throw new Error(viewport.name + ': browser errors: ' + pageErrors.join('; '));
      results.push({ viewport: viewport.name, width: viewport.width, addAdministrator: 'passed', rolePermissions: permissionRows, horizontalOverflow: false, browserErrors: 0 });
      await context.close();
    }
    process.stdout.write(JSON.stringify({ success: true, results }, null, 2));
  } catch (error) {
    process.stderr.write(error.stack || String(error));
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
