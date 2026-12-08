// Pass paths to CommonMark 0.31.2 spec.json and cmark-gfm's GFM 0.29 spec.txt.
// Runs each distinct input through the shipped CodeMirror canvas and preview.
const fs=require('node:fs'),{createHash}=require('node:crypto'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url'),{createRequire}=require('node:module');
const studio=createRequire(path.resolve(__dirname,'../studio/package.json'));
const {chromium}=require('playwright');
const [cmPath,gfmPath,out]=process.argv.slice(2),origin=process.env.STUDIO_ORIGIN||'http://localhost:8084';
function fixture(file,hash){const s=fs.readFileSync(file);assert.equal(createHash('sha256').update(s).digest('hex'),hash);return s.toString();}
const cm=JSON.parse(fixture(cmPath,'d431b29d97b6f73e69d547109cf5081578fac931e72afe95639ebe766c1b2a20')).map(x=>({...x,suite:'CommonMark'}));
const spec=fixture(gfmPath,'7d8e5814befec287ac116786d81ff14e0adc9b13295b4494649e995408fd871c');
const gfm=[];let heading;
for(const m of spec.matchAll(/^#{1,6} ([^\n]+)$|^`{32} example[^\n]*\n([\s\S]*?)^\.\n([\s\S]*?)^`{32}$/gm)){
 if(m[1])heading=m[1];else gfm.push({suite:'GFM',example:gfm.length+1,section:heading,markdown:m[2].replaceAll('→','\t'),html:m[3].replaceAll('→','\t')});
}
assert.equal(cm.length,652);assert.equal(gfm.length,672);fs.mkdirSync(out,{recursive:true});
(async()=>{const b=await chromium.launch({channel:'chrome'});try{
 const p=await b.newPage({viewport:{width:1360,height:800}}),canonicalPage=await b.newPage();
 const errs=[];p.on('pageerror',e=>errs.push(e.message));
 await p.route('**/*',r=>{const u=new URL(r.request().url());return u.origin===origin&&r.request().resourceType()!=='image'?r.continue():r.abort();});
 const file=await p.request.post(origin+'/studio/api/markdown/',{data:{name:'语法全量验收.md',text:''}});
 assert.equal(file.status(),201);await p.goto(origin+'/studio/docs/'+(await file.json()).id);
 const edit=p.getByRole('textbox',{name:'Markdown 源码'});await edit.waitFor();await edit.click();
 const cache=new Map(),cases=[];
 // Expected markup is compared in an inert template on a separate blank page.
 const normalize=html=>canonicalPage.evaluate(html=>{
    const t=document.createElement('template');t.innerHTML=html.trimEnd();
    // Highlighting is presentational: compare the complete original code text.
    for(const code of t.content.querySelectorAll('pre > code'))if(code.querySelector('span[class^="syntax-"]'))code.textContent=code.textContent;
    function shape(n){if(n.nodeType===1)return [n.localName,[...n.attributes].map(a=>[a.name,a.value]).sort(),[...n.childNodes].map(shape)];return [n.nodeType,n.nodeValue];}
    return JSON.stringify([...t.content.childNodes].map(shape));
 },html);
 for(const row of [...cm,...gfm]){
    if(!cache.has(row.markdown)){
        await edit.press(process.platform==='darwin'?'Meta+a':'Control+a');
        // Pasting a URL on selected Markdown intentionally wraps the selection
        // as a link. Start each independent spec document with an empty canvas.
        await edit.press('Backspace');
        const actual=await edit.evaluate(async(el,src)=>{
            const transfer=new DataTransfer();transfer.setData('text/plain',src);
            if(src)el.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:transfer}));
            else el.dispatchEvent(new KeyboardEvent('keydown',{key:'Backspace',bubbles:true,cancelable:true}));
            await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
            return document.querySelector('.markdown-preview').innerHTML;
        },row.markdown);
        cache.set(row.markdown,actual);
    }
    const actual=cache.get(row.markdown),same=(await normalize(actual))===(await normalize(row.html));
    cases.push({suite:row.suite,id:row.example,section:row.section,result:same?'一致':'差异',...(!same?{markdown:row.markdown,expected:row.html,actual}:{})});
 }
 const {micromark}=await import(pathToFileURL(studio.resolve('micromark')));
 // Isolate dialect differences from parser errors. Reference-only HTML stays
 // a string in Node/an inert template. It is never mounted in the application.
 for(const row of cm)assert.equal(micromark(row.markdown,{allowDangerousHtml:true,allowDangerousProtocol:true}).trimEnd(),row.html.trimEnd(),`CommonMark reference #${row.example}`);
 for(const c of cases.filter(c=>c.result==='差异')){
    const comparable=async opts=>(await normalize(micromark(c.markdown,opts)))===(await normalize(c.actual));
    if(c.suite==='GFM'&&c.id===628&&!c.actual.includes('href="ftp:'))c.reason='FTP 裸链接显示为文本';
    else if(c.suite==='GFM'&&[398,426,434,435,436,473,474,475,477].includes(c.id)&&await comparable({}))c.reason='嵌套强调保留层级';
    else if(await comparable({allowDangerousProtocol:true}))c.reason='原始 HTML 转义';
    else if(await comparable({allowDangerousHtml:true}))c.reason='链接协议过滤';
    else if((c.section==='Autolinks')&&c.actual.includes('<a href='))c.reason='裸链接扩展';
    else if(c.suite==='GFM'&&c.section==='Disallowed Raw HTML (extension)')c.reason='原始 HTML 转义';
    else c.reason='待复核';
 }
 const extraSrc='中文🌱[^注]\n\n[^注]: 注释内容\n\n- [x] 已完成\n- [ ] 待办\n\n|左|右|\n|:--|--:|\n|甲|乙|\n\n~~删除~~ 与 `~~原文~~`\n\n```mermaid\ngraph LR\n```\n\n$E=mc^2$\n';
 await edit.press(process.platform==='darwin'?'Meta+a':'Control+a');await edit.press('Backspace');
 await p.keyboard.insertText(extraSrc);
 const preview=p.locator('.markdown-preview');
 await preview.locator('section.footnotes').waitFor();
 for(const width of [1360,480]){
    await p.setViewportSize({width,height:800});await p.getByRole('button',{name:'预览',exact:true}).click();
    assert.deepEqual(await preview.evaluate(el=>({
        note:!!el.querySelector('sup a[href^="#"]')&&el.querySelector('.footnotes').textContent.includes('注释内容'),
        checks:[...el.querySelectorAll('input[type=checkbox]')].map(i=>[i.checked,i.disabled]),
        align:[...el.querySelectorAll('th')].map(n=>n.getAttribute('align')),
        strike:el.querySelector('del')?.textContent,code:el.querySelector('code')?.textContent,
        mermaid:el.querySelector('code.language-mermaid')?.textContent.trim(),math:el.textContent.includes('$E=mc^2$'),
        inBounds:el.getBoundingClientRect().right<=innerWidth+1
    })),{note:true,checks:[[true,true],[false,true]],align:['left','right'],strike:'删除',code:'~~原文~~',mermaid:'graph LR',math:true,inBounds:true});
 }
 fs.writeFileSync(path.join(out,'syntax-results.json'),JSON.stringify({distinctInputs:cache.size,referenceCommonMark:cm.length,extraWidths:[1360,480],errors:errs,cases},null,2));
 for(const suite of ['CommonMark','GFM']){const list=cases.filter(r=>r.suite===suite);console.log(suite,list.filter(r=>r.result==='一致').length,'/',list.length,'match expected DOM');}
 assert.deepEqual(errs,[]);
 assert.deepEqual(cases.filter(c=>c.reason==='待复核').map(c=>[c.suite,c.id]),[]);
}finally{await b.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
