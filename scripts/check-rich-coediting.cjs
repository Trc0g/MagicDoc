// Run against a deployed Studio with two independent browser sessions.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const base = (process.env.STUDIO_ORIGIN || 'http://localhost:8084') + '/studio/';

(async () => {
  const browser = await chromium.launch({channel:'chrome', args:['--no-proxy-server']});
  try {
    const left = await browser.newPage(), right = await browser.newPage();
    // This fault-injection test intercepts HTTP requests after the server commits.
    // TestCollaborationBrowser exercises the corresponding WebSocket failure.
    for (const page of [left,right]) await page.routeWebSocket('**/studio/api/collaboration/rich/**', ws=>ws.close());
    const name = '在线文档协同验收-' + Date.now();
    const response = await left.request.post(base + 'api/documents/', {data:{name,
      content:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'Original'}]}]}}});
    assert.equal(response.status(),201);
    const {id} = await response.json();
    console.log('Fixture',id,name);
    const url = base + 'docs/' + id;
    const api = base + 'api/documents/' + id;
    await Promise.all([left.goto(url), right.goto(url)]);
    const body = page => page.getByRole('textbox',{name:'文档正文'});
    async function atEdge(page, start) {
      await body(page).evaluate((el,start)=>{
        el.focus();
        const range = document.createRange();
        range.selectNodeContents(el.firstElementChild);
        range.collapse(start);
        const selection = getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
      },start);
    }
    const hasText = (page,text) => page.waitForFunction(text=>{
      const body=document.querySelector('.tiptap')?.cloneNode(true);
      body?.querySelectorAll('.rich-peer-caret').forEach(el=>el.remove());
      return body?.textContent.includes(text);
    },text);
    await Promise.all([hasText(left,'Original'),hasText(right,'Original')]);
    // Standalone anonymous editors have cursors but no account avatars.
    // The authenticated pair in check-collaboration.cjs checks the count.
    await atEdge(left,true);
    await right.locator('.rich-peer-caret').waitFor({state:'attached'});
    await right.context().setOffline(true);
    await atEdge(right,false);
    await right.keyboard.type('-Right');
    await hasText(right,'Original-Right');
    await atEdge(left,true);
    await left.keyboard.type('Left-');
    const expected = 'Left-Original-Right';
    const saved = left.locator('.doc-sync[data-state=ready]');
    await saved.waitFor();
    assert.equal((await (await left.request.get(api)).json()).content.content[0].content[0].text,'Left-Original');
    await right.context().setOffline(false);
    await Promise.all([hasText(left,expected),hasText(right,expected)]);

    // Drop one acknowledgement after the authority committed the edits.
    let dropped = false;
    await left.route(api,async route=>{
      const data=route.request().postDataJSON();
      if (!dropped && data?.steps?.length) {
        await route.fetch(); dropped=true; return route.abort();
      }
      return route.continue();
    });
    await atEdge(left,false);
    await left.keyboard.type('!');
    await hasText(right,expected+'!');
    await saved.waitFor();
    assert(dropped);
    await left.unroute(api);
    await right.getByRole('textbox',{name:'文档标题'}).fill(name+'-renamed');
    await left.waitForFunction(name=>document.querySelector('.rich-title').value===name,name+'-renamed');
    await Promise.all([left.reload(),right.reload()]);
    for (const page of [left,right]) {
      await hasText(page,expected+'!');
      assert.equal((await (await page.request.get(api)).json()).content.content[0].content[0].text,expected+'!');
      assert.equal(await page.locator('.rich-title').inputValue(),name+'-renamed');
    }
    console.log('Two-way edits, offline rebase, lost acknowledgement, title and reload passed.');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1});
