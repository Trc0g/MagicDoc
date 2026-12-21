// Check real title actions, popup bounds, and canvas context menus on disposable copies.
const officeFrame=require('./office-frame.cjs');
const {chromium}=require('playwright'),fs=require('node:fs'),path=require('node:path');
const [manifest,out]=process.argv.slice(2),files=JSON.parse(fs.readFileSync(manifest));
const origin=process.env.STUDIO_ORIGIN||'http://localhost:8084';
(async()=>{const b=await chromium.launch({channel:'chrome'});try{
    for(const [ext,file] of Object.entries(files)){
        const ctx=await b.newContext({permissions:['clipboard-read','clipboard-write']}),p=await ctx.newPage(),results=[];
        p.setDefaultTimeout(5500);
        try{
            const url=origin+'/studio/?file='+encodeURIComponent(file);await p.goto(url);
            const f=await officeFrame(p);
            await f.locator('.md-reader-rail,.md-word,.md-sheet').first().waitFor({timeout:30000});
            const frame=p.frames().find(x=>/editor\/main\/index/.test(x.url()));
            await frame.waitForFunction(()=>(window.DE||window.SSE||window.PE||window.PDFE||window.VE)?.getController('Main')?._isDocReady,null,{timeout:30000});
            for(const width of [1360,480]){
                await p.setViewportSize({width,height:800});
                const header=await p.locator('.doc-mast').evaluate(el=>{
                    const a=el.querySelector('h1').getBoundingClientRect(),buttons=[...el.querySelectorAll('button,a')].map(n=>n.getBoundingClientRect());
                    return {titleWidth:a.width,overlaps:buttons.filter(r=>Math.min(a.right,r.right)-Math.max(a.left,r.left)>1&&r.height>0).length};
                });results.push({width,header});
                const star=p.getByRole('button',{name:'星标'}),prev=await star.getAttribute('aria-pressed');await star.click();
                results.push({width,starChanged:await star.getAttribute('aria-pressed')!==prev});await star.click();
                await p.getByRole('button',{name:'分享',exact:true}).click();
                await p.getByRole('button',{name:'复制本机编辑链接'}).click();
                results.push({width,shareMatches:await p.evaluate(()=>navigator.clipboard.readText())===url});
                await p.getByRole('button',{name:'文档操作'}).click();
                const menu=p.locator('.doc-title-menu');await menu.waitFor();
                const dimensions=()=>menu.evaluate(n=>{const r=n.getBoundingClientRect();return {items:n.innerText.trim().split('\n').filter(Boolean),outside:r.top<0||r.right>innerWidth+1||r.left<0||r.bottom>innerHeight+1,overflow:n.scrollHeight-n.clientHeight}});
                results.push({width,titleMenu:await dimensions()});
                for(const detail of await menu.locator('summary').all()){await detail.click();results.push({width,section:await detail.textContent(),...await dimensions()});await detail.click();}
                await p.keyboard.press('Escape');await menu.waitFor({state:'hidden'});
                const targets=ext==='pptx'?['#id_viewer','#id_thumbnails']:ext==='xlsx'?['#ws-canvas-outer','.sheet-tab.active']:['#editor_sdk'];
                for(const target of targets){
                    const node=f.locator(target+':visible').first();if(!await node.count())continue;
                    const box=await node.boundingBox();
                    if(box){
                        const x=box.x+box.width*.5,y=box.y+Math.min(90,box.height*.35);
                        await p.mouse.click(x,y);await p.mouse.click(x,y,{button:'right'});
                        const popup=f.locator('.dropdown-menu:visible');await popup.first().waitFor({timeout:1800}).catch(()=>{});
                        results.push({width,target,contextMenu:await popup.allInnerTexts()});await p.keyboard.press('Escape');
                    }
                }
                await p.screenshot({path:path.join(out,`${ext}-shell-${width}.png`)});
            }
        }catch(e){results.push({error:String(e).slice(0,550)});}
        fs.writeFileSync(path.join(out,ext+'-shell.json'),JSON.stringify(results,null,2));await ctx.close();
    }
}finally{await b.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
