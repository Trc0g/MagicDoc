// Run with a Studio URL. Session and workspace API calls stay in this test.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');

async function check() {
  const url = new URL(process.argv[2]);
  const parent = http.createServer((_, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end('<iframe width="1100" height="720"></iframe>');
  });
  const browser = await chromium.launch({channel: 'chrome', args: ['--no-proxy-server']});
  try {
    parent.listen(0, '127.0.0.1');
    await once(parent, 'listening');
    const electron = 'Mozilla/5.0 Chrome/140.0 Electron/38.0';
    const cases = [
      {name: 'browser'},
      {name: 'iframe', embedded: true},
      {name: 'desktop document preload', embedded: true, init: () => {
        window.documentHost = Object.freeze({setDirty() {}});
      }},
      {name: 'desktop app identifier', embedded: true, userAgent: electron+' jiying-desktop-next/2.8.0'},
      {name: 'desktop bridge', embedded: true, userAgent: electron, init: () => {
        window.desktop = {openHomepage() {}, openWebLink() {}};
      }},
      {name: 'unrelated Electron app', userAgent: electron}
    ];
    for (const {name, embedded, init, userAgent} of cases) {
      const page = await browser.newPage({userAgent, ignoreHTTPSErrors: true});
      page.setDefaultTimeout(10000);
      if (init) await page.addInitScript(init);
      const iframe = name === 'iframe';
      let signedIn = !iframe, attempts = 0, allowLogin = true;
      const accounts = [];
      await page.route('**/*', async route => {
        const req = route.request();
        if (req.url() === 'https://issuer.test/authorize?prompt=none') {
          await new Promise(resolve=>setTimeout(resolve,200));
          signedIn = allowLogin;
          return route.fulfill({contentType:'text/html',body:'done'});
        }
        if (!['xhr','fetch'].includes(req.resourceType())) return route.continue();
        if (new URL(req.url()).pathname === '/studio/auth/silent') {
          attempts++;
          accounts.push(req.headers()['x-magicdoc-account']);
          return route.fulfill({json:{url:'https://issuer.test/authorize?prompt=none'}});
        }
        const session = new URL(req.url()).pathname === '/studio/auth/session';
        return route.fulfill({json: session ? {enabled:true,user:signedIn?{id:'test',name:'测试账号'}:null}
          : {nodes:[],files:[],trash:[],items:[]}});
      });
      if (iframe) {
        await page.goto('http://127.0.0.1:'+parent.address().port);
        await page.locator('iframe').evaluate((frame, src) => { frame.src = src; }, url.href);
      } else {
        await page.goto(url.href);
        assert(await page.evaluate(() => window.top === window.self));
      }
      const footer = (iframe ? page.frameLocator('iframe') : page).locator('.workspace-sidebar-footer');
      await footer.waitFor();
      for (const selector of ['.workspace-user', '.workspace-user-name', '.workspace-user-avatar',
        'form[action="/studio/auth/logout"]', '[aria-label="退出即应文档"]']) {
        assert.equal(await footer.locator(selector).count(), embedded ? 0 : 1, name+' '+selector);
      }
      assert(await footer.getByRole('button',{name:'回收站'}).isVisible());
      const appearance = footer.locator('.appearance-trigger');
      if (embedded) {
        assert.equal(await appearance.count(), 0, name);
        for (const mode of ['dark', 'light']) {
          const theme = await footer.evaluate((el, mode) => {
            window.magicdocAppearance.set(mode);
            return el.ownerDocument.documentElement.dataset.theme;
          }, mode);
          assert.equal(theme, mode, name);
        }
      } else {
        await appearance.click();
        await page.getByRole('button', {name: '黑暗模式'}).click();
        assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
      }
      if (iframe) {
        const doc = page.frameLocator('iframe').locator('body');
        const expire = async () => {
          signedIn = false;
          await doc.evaluate(() => window.dispatchEvent(new Event('focus')));
          await doc.getByText('正在连接即应…').waitFor();
          assert.equal(await doc.getByText('登录已失效').count(), 0);
        };
        assert.equal(attempts, 1);
        await expire();
        await footer.waitFor();
        assert.deepEqual(accounts, [undefined, 'test']);
        allowLogin = false;
        await expire();
        await doc.getByText('请在即应中登录').waitFor();
        await doc.evaluate(() => window.dispatchEvent(new Event('focus')));
        await page.waitForTimeout(350);
        assert.equal(attempts, 3, 'repeated silent login after denial');
        signedIn = true;
        await doc.evaluate(() => window.dispatchEvent(new Event('focus')));
        await footer.waitFor();
      } else {
        assert.equal(attempts, 0);
      }
      await page.close();
      console.log('PASS', name);
    }
  } finally {
    parent.close();
    await browser.close();
  }
}
check().catch(error => {console.error(error);process.exitCode=1;});
