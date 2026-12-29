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
    let role, ext, scenario = 'direct', exchanged = false;
    let events = [];
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname;
      const session = { enabled: true, user: scenario === 'share' ? null : { id: 'test' } };
      const file = { id, name: '测试.' + ext, storageName: id + '.' + ext, role, rights: {} };
      if (path === '/studio/auth/session') {
        events.push('session');
        return route.fulfill({ json: session });
      }
      if (path === '/studio/api/links/' + id) {
        if (scenario === 'denied') return route.fulfill({ json: { requested: false } });
        assert.equal(req.postDataJSON().token, 'test');
        exchanged = req.postDataJSON().password === '123456';
        events.push(exchanged ? 'grant' : 'password');
        return route.fulfill({ json: exchanged ? { ok: true, public: scenario === 'share' } : { password: true } });
      }
      if (path === '/studio/api/bootstrap/' + id) {
        events.push('bootstrap');
        assert.equal(req.headers()['x-magicdoc-initial'], '1');
        if (scenario === 'share') {
          assert(exchanged);
          assert.equal(req.headers()['x-magicdoc-share'], '1');
        } else assert.equal(req.headers()['x-magicdoc-share'], undefined);
        if (scenario === 'legacy') return route.fulfill({ status: 404 });
        if (scenario === 'denied') return route.fulfill({ status: 403 });
        const query = url.searchParams.get('mode');
        const mode = role === 'viewer' || ['pdf', 'vsdx'].includes(ext) ? 'view' : query || 'edit';
        const config = { document: { title: file.storageName }, editorConfig: { mode } };
        return route.fulfill({ json: { session, resolved: { kind: 'office', initial: file }, office: { config, mode } } });
      }
      if (path === '/studio/api/resolve-document/' + id) {
        events.push('resolve');
        return route.fulfill(scenario === 'denied' ? { status: 403 } : { json: { kind: 'office' } });
      }
      if (path === '/studio/api/office/' + id) return route.fulfill({ json: file });
      if (path === '/web-apps/apps/api/documents/api.js') {
        events.push('api');
        if (scenario === 'broken') return route.abort();
        return route.fulfill({ contentType: 'text/javascript', body: `
          window.DocsAPI = { DocEditor: function(id, config) {
            const frame = document.createElement('iframe');
            frame.name = 'frameEditor';
            frame.src = '/mock-office?mode=' + config.editorConfig.mode;
            frame.onload = config.events.onAppReady;
            document.getElementById(id).replaceWith(frame);
            this.destroyEditor = () => frame.remove();
          } };
        ` });
      }
      if (path === '/example/editor') {
        events.push('legacy');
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
      const src = await page.locator('.editor-host > iframe[name="frameEditor"]').getAttribute('src');
      assert.equal(new URL(src, base).searchParams.get('mode'), mode, role + ' ' + ext);
      assert(!events.includes('legacy'));
    }
    for (ext of ['docx', 'xlsx', 'pptx']) {
      for (role of ['owner', 'admin', 'legacy', 'editor']) {
        events = [];
        await page.goto(doc.href + '?from=test');
        await expectMode('edit');
        assert.deepEqual(events, ['bootstrap', 'api']);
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
    ext = 'xlsx';
    role = 'viewer';
    events = [];
    scenario = 'share';
    await page.goto(doc.href + '?shared=1#share=test');
    await page.getByLabel('访问密码').fill('123456');
    assert.deepEqual(events, ['session', 'password']);
    await page.getByRole('button', { name: '打开文档' }).click();
    await expectMode('view');
    assert.equal(new URL(page.url()).hash, '#share=test');
    assert.deepEqual(events, ['session', 'password', 'grant', 'bootstrap', 'api']);
    events = [];
    scenario = 'legacy-org-share';
    await page.goto(doc.href + '?mode=view#share=test');
    await page.getByLabel('访问密码').fill('123456');
    await page.getByRole('button', { name: '打开文档' }).click();
    await expectMode('view');
    assert.equal(page.url(), doc.href + '?mode=view');
    assert.deepEqual(events, ['session', 'password', 'grant', 'bootstrap', 'api']);
    events = [];
    scenario = 'denied';
    await page.goto(doc.href + '?mode=edit');
    await page.getByText('你还没有文档访问权限').waitFor();
    assert(!events.includes('api') && !events.includes('legacy'));
    console.log('PASS password before configuration and denied access');
    for (scenario of ['legacy', 'broken']) {
      events = [];
      await page.goto(doc.href);
      const src = await page.locator('iframe[title="Office 编辑器"]').getAttribute('src');
      assert.equal(new URL(src, base).searchParams.get('mode'), 'view');
      await page.frameLocator('iframe[title="Office 编辑器"]').locator('iframe[src="/mock-office"]').waitFor({ state: 'attached' });
      assert(events.includes('legacy'));
    }
    assert.deepEqual(errors, []);
    console.log('PASS older server and unavailable DocsAPI fallback');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
