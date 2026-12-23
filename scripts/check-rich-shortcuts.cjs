// Run through TestRichShortcutsBrowser with a disposable document and real sync.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const {DOC_URL: url, LEFT, RIGHT, VIEWER} = process.env;

(async () => {
  const browser = await chromium.launch({channel:'chrome', args:['--no-proxy-server']});
  const errors = [];
  try {
    const [page, peer, viewer] = await Promise.all([LEFT, RIGHT, VIEWER].map(async value => {
      const p = await browser.newPage();
      p.setDefaultTimeout(7000);
      p.on('pageerror', e => errors.push(e.message));
      await p.context().addCookies([{url:new URL(url).origin+'/', name:'test', value}]);
      await p.goto(url);
      await p.locator('.tiptap').waitFor();
      return p;
    }));
    await page.bringToFront();
    const body = page.locator('.tiptap'), first = body.locator(':scope > p').first();
    const key = k => page.keyboard.press(k);
    const mod = k => key('ControlOrMeta+' + k);
    const button = name => page.getByRole('button',{name,exact:true});
    const mac = await page.evaluate(() => navigator.platform.includes('Mac'));
    const focused = async el => el.evaluate(node => document.activeElement === node);
    const refocus = () => page.waitForFunction(() => document.activeElement.matches('.tiptap'));
    async function select(count = 5) {
      await body.focus();
      await first.evaluate((node, length) => {
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        const range = new Range();
        let text;
        while ((text = walker.nextNode())) {
          if (text.parentElement.closest('.rich-peer-caret')) continue;
          if (range.collapsed) range.setStart(text, 0);
          if (text.length >= length) {
            range.setEnd(text, length);
            break;
          }
          range.setEndAfter(text);
          length -= text.length;
        }
        getSelection().removeAllRanges();
        getSelection().addRange(range);
      }, count);
      assert.equal(await page.evaluate(()=>getSelection().toString()),'Alpha'.slice(0,count));
    }
    await select();
    await mod('Shift+r');
    assert.equal(await first.evaluate(n => n.style.textAlign), 'right');
    await mod('Shift+x');
    assert.equal(await first.locator('s').innerText(), 'Alpha');
    await mod('Shift+s');
    assert.equal(await first.locator('s').count(), 0);
    await mod('Period');
    assert.equal(await first.locator('sup').innerText(), 'Alpha');
    await mod('Comma');
    assert.equal(await first.locator('sub').innerText(), 'Alpha');
    await mod('Shift+Period');
    assert.equal(await first.locator('span[style]').first().evaluate(n=>n.style.fontSize), '12pt');
    await mod('Shift+Comma');
    assert.equal(await first.locator('span[style]').first().evaluate(n=>n.style.fontSize), '11pt');
    await mod('Backslash');
    assert.equal(await first.locator('sup,sub,span[style]').count(), 0);
    await key('Tab');
    assert.equal(await first.evaluate(n=>n.style.marginLeft), '2em');
    await key('Shift+Tab');
    assert.equal(await first.evaluate(n=>n.style.marginLeft), '');
    assert(await focused(body));

    await select();
    await mod('k');
    const address = page.getByLabel('链接地址');
    await address.fill('https://example.org/');
    await key('Enter');
    await first.locator('a[href="https://example.org/"]').waitFor();
    await refocus();
    await mod('k');
    await address.waitFor();
    assert.equal(await address.inputValue(),'https://example.org/');
    await address.press('ControlOrMeta+Shift+x');
    assert.equal(await first.locator('s').count(),0);
    await key('Escape');
    await refocus();
    await button('移除链接').waitFor({state:'hidden'});
    await mod('k');
    await button('移除链接').click();
    await refocus();

    await mod('Slash');
    await page.getByRole('dialog',{name:'快捷键'}).waitFor();
    assert((await page.locator('.rich-shortcuts').innerText()).includes('右对齐'));
    await key('Escape');
    await refocus();
    await button('文档操作').click();
    await button('快捷键').click();
    await page.getByRole('dialog',{name:'快捷键'}).waitFor();
    await button('关闭快捷键').click();
    await refocus();
    await button('分享').click();
    await page.locator('.share-popover').waitFor();
    await key('Escape');
    await refocus();
    await button('字体').click();
    await page.locator('.rich-dropdown').waitFor();
    await key('Escape');
    await refocus();
    assert((await button('加粗').getAttribute('title')).includes(mac?'⌘B':'Ctrl+B'));
    await body.evaluate((el,mac) => {
      el.dispatchEvent(new KeyboardEvent('keydown',{key:'b',isComposing:true, bubbles:true, metaKey:mac,ctrlKey:!mac}));
    },mac);
    assert.equal(await first.locator('strong').count(),0);
    await select(2);
    await mod('b');
    await mod('f');
    const query = page.getByRole('textbox',{name:'查找正文'});
    await query.fill('alpha');
    assert.equal(await page.locator('.rich-find-count').innerText(),'1/2');
    await key('Enter');
    assert.equal(await page.locator('.rich-find-count').innerText(),'2/2');
    await key('Shift+Enter');
    await mod(mac?'Alt+f':'h');
    await query.fill('Alpha');
    const replace = page.getByLabel('替换为');
    await replace.fill('同事');
    await button('全部替换').click();
    const contains = (p, text) => p.waitForFunction(expected => {
      const root = document.querySelector('.tiptap')?.cloneNode(true);
      root?.querySelectorAll('.rich-peer-caret').forEach(node=>node.remove());
      return root?.textContent.includes(expected);
    }, text);
    await contains(peer,'Beta 同事');
    await key('Escape');
    await refocus();
    await mod('z');
    await contains(peer,'Beta Alpha');
    assert.equal(await first.locator('strong').innerText(),'Al');
    await select();
    await mod(mac?'Alt+f':'h');
    await replace.fill('文档');
    await key('Enter');
    await contains(peer,'文档');
    await key('Escape');
    await refocus();
    await page.keyboard.insertText('继续');
    await mod('s');
    await contains(peer,'文档继续');
    await page.reload();
    await contains(page,'文档继续');
    await contains(page,'Beta Alpha');

    await body.locator('li').last().click();
    await key('Tab');
    await body.locator('li li').waitFor();
    await key('Shift+Tab');
    assert.equal(await body.locator('li li').count(),0);
    await body.locator('td').first().click();
    await key('Tab');
    assert.equal(await page.evaluate(()=>getSelection().anchorNode.parentElement.closest('td').cellIndex),1);
    await body.locator('code').first().click();
    await key('Tab');
    assert((await body.locator('code').first().textContent()).includes('  '));

    await viewer.bringToFront();
    await viewer.keyboard.press('ControlOrMeta+f');
    await viewer.locator('.rich-find input').fill('文档');
    assert.equal(await viewer.locator('.rich-find-count').innerText(),'1/1');
    assert.equal(await viewer.locator('.rich-find [aria-label="查找替换"],.rich-toolbar').count(),0);
    assert.equal(await viewer.locator('.tiptap').evaluate(node=>node.isContentEditable),false);
    // The editor policy blocks actual clipboard operations and downloads.
    // Exercise Windows key mappings in another Chrome context.
    await peer.addInitScript(()=>Object.defineProperty(navigator,'platform',{value:'Win32'}));
    await peer.bringToFront();
    await peer.reload();
    const remote = peer.locator('.tiptap');
    await remote.focus();
    const denied = await remote.evaluate(node=>['copy','cut','keydown'].map(type=>{
      const event = type==='keydown' ? new KeyboardEvent(type,{ctrlKey:true,key:'p',bubbles:true,cancelable:true})
        : new Event(type,{bubbles:true,cancelable:true});
      return !node.dispatchEvent(event);
    }));
    assert.deepEqual(denied,[true,true,true]);
    await peer.keyboard.press('Control+h');
    await peer.getByLabel('替换为').waitFor();
    await peer.keyboard.press('Escape');
    await peer.waitForFunction(()=>document.activeElement.matches('.tiptap'));
    await peer.keyboard.press('Control+Shift+x');
    await peer.keyboard.insertText('受限编辑');
    await peer.keyboard.press('Control+s');
    await body.locator('s').filter({hasText:'受限编辑'}).first().waitFor();
    await peer.keyboard.press('Control+Slash');
    await peer.locator('.rich-shortcuts').waitFor();
    assert((await peer.locator('.rich-shortcuts').innerText()).includes('Ctrl+Shift+R'));
    assert.deepEqual(errors,[]);
  } finally {
    await browser.close();
  }
})().catch(error => {console.error(error); process.exitCode=1;});
