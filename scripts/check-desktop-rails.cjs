// Run against two editable fixtures on the deployed Studio. The tests navigate
// the live UI and enumerate injected tabs; they do not write to the documents.
// NODE_PATH=<directory containing playwright> node scripts/check-desktop-rails.cjs <docx URL> <xlsx URL>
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
            const f=page.frameLocator('iframe[title]').frameLocator('[name=frameEditor]');
            await f.locator(sheet?'#id-toolbar-btn-bold:not(.disabled):not(:disabled)':'.md-word-ribbon-ready .md-word').waitFor({timeout:30000});
            await f.locator('body').evaluate((_,isSheet)=>{
                const toolbar=(isSheet?SSE:DE).getController('Toolbar').toolbar;
                if ('setTab' in toolbar || 'activateNativeRibbonTab' in toolbar) throw Error('Legacy toolbar API is still reachable');
            },sheet);
            if(sheet){
                for(const [slot,more] of [['fontcolor','工作簿主题色'],['borders','更多边框']]){
                    const source=f.locator('#slot-btn-'+slot);
                    await source.locator('.dropdown-toggle').click();
                    await f.locator('.md-sheet-colors').getByRole('button',{name:more,exact:true}).click();
                    await source.locator('.dropdown-menu:visible').first().waitFor();
                    await page.keyboard.press('Escape');
                }
                await f.locator('[data-sheet-menu="图片"]').click();
                await f.getByRole('menuitem',{name:'浮动图片',exact:true}).click();
                await f.getByText('来自URL地址的图片',{exact:true}).filter({visible:true}).click();
                const imageDialog=f.locator('.asc-window:visible').last();
                await imageDialog.locator('[result=cancel]').click();
                await f.locator('.modals-mask:visible').waitFor({state:'hidden'});
                await f.getByRole('button',{name:'插入',exact:true}).first().click();
                await f.getByRole('menuitem',{name:'更多插入选项'}).click();
            }else{
                await page.getByRole('button',{name:'文档操作'}).click();
                await page.getByText('更多操作',{exact:true}).click();
                await page.getByText('专业选项卡',{exact:true}).click();
                await page.getByRole('button',{name:'审阅',exact:true}).click();
            }
            await f.getByRole('button',{name:'关闭工具面板'}).click();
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
