// Inspect the deployed desktop editors, using disposable files (the probes can edit them).
// Usage: node scripts/audit-tool-surfaces.cjs <files.json> <output-dir> [extension]
// files.json maps docx/xlsx/pptx/pdf/vsdx to uploaded, disposable file names.
const {chromium}=require('playwright');
const fs=require('node:fs'),path=require('node:path');
const [manifest,out,only]=process.argv.slice(2), files=JSON.parse(fs.readFileSync(manifest));
fs.mkdirSync(out,{recursive:true});
const selected='button,input:not([type=hidden]),select,[role=checkbox]:not(input),a[role^=menuitem]';
const panels='[data-md-command-surface],[data-md-sheet-panel=commands],.md-fly,.md-reader-menu,.md-sheet-menu';
const rootFor={docx:'.md-word',xlsx:'.md-sheet',pptx:'.md-reader-rail',pdf:'.md-reader-rail',vsdx:'.md-reader-rail'};
function inventory(el,sel){
    const nodes=[...el.querySelectorAll(sel)].filter(n=>n.getClientRects().length&&getComputedStyle(n).visibility==='visible'&&getComputedStyle(n).opacity!=='0');
    return nodes.map((n,i)=>{
        n.dataset.auditControl=String(i);
        const text=x=>(x||'').trim().replace(/\s+/g,' ');
        const label=text(n.getAttribute('aria-label')||n.innerText||n.getAttribute('title')||n.closest('[data-original-title]')?.getAttribute('data-original-title')||n.parentElement.querySelector(':scope >.caption')?.textContent);
        return {i,label,ref:n.closest('.btn-slot[id],[id^="slot-"],[data-md-menu]')?.id||n.id||n.querySelector('use')?.getAttribute('href')||'',tag:n.tagName,disabled:n.matches(':disabled,[aria-disabled=true]')||!!n.closest('.disabled'),popup:n.getAttribute('aria-haspopup')||n.getAttribute('data-toggle')||''};
    });
}
function hit(n){
    n.scrollIntoView({block:'nearest',inline:'nearest'});const r=n.getBoundingClientRect(),x=(r.left+r.right)/2,y=(r.top+r.bottom)/2;
    const top=document.elementFromPoint(x,y);
    return {w:Math.round(r.width),h:Math.round(r.height),hit:!!top&&(top===n||n.contains(top)||top.closest('label')?.control===n),over:top?.closest('button,input,[role=checkbox]')?.outerHTML.slice(0,140)};
}
async function audit(browser,ext,mode='edit'){
    const id=mode==='edit'?ext:ext+'-'+mode,p=await browser.newPage(),rows=[],groups=[],errors=[],failures=[];
    p.setDefaultTimeout(3500);p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>(d.type()==='beforeunload'?d.accept():d.dismiss()).catch(()=>{}));
    const file=encodeURIComponent(files[ext]),base=process.env.STUDIO_ORIGIN||'http://localhost:8084';
    const normal=mode==='edit'||ext==='vsdx',url=normal?`${base}/studio/?file=${file}`:`${base}/example/editor?fileName=${file}&mode=${mode}&lang=zh`;
    const persist=()=>fs.writeFileSync(path.join(out,id+'.json'),JSON.stringify({id,groups,rows,errors,failures},null,2));
    try{
        await p.goto(url);const f=(normal?p.frameLocator('iframe[title]'):p).frameLocator('[name=frameEditor]');
        const surface=normal?rootFor[ext]:'.md-reader-rail';
        await f.locator(surface).waitFor({timeout:35000});await f.locator('#loading-mask').waitFor({state:'detached',timeout:35000});
        const app={evaluate:(...args)=>p.frames().find(x=>/editor\/main\/index/.test(x.url())).evaluate(...args)};
        const ready=async()=>{
            const frame=p.frames().find(x=>/editor\/main\/index/.test(x.url()));
            await frame.waitForFunction(()=> (window.SSE||window.PE||window.PDFE||window.VE||window.DE)?.getController('Main')?._isDocReady || document.querySelector('.asc-window .msg'),null,{timeout:30000});
            await f.locator('.asc-loadmask:visible,.modals-mask:visible').first().waitFor({state:'hidden',timeout:7000});
        };await ready();
        const nav=async key=>{await app.evaluate(key=>{
            const ctx=window.SSE||window.PE||window.PDFE||window.VE||window.DE;ctx.getController('Toolbar').toolbar.requestToolbarTab(key);
        },key);};
        const reset=async()=>{
            await p.keyboard.press('Escape').catch(()=>{});
            const close=f.locator('button[aria-label="关闭工具面板"]:visible').last();if(await close.count())await close.click({timeout:650}).catch(()=>{});
        };
        const settled=()=>app.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
        // Use the router for dynamic/contextual groups; UI opening paths are also exercised
        // by the separate rails and slide-menu checks.
        const tabs=await f.locator('#toolbar .box-tabs .ribtab>a').evaluateAll(a=>a.filter(n=>n.dataset.tab&&n.dataset.tab!=='file'&&document.querySelector(`.box-panels>.panel[data-tab="${n.dataset.tab}"]`)).map(n=>({key:n.dataset.tab,name:n.dataset.title||n.textContent,context:n.parentElement.style.display==='none'})));
        const rich=normal&&['docx','xlsx'].includes(ext);
        const surfaces=[{key:'rail',name:'主工具栏'},...tabs.filter(t=>!t.context&&(!rich||t.key!=='home'))];
        if(!rich)surfaces.push({key:'reader-file',name:'文件菜单'});
        if(rich)surfaces.push(...(ext==='docx'?['file','插入','字体','样式','字号']:['文件','插入','更多']).map(s=>({key:'menu/'+s,name:s})));
        async function open(g){
            await reset();
            if(g.key==='rail')return f.locator(surface);
            if(g.key==='reader-file'){
                await f.locator(surface).getByRole('button',{name:'菜单',exact:true}).click();
                return f.locator('.md-reader-menu:visible');
            }
            if(g.key.startsWith('menu/')){
                const k=g.key.slice(5),s=ext==='docx'?(k==='file'?'[data-word-menu=file]':`[data-md-menu="${k}"]`):`[data-sheet-menu="${k}"]`;
                await f.locator(surface+' '+s+':visible').first().click();
            }else if(!rich){
                const trigger=f.locator(`[data-command-group="${g.key}"]`);
                if(await trigger.isVisible())await trigger.click();
                else if(ext==='pptx'&&normal){
                    if(g.key==='home')await f.locator('.md-slide-tools').getByRole('button',{name:'格式',exact:true}).click();
                    else{
                        await f.locator('.md-slide-tools').getByRole('button',{name:'更多',exact:true}).click();
                        await f.locator('.md-reader-menu').getByRole('menuitem',{name:await trigger.textContent(),exact:true}).click();
                    }
                }else throw Error('当前权限和选区未提供入口');
            }else await nav(g.key);
            const panel=f.locator(panels).filter({visible:true}).last();await panel.waitFor({timeout:1500});return panel;
        }
        for(const width of [1360,480]){
            await p.setViewportSize({width,height:800});
            for(const g of surfaces){
                try{
                    const panel=await open(g);await settled();
                    const rect=await panel.evaluate(n=>{const r=n.getBoundingClientRect();return {panelWidth:r.width,overflow:n.scrollWidth-n.clientWidth,outside:r.left< -1||r.right>innerWidth+1||r.top< -1||r.bottom>innerHeight+1}});
                    const list=await panel.evaluate(inventory,selected);
                    groups.push({width,...g,controls:list.length,...rect});
                    if(!g.key.startsWith('menu/')||!['字体','字号'].includes(g.name))await p.screenshot({path:path.join(out,`${id}-${width}-${g.key.replace('/','_')}.png`),timeout:3000}).catch(()=>{});
                    for(const item of list){
                        const node=panel.locator(`[data-audit-control="${item.i}"]`).first();
                        const measurement=await node.evaluate(hit);
                        rows.push({width,group:g.key,...item,...measurement});
                    }
                }catch(e){failures.push({width,group:g.key,error:String(e).split('\n')[0]});}
                persist();
            }
        }
        // Click individual command-surface entries on a fresh wide viewport.
        // Exclude destructive/global or OS operations; model-changing golden paths
        // are separately checked by export + reopen. Never infer correctness from a click.
        await p.setViewportSize({width:1360,height:800});
        const skip=/打印|删除|清除全部|保护|加密|外部|宏|历史|发送|发布|共享|分享|聊天|返回工作台|退出|反馈|关于|下载|另存|插件|全屏|录制|运行脚本|播放|演示者|重命名|密码|邮件|账号|签名|保存|数据源/;
        for(const g of surfaces){
            const items=rows.filter(r=>r.width===1360&&r.group===g.key);
            if(!items.length)continue;
            await p.goto(url,{waitUntil:'domcontentloaded',timeout:30000});await f.locator(surface).waitFor({timeout:30000});await ready();
            for(const item of items){
                if(item.disabled){item.probe='禁用';continue;}
                if(skip.test(item.label+' '+item.ref)||!item.hit||item.tag==='INPUT'||g.key==='menu/字体'||g.key==='menu/字号'){item.probe='专项或需上下文';continue;}
                try{
                    const panel=await open(g);const current=await panel.evaluate(inventory,selected);
                    const target=current[item.i];
                    if(!target||target.label!==item.label||target.ref!==item.ref||target.disabled){item.probe='选区或命令已变化';continue;}
                    const b=panel.locator(`[data-audit-control="${item.i}"]`).first();
                    const before=await b.evaluate(n=>[n.getAttribute('aria-pressed'),n.className,n.getAttribute('aria-expanded')].join('|'));
                    await b.click({timeout:800});await settled();
                    const effect=await app.evaluate(()=>({
                        dialog:[...document.querySelectorAll('.asc-window')].find(n=>n.getBoundingClientRect().width)?.innerText.trim().slice(0,80),
                        menu:[...document.querySelectorAll('.open>.dropdown-menu,.md-type-list,.md-reader-menu,.md-fly,.md-sheet-menu,[data-md-command-surface],[data-md-sheet-panel=commands]')].filter(n=>n.getBoundingClientRect().width).at(-1)?.innerText.trim().slice(0,75),
                        options:[...document.querySelectorAll('.open>.dropdown-menu [role^=menuitem],.md-type-list [role^=menuitem],.md-reader-menu [role^=menuitem],.md-fly [role^=menuitem],.md-sheet-menu [role^=menuitem]')].filter(n=>n.getBoundingClientRect().width).map(n=>n.innerText.trim()||n.getAttribute('aria-label')).filter(Boolean)
                    }));
                    item.probe='已点击';item.effect=effect;
                    if(await b.count())item.stateChanged=before!==await b.evaluate(n=>[n.getAttribute('aria-pressed'),n.className,n.getAttribute('aria-expanded')].join('|')).catch(()=>before);
                    await reset();
                    if(await f.locator('.asc-window:visible,.modals-mask:visible').count()){
                        const cancel=f.locator('.asc-window:visible').getByText(/^(取消|关闭|否)$/).last();if(await cancel.count())await cancel.click({timeout:800}).catch(()=>{});
                        if(await f.locator('.modals-mask:visible').count()){await p.goto(url,{waitUntil:'domcontentloaded',timeout:30000});await f.locator(surface).waitFor({timeout:30000});await ready();}
                    }
                    if(await f.locator('#pe-preview:visible').count())await f.locator('#btn-preview-close').evaluate(n=>n.click());
                }catch(e){item.probe='需复核';item.detail=String(e).split('\n')[0];}
            }
            persist();
        }
    }catch(e){failures.push({error:String(e).slice(0,450)});}finally{persist();await p.close();}
    console.log(id,groups.length,'surfaces,',rows.length,'controls including widths,',errors.length,'JS errors');
}
(async()=>{const b=await chromium.launch({channel:'chrome'});try{
    const runs=only?only.split(',').map(s=>s.split('-')):[['docx','edit'],['xlsx','edit'],['pptx','edit'],['pdf','edit'],['vsdx','edit'],['docx','view'],['docx','comment'],['xlsx','view'],['pptx','view'],['pdf','view']];
    for(let i=0;i<runs.length;i+=3)await Promise.all(runs.slice(i,i+3).map(([e,m])=>audit(b,e,m)));
}finally{await b.close();}})().catch(e=>{console.error(e);process.exitCode=1});
