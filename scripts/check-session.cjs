// Exercise the real session module with a local, deterministic issuer substitute.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

async function run() {
  const browser = await chromium.launch({channel:'chrome', args:['--no-proxy-server']});
  try {
    const page = await browser.newPage();
    const session = {enabled:true, user:{id:'original'}, renewGrant:true};
    let activities = 0, renewals = 0, checks = 0, unavailable = false;
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => {
      const req = route.request();
      const url = new URL(req.url());
      if (req.method() === 'POST' && req.headers()['x-magicdoc-account'] !== 'original') errors.push('missing account');
      switch (url.pathname) {
        case '/studio/':
          return route.fulfill({contentType:'text/html', body:`<input><script type="module">
            import {startSession,trackDraft,waitForSession} from '/session.js';
            window.changes=[];
            trackDraft(()=>true);
            window.waitForSession=waitForSession;
            window.ready=await startSession(value=>changes.push(value));
          </script>`});
        case '/session.js':
          return route.fulfill({contentType:'text/javascript', body:fs.readFileSync(path.join(__dirname,'../studio/src/session.js'))});
        case '/studio/auth/session':
          checks++;
          return unavailable ? route.fulfill({status:503}) : route.fulfill({json:session});
        case '/studio/auth/activity':
          activities++;
          return route.fulfill({json:{}});
        case '/studio/auth/renew':
          renewals++;
          return route.fulfill({json:{url:'https://login.test/authorize?prompt=none'}});
        case '/authorize':
          session.renewGrant = false;
          return route.fulfill({contentType:'text/html',body:'done'});
        default: return route.abort();
      }
    });
    await page.goto('https://docs.test/studio/');
    await page.waitForFunction(()=>window.ready && !document.querySelector('iframe'));
    await page.waitForTimeout(5500);
    assert(checks >= 2);
    assert.equal(renewals,1);
    assert.equal(activities,0);
    await page.locator('input').click();
    await page.keyboard.type('draft');
    assert.equal(activities,1);
    const poll = async () => {
      const response = page.waitForResponse('**/auth/session');
      await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
      await (await response).finished();
      await page.waitForTimeout(100);
    };
    unavailable=true;
    await poll();
    assert.deepEqual(await page.evaluate(()=>changes),[]);
    unavailable=false;
    session.user=null;
    await poll();
    await page.evaluate(()=>{waitForSession().then(()=>window.resumed=true)});
    session.user={id:'other'};
    await poll();
    assert.deepEqual(await page.evaluate(()=>changes),[{draft:true}]);
    assert.equal(await page.evaluate(()=>!!window.resumed),false);
    session.user={id:'original'};
    await poll();
    await page.waitForFunction(()=>window.resumed);
    assert.equal(await page.locator('input').inputValue(),'draft');
    assert.deepEqual(errors,[]);
    console.log('PASS idle, activity, silent grant, temporary outage, logout, account switch, draft resume');
  } finally {
    await browser.close();
  }
}
run().catch(e=>{console.error(e);process.exitCode=1});
