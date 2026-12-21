// A 3-page PDF and an XLSX table with numbers allow navigation and chart insertion.
const officeFrame=require('./office-frame.cjs');
const {chromium}=require('playwright'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const [pdf,sheet,out]=process.argv.slice(2),origin=process.env.STUDIO_ORIGIN||'http://localhost:8084';
(async()=>{const b=await chromium.launch({channel:'chrome'});try{
    for(const [ext,fixture] of [['pdf',pdf],['xlsx',sheet]]){
        const p=await b.newPage({viewport:{width:480,height:800}});p.setDefaultTimeout(9000);
        try{
            const r=await p.request.post(origin+'/example/upload',{multipart:{uploadedFile:{name:`选择器验收-${Date.now()}.${ext}`,mimeType:'application/octet-stream',buffer:fs.readFileSync(fixture)}}});
            await p.goto(origin+'/studio/?file='+encodeURIComponent((await r.json()).filename));
            const f=await officeFrame(p);
            if(ext==='pdf'){
                const home=f.locator('[data-command-group=home]');await home.waitFor({timeout:30000});await home.click();
                const field=f.locator('#slot-btn-pages input:not([readonly])'),read=()=>f.locator('body').evaluate(()=>PDFE.getController('Main').api.getCurrentPage()+1);
                await field.click({position:{x:9,y:10}});await field.fill('2');await field.press('Enter');assert.equal(await read(),2);
                for(const [id,page] of [['next',3],['first',1],['last',3],['prev',2]]){
                    if(!await field.isVisible())await home.click();
                    await f.locator(`#slot-btn-${id}-page button`).click();assert.equal(await read(),page);
                }
                console.log('PDF: page input, next/first/last/previous on 3-page test passed');
            }else{
                const ins=f.locator('[data-sheet-menu="插入"]');await f.locator('#id-toolbar-btn-bold:not(.disabled)').waitFor({timeout:30000});
                await ins.click();await f.getByRole('menuitem',{name:'图表',exact:true}).click();
                const picker=f.locator('#slot-btn-inschart .dropdown-menu:visible');
                await picker.locator('.item:visible').first().click();
                await f.locator('[data-sheet-menu="文件"]').click();
                await f.getByRole('menuitem',{name:'表格',exact:true}).hover();
                await f.getByRole('menuitem',{name:'下载为',exact:true}).hover();
                const [d]=await Promise.all([p.waitForEvent('download'),f.getByRole('menuitem',{name:'下载 Excel 工作簿'}).click()]);
                const dest=path.join(out,'chart.xlsx');await d.saveAs(dest);
                execFileSync('python3',['-c',"import sys,zipfile;assert 'xl/charts/chart1.xml' in zipfile.ZipFile(sys.argv[1]).namelist()",dest]);
                console.log('XLSX: chart inserted through quick menu and verified in XLSX');
            }
        }catch(e){console.error(ext,String(e));process.exitCode=1;}finally{await p.close();}
    }
}finally{await b.close();}})();
