// Test the deployed Studio shell with isolated permissions and a simulated Office bridge.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');

async function run() {
  const base = new URL(process.argv[2]);
  const id = 'a'.repeat(32);
  const doc = new URL('/studio/docs/' + id, base);
  const browser = await chromium.launch({ channel: 'chrome', args: ['--no-proxy-server'] });
  try {
    const page = await browser.newPage({ ignoreHTTPSErrors: true });
    page.setDefaultTimeout(8000);
    let role, ext;
    await page.route('**/*', route => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/studio/auth/session') return route.fulfill({ json: { enabled: true, user: { id: 'test' } } });
      if (path === '/studio/api/resolve-document/' + id) return route.fulfill({ json: { kind: 'office' } });
      if (path === '/studio/api/office/' + id) {
        return route.fulfill({ json: { id, name: '测试.' + ext, storageName: id + '.' + ext, role, rights: {} } });
      }
      if (path === '/example/editor') {
        return route.fulfill({ contentType: 'text/html', body: '<iframe src="/mock-office"></iframe>' });
      }
      if (path === '/mock-office') {
        return route.fulfill({ contentType: 'text/html', body: `<script>
          top.postMessage({type:'magicdoc:hosted-file',canSwitchMode:true,state:'ready'},location.origin)
        </script>` });
      }
      if (path.startsWith('/studio/api/') || path.startsWith('/studio/auth/')) return route.fulfill({ json: {} });
      return route.continue();
    });
    async function expectMode(mode) {
      const src = await page.locator('iframe[title="Office 编辑器"]').getAttribute('src');
      assert.equal(new URL(src, base).searchParams.get('mode') || 'edit', mode, role + ' ' + ext);
    }
    for (ext of ['docx', 'xlsx', 'pptx']) {
      for (role of ['owner', 'admin', 'legacy', 'editor']) {
        await page.goto(doc.href + '?from=test');
        await expectMode('edit');
      }
      await page.getByRole('button', { name: '退出编辑' }).click();
      await page.waitForURL(doc.href + '?from=test&mode=view');
      await expectMode('view');
      await page.reload();
      await expectMode('view');
      await page.locator('.doc-edit-btn').click();
      await page.waitForURL(doc.href + '?from=test&mode=edit');
      await expectMode('edit');
      role = 'viewer';
      for (const suffix of ['', '?mode=edit', '?mode=review']) {
        await page.goto(doc.href + suffix);
        await expectMode('view');
        assert.equal(await page.locator('.doc-edit-btn').count(), 0);
      }
      console.log('PASS default, preview, reload, edit and viewer', ext);
    }
    role = 'editor';
    ext = 'docx';
    await page.goto(doc.href + '?mode=review');
    await expectMode('review');
    for (ext of ['pdf', 'vsdx']) {
      await page.goto(doc.href);
      await expectMode('view');
    }
    console.log('PASS Word review, PDF and Visio preview');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
