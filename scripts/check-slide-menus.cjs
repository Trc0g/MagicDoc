// Open each slide command group, measure the live SDK controls and activate a gallery.
// NODE_PATH=<path containing playwright> node scripts/check-slide-menus.cjs <Studio PPTX URL>
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
    const browser=await chromium.launch({channel:'chrome'});
    try{
        const page=await browser.newPage(),errors=[];
        page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);
        await page.goto(process.argv[2]);
        const f=page.frameLocator('iframe[title]').frameLocator('[name=frameEditor]');
        for(const width of [1280,480]){
            await page.setViewportSize({width,height:740});
            // draw/transit/animate are promoted to the main bar; design is covered by 格式/主题.
            const promoted={draw:'绘图',transit:'切换',animate:'动画'};
            for(const id of ['home','ins','draw','transit','animate','review','view']){
                if(promoted[id]){
                    await f.locator('.md-slide-tools').getByRole('button',{name:promoted[id],exact:true}).click();
                }else{
                    await f.locator('.md-slide-tools').getByRole('button',{name:'更多',exact:true}).click();
                    const label=id==='review'?'审阅':await f.locator(`[data-command-group="${id}"]`).textContent();
                    await f.locator('.md-reader-menu').getByRole('menuitem',{name:label,exact:true}).click();
                }
                const panel=f.locator('[data-md-command-surface]');
                await panel.waitFor();
                const result=await panel.evaluate(el=>{
                    const r=el.getBoundingClientRect();
                    const nodes=[...el.querySelectorAll(':scope > header,.group > .btn-slot,.group > .elset,.group > .combo-dataview')];
                    const rects=nodes.map(n=>n.getBoundingClientRect()).filter(b=>b.width&&b.height);
                    const overlap=rects.some((a,i)=>rects.slice(i+1).some(b=>Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1));
                    return {inBounds:r.left>=0&&r.right<=innerWidth+1,overflow:el.scrollWidth-el.clientWidth,overlap};
                });
                assert(result.inBounds&&result.overflow<=1&&!result.overlap,id+' @'+width+': '+JSON.stringify(result));
                if(id==='transit'){
                    await panel.getByRole('button',{name:'切换效果',exact:true}).click();
                    await panel.locator('.menu-picker:visible .item').first().waitFor();
                    await page.keyboard.press('Escape');
                }
                if(await panel.isVisible())await panel.getByRole('button',{name:'关闭工具面板'}).click();
            }
            for(const [name,section] of [['格式','背景填充'],['主题','主题配色']]){
                await f.locator('.md-slide-tools').getByRole('button',{name,exact:true}).click();
                const pane=f.locator('.md-slide-properties');
                await pane.getByText(section,{exact:true}).waitFor();
                const r=await pane.boundingBox();assert(r && r.width<=320 && r.x>=0 && r.x+r.width<=width+1);
                if(width>=640){
                    const canvas=await f.locator('#editor-container').boundingBox();
                    assert(canvas.x+canvas.width<=r.x+1,'the properties panel covers the slide');
                }
                await pane.getByRole('button',{name:'关闭工具面板'}).click();
            }
            console.log(`Seven command menus and two property panels passed at ${width}px`);
        }
        assert.deepEqual(errors,[]);
    }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
