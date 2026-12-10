// Exercise selection, history and formatting via the deployed toolbar, including a narrow viewport.
const assert=require('node:assert/strict'),{chromium}=require('playwright');
(async()=>{const b=await chromium.launch({channel:'chrome'});
try{
 const root=process.env.STUDIO_ORIGIN||'http://localhost:8084',p=await b.newPage({viewport:{width:1280,height:760}});
 const r=await p.request.post(root+'/studio/api/markdown/',{data:{name:'工具栏验收.md',text:'示例'}});assert.equal(r.status(),201);
 await p.goto(root+'/studio/docs/'+(await r.json()).id);
 const edit=p.getByRole('textbox',{name:'Markdown 源码'}),button=name=>p.getByRole('button',{name,exact:true}),view=p.locator('.markdown-preview');
 await edit.waitFor();await edit.click();await edit.press(process.platform==='darwin'?'Meta+a':'Control+a');
 await button('粗体').click();await view.getByText('示例',{exact:true}).locator('xpath=self::strong').waitFor();
 await button('撤销').click();assert.equal(await edit.innerText(),'示例');
 await button('重做').click();await view.locator('strong').waitFor();
 const heading=p.getByRole('combobox',{name:'段落级别'});
 await heading.click();await p.getByRole('option',{name:'标题 4',exact:true}).click();await view.locator('h4 strong').waitFor();
 assert.equal((await heading.innerText()).trim(),'标题 4');
 for(const [action,selector] of [['无序列表','ul li'],['有序列表','ol li'],['任务列表','input[type=checkbox]'],['引用','blockquote'],['斜体','em'],['删除线','del'],['代码块','pre code'],['表格','table th'],['分隔线','hr'],['图片','img'],['链接','a']]){
    await edit.fill('内容');await edit.press(process.platform==='darwin'?'Meta+a':'Control+a');await button(action).click();await view.locator(selector).first().waitFor({state:'attached'});
 }
 for(const width of [1280,480,360]){
   await p.setViewportSize({width,height:760});await button('预览').click();assert(await button('粗体').isDisabled());await button('分栏').click();
   assert(await edit.isVisible());assert.equal(await p.locator('.mdx-bar').evaluate(el=>el.scrollWidth<=innerWidth&&el.offsetHeight<=42),true);
 }
 assert.equal(await p.getByRole('button',{name:'文档与显示设置'}).count(),0,'custom collaboration nickname must stay removed');
 assert.equal(await p.getByRole('button',{name:/^(隐藏|显示)行号$/}).count(),0);
 assert(await p.locator('.cm-lineNumbers').isVisible());
 console.log('Markdown toolbar: heading, inline/block commands, undo/redo, preview and 3 widths passed.');
}finally{await b.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
