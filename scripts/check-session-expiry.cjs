// Serve the built Studio in Chrome with isolated session and sync responses.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const dist = path.resolve(__dirname, '../studio/dist');
const base = 'http://workspace.test';
const rich = '/studio/docs/'+'a'.repeat(32), md = '/studio/docs/'+'b'.repeat(32);
const locked = page => page.getByRole('dialog',{name:'登录已失效'});
const focus = page => page.evaluate(()=>window.dispatchEvent(new Event('focus')));
async function run(){
  const browser = await chromium.launch({channel:'chrome'});
  try {
    const context = await browser.newContext();
    const errors = [];
    let user='original', offline=false, posts=0, recovered=0, lost=false;
    const versions={};
    await context.route('**/*',async route=>{
      const req=route.request(), u=new URL(req.url()), p=u.pathname;
      if(u.origin!==base)return route.abort();
      if(p==='/studio/auth/session')return route.fulfill(offline?{status:503}:{json:{enabled:true,user:user&&{id:user,name:'测试账号'}}});
      if(p==='/studio/auth/activity'){
        assert.equal(req.method(),'POST');
        assert.ok(req.headers()['x-magicdoc-account']);
        return route.fulfill({json:{}});
      }
      if(p==='/example/')return route.fulfill({body:'<html></html>',contentType:'text/html'});
      if(p.startsWith('/studio/api/')){
        if(p.endsWith("/personal/state"))return route.fulfill({json:{}});
        if(p.includes('/bootstrap/')){
          assert.equal(req.headers()['x-magicdoc-initial'],'1');
          return route.fulfill({json:{session:{enabled:true,user:user&&{id:user,name:'测试账号'}},resolved:{kind:p.endsWith('b')?'md':'rich'}}});
        }
        if(p.includes('resolve-document'))throw Error('unexpected second lookup');
        if(p.includes('knowledge'))return route.fulfill({json:{nodes:[],locations:{},trash:[]}});
        if(p.endsWith('/'))return route.fulfill({json:[]});
        const metadata={created:Date.now(),updatedAt:Date.now(),name:'联调测试',icon:'',peers:[],online:1,version:versions[p]||0};
        if(req.method()==='GET')return route.fulfill({json:{...metadata,text:'start',content:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'start'}]}]}}});
        posts++;
        const data=req.postDataJSON(), edit=data.steps?.length||data.updates?.length;
        if(edit&&lost){user=null;lost=false}
        if(!user || user!==req.headers()['x-magicdoc-account'])return route.fulfill({status:401,json:{error:'请登录'}});
        if(edit){recovered++;versions[p]=++metadata.version}
        return route.fulfill({json:{...metadata,changes:edit?[{client:data.client,steps:data.steps}]:[],updates:data.updates||[]}});
      }
      const file=p.startsWith('/studio/docs/')?'document.html':p==='/studio/'?'index.html':p.slice('/studio/'.length);
      if(!p.startsWith('/studio/')||!path.resolve(dist,file).startsWith(dist+path.sep))return route.abort();
      return route.fulfill({path:path.join(dist,file)});
    });
    async function open(url){
      const page=await context.newPage();
      page.setDefaultTimeout(8000);
      page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
      await page.goto(base+url);
      return page;
    }
    const home=await open('/studio/');
    await home.getByText('测试账号',{exact:true}).waitFor();
    offline=true;
    await focus(home);
    await home.waitForTimeout(300);
    assert.equal(await locked(home).count(),0);
    offline=false;
    for(const [url,selector] of [[rich,'.ProseMirror'],[md,'.cm-content']]){
      const doc=await open(url), body=doc.locator(selector).first();
      await body.click();
      lost=true;
      const saved=recovered;
      await doc.keyboard.type('draft');
      await locked(doc).waitFor();
      await locked(home).waitFor();
      assert.match(await locked(doc).innerText(),/未保存/);
      assert.equal(await locked(doc).getByRole('link').getAttribute('target'),'_blank');
      const count=posts;
      user='other';
      await focus(doc);
      await doc.waitForTimeout(2400);
      assert.equal(posts,count);
      assert(await locked(doc).isVisible());
      user='original';
      await focus(doc);
      await locked(doc).waitFor({state:'hidden'});
      await doc.getByText('已保存',{exact:true}).first().waitFor();
      assert(recovered>saved);
      assert.match(await body.innerText(),/draft/);
      user=null;
      await focus(doc);
      await locked(doc).waitFor();
      assert.equal(await doc.locator(selector).count(),0);
      assert.equal(await locked(doc).getByRole('link').getAttribute('href'),'/studio/auth/login?next='+encodeURIComponent(url));
      await doc.close();
      user='original';
      await focus(home);
      await locked(home).waitFor({state:'hidden'});
      console.log(url===md?'Markdown':'Rich','401, cross-tab lock, draft recovery, return link passed');
    }
    user=null;
    await locked(home).waitFor();
    assert.equal(await home.getByText('测试账号',{exact:true}).count(),0);
    assert.deepEqual(errors,[]);
    console.log('Workspace polling and transient error checks passed');
  } finally {await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
