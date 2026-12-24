// Open each slide command group, measure the live SDK controls and activate a gallery.
// NODE_PATH=<path containing playwright> node scripts/check-slide-menus.cjs <Studio PPTX URL>
const officeFrame=require('./office-frame.cjs');
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
    const browser=await chromium.launch({channel:'chrome'});
    try{
        const page=await browser.newPage(),errors=[];
        page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);
        await page.goto(process.argv[2]);
        const f=await officeFrame(page);
        await page.getByRole('button',{name:'开始演示',exact:true}).waitFor();
        await f.locator('.md-slide-add:not(:disabled)').waitFor();
        for(const width of [1280,480]){
            await page.setViewportSize({width,height:740});
            const tools=f.locator('.md-slide-tools');
            if(width>=1280){
                const aligned=await f.locator('.md-slide-tabrow').evaluate(row=>{
                    const tabs=row.querySelector('.md-slide-tabs')?.getBoundingClientRect();
                    const bar=row.getBoundingClientRect();
                    return tabs ? Math.abs((tabs.left+tabs.right)/2 - (bar.left+bar.right)/2) : Infinity;
                });
                assert(aligned<=2,'tab strip not centered @'+width+': offset='+aligned);
            }
            for(const id of ['home','ins','design','transit','animate','view']){
                const tab=f.locator(`[data-slide-tab="${id}"]`);
                await tab.click();
                const pane=tools.locator(`[data-slide-pane="${id}"]`);
                await pane.waitFor();
                assert.equal(await tab.getAttribute('aria-selected'),'true');
                assert.equal(await tools.locator('.md-slide-pane:visible').count(),1);
                const result=await pane.evaluate(el=>{
                    const r=el.parentElement.getBoundingClientRect();
                    const nodes=Array.from(el.children).map(n=>n.getBoundingClientRect()).filter(b=>b.width&&b.height);
                    const overlap=nodes.some((a,i)=>nodes.slice(i+1).some(b=>Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1));
                    const canvas=document.querySelector('#viewport-vbox-layout>.middle').getBoundingClientRect();
                    return {tools:r.toJSON(),canvasTop:canvas.top,inBounds:r.left>=0&&r.right<=innerWidth+1&&r.bottom<=canvas.top+1,controls:nodes.length,overlap};
                });
                assert(result.inBounds&&result.controls&&!result.overlap,id+' @'+width+': '+JSON.stringify(result));
                if(id==='ins'){
                    await pane.getByRole('button',{name:'手绘',exact:true}).click();
                    const drawPanel=f.locator('#draw-ink-panel[data-md-command-surface]');
                    await drawPanel.waitFor();
                    assert.equal(await drawPanel.locator('.md-reader-heading').count(),0,'draw popover should not render heading @'+width);
                    const r=await drawPanel.boundingBox();
                    assert(r && r.width<=190 && r.x>=0 && r.x+r.width<=width+1 && r.y>=0 && r.y+r.height<=740+1,'draw popover bounds @'+width+': '+JSON.stringify(r));
                    const drawSlots=await drawPanel.locator('.btn-slot:visible').count();
                    assert.equal(drawSlots,4,'draw popover controls @'+width);
                    await page.keyboard.press('Escape');
                    await drawPanel.waitFor({state:'hidden'});
                }
                if(id==='transit'){
                    await pane.getByRole('button',{name:'切换效果',exact:true}).click();
                    await f.locator('.menu-picker:visible .item').first().waitFor();
                    await page.keyboard.press('Escape');
                }
            }
            await f.locator('[data-slide-tab="design"]').click();
            for(const [name,section] of [['背景','背景填充'],['主题配色','主题配色']]){
                await f.locator('.md-slide-tools').getByRole('button',{name,exact:true}).click();
                const pane=f.locator('.md-slide-properties');
                await pane.getByText(section,{exact:true}).waitFor();
                const r=await pane.boundingBox();assert(r && r.width<=320 && r.x>=0 && r.x+r.width<=width+1);
                assert(r.y>=0 && r.y+r.height<=740+1,'properties popover exceeds the viewport');
                await page.keyboard.press('Escape');
                await pane.waitFor({state:'hidden'});
            }
            await f.locator('[data-slide-tab="view"]').click();
            await f.locator('#slot-btn-slide-master button').click();
            const masterTab=f.locator('[data-slide-tab="slideMaster"]');
            await masterTab.waitFor();
            assert.equal(await masterTab.getAttribute('aria-selected'),'true');
            assert.equal(await f.locator('.panel[data-md-command-surface]:visible').count(),0,'slide master should not open a detached drawer @'+width);
            const masterPane=tools.locator('[data-slide-pane="slideMaster"]');
            await masterPane.waitFor();
            assert.equal(await masterPane.locator('.btn-slot:visible').count(),5,'slide master toolbar controls @'+width);
            await f.locator('.md-slide-exit-master').click();
            await masterTab.waitFor({state:'hidden'});
            console.log(`Six command tabs, draw popover, slide master mode, and two property panels passed at ${width}px`);
        }
        assert.deepEqual(errors,[]);
    }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
