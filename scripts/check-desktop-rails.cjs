// Run against two editable fixtures on the deployed Studio. The tests navigate
// the live UI and enumerate injected tabs; they do not write to the documents.
// NODE_PATH=<directory containing playwright> node scripts/check-desktop-rails.cjs <docx URL> <xlsx URL>
const officeFrame=require('./office-frame.cjs');
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const [wordURL,sheetURL]=process.argv.slice(2);
if(!wordURL||!sheetURL)throw Error('Expected Studio DOCX and XLSX URLs');
(async()=>{
    const browser=await chromium.launch({channel:'chrome'});
    try{
        for(const [sheet,url] of [[false,wordURL],[true,sheetURL]]){
            const page=await browser.newPage({viewport:{width:1360,height:800}});
            page.setDefaultTimeout(12000);
            const errors=[];page.on('pageerror',e=>errors.push(e.message));
            await page.goto(url);
            const f=await officeFrame(page);
            await f.locator(sheet?'#id-toolbar-btn-bold:not(.disabled):not(:disabled)':'.md-word-ribbon-ready .md-word').waitFor({timeout:30000});
            await f.locator('body').evaluate((_,isSheet)=>{
                const toolbar=(isSheet?SSE:DE).getController('Toolbar').toolbar;
                if ('setTab' in toolbar || 'activateNativeRibbonTab' in toolbar) throw Error('Legacy toolbar API is still reachable');
            },sheet);
            if(sheet){
                for(const [slot,more] of [['fontcolor','工作簿主题色'],['borders','边框颜色']]){
                    const source=f.locator('#slot-btn-'+slot);
                    await source.locator('.dropdown-toggle').click();
                    await f.locator('.md-sheet-colors').getByRole('button',{name:more,exact:true}).click();
                    if(slot==='borders') await f.locator('.md-sheet-colors .md-color-head').waitFor();
                    else await source.locator('.dropdown-menu:visible').first().waitFor();
                    await page.keyboard.press('Escape');
                }
                await f.getByRole('tab',{name:'插入',exact:true}).click();
                await f.locator('[data-insert-image]').waitFor();
                await f.getByRole('tab',{name:'开始',exact:true}).click();
                await f.locator('[data-sheet-menu="数字格式"]').waitFor();
            }else{
                await page.getByRole('button',{name:'文档操作'}).click();
                await page.getByText('适合宽度',{exact:true}).click();
                const frame=page.frames().find(frame=>frame.url().includes('/documenteditor/main/'));
                await frame.waitForFunction(()=>DE.getController('Main').api.WordControl.m_nZoomType===1);
                await f.locator('[data-word-tab="ins"]').click();
                await f.locator('[data-word-pane="ins"]').getByText('表格',{exact:true}).first().waitFor();
                await f.locator('[data-word-tab="home"]').click();
            }
            const tabs=await f.locator('body').evaluate(()=>{
                return [...document.querySelectorAll('#toolbar .box-panels>.panel[data-tab]')].map(panel=>{
                    Common.NotificationCenter.trigger('tab:set-active',panel.dataset.tab);
                    const active=document.querySelector('#toolbar .box-panels>.panel.active');
                    if(active?.dataset.tab!=='home'||document.querySelector('#app-title').getBoundingClientRect().height)
                        throw Error('Legacy ribbon for '+panel.dataset.tab);
                    return panel.dataset.tab;
                });
            });
            assert(tabs.includes(sheet?'pivot':'headerfooter'));assert.deepEqual(errors,[]);
            console.log((sheet?'XLSX':'DOCX')+': '+tabs.join(', '));await page.close();
        }
    }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
