// Two independent clients must see each other's named, versioned carets.
const {chromium}=require('playwright'),assert=require('node:assert/strict');
(async()=>{const b=await chromium.launch({channel:'chrome'});try{
 const origin=process.env.STUDIO_ORIGIN||'http://localhost:8084',a=await b.newPage(),c=await b.newPage();
 const r=await a.request.post(origin+'/studio/api/markdown/',{data:{name:'协作光标验收.md',text:'0123456789'}});assert.equal(r.status(),201);
 const {id}=await r.json(),url=origin+'/studio/docs/'+id;const errors=[];
 for(const p of [a,c])p.on('pageerror',e=>errors.push(e.message));
 const name=async(p,n)=>{
    await p.getByRole('button',{name:'文档与显示设置'}).click();
    await p.getByLabel('协作昵称').fill(n);await p.getByRole('button',{name:'保存',exact:true}).click();await p.keyboard.press('Escape');
 };
 await Promise.all([a.goto(url),c.goto(url)]);await Promise.all([name(a,'小林'),name(c,'阿晴')]);
 const ed=p=>p.getByRole('textbox',{name:'Markdown 源码'});
 const caret=(p,n)=>p.locator('.md-peer-caret').filter({hasText:n});
 await Promise.all([caret(a,'阿晴').waitFor(),caret(c,'小林').waitFor()]);
 await ed(c).click();await ed(c).press('Home');await ed(c).press('ArrowRight');await ed(c).press('ArrowRight');await ed(c).press('Shift+ArrowRight');
 await a.waitForFunction(()=>document.querySelector('.md-peer-selection')?.textContent==='2');
 await ed(a).click();await ed(a).press('Home');await a.keyboard.insertText('🌱');
 await c.waitForFunction(()=>document.querySelector('.cm-line')?.textContent.includes('🌱'));
 const doc=await a.request.get(origin+'/studio/api/markdown/'+id);
 assert.equal((await doc.json()).text,'🌱0123456789');
 await a.waitForFunction(()=>{
    const n=document.querySelector('.md-peer-caret[aria-label="阿晴的光标"]');
    if(!n)return false;
    const r=document.createRange();r.setStart(n.closest('.cm-line'),0);r.setEndBefore(n);
    return r.toString()==='🌱012';
 });
 await c.getByRole('button',{name:'预览',exact:true}).click();await caret(a,'阿晴').waitFor({state:'detached'});
 await c.getByRole('button',{name:'分栏',exact:true}).click();await caret(a,'阿晴').waitFor();
 assert.equal(await a.locator('.md-peer-name').filter({hasText:'小林'}).count(),0);
 await c.close();await caret(a,'阿晴').waitFor({state:'detached',timeout:18000});assert.deepEqual(errors,[]);
 console.log('Bidirectional nicknames, selected text, caret mapping after emoji edit, preview and peer expiry passed');
}finally{await b.close();}})().catch(e=>{console.error(e);process.exitCode=1});
