// Input: a disposable XLSX with A1 inside a formatted table, first-column styling off.
const officeFrame=require('./office-frame.cjs');
const {chromium}=require('playwright'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const [input,out]=process.argv.slice(2),origin=process.env.STUDIO_ORIGIN||'http://localhost:8084';
(async()=>{const b=await chromium.launch({channel:'chrome'});try{
    const p=await b.newPage(),errors=[];p.setDefaultTimeout(10000);p.on('pageerror',e=>errors.push(e.message));
    const r=await p.request.post(origin+'/example/upload',{multipart:{uploadedFile:{name:`样式验收-${Date.now()}.xlsx`,mimeType:'application/octet-stream',buffer:fs.readFileSync(input)}}});
    await p.goto(origin+'/studio/?file='+encodeURIComponent((await r.json()).filename));
    const f=await officeFrame(p),panel=f.locator('[data-md-sheet-panel=commands]'),more=f.locator('[data-sheet-menu="更多"]');
    await f.locator('#id-toolbar-btn-bold:not(.disabled)').waitFor({timeout:30000});
    const open=async(name)=>{await more.click();await f.getByRole('menuitem',{name,exact:true}).click();};
    const bounds=async()=>{
        const close=panel.getByRole('button',{name:'关闭工具面板'});
        assert(await close.evaluate(n=>{const r=n.getBoundingClientRect();return n.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));}));
        assert(await panel.evaluate(n=>n.scrollWidth-n.clientWidth<=1));
    };
    for(const width of [1360,480]){
        await p.setViewportSize({width,height:800});await open('表格设计');await bounds();
        await panel.locator('#slot-btn-rows-cols button').click();await panel.locator('.dropdown-menu:visible').waitFor();
        await p.keyboard.press('Escape');if(await panel.isVisible())await panel.getByRole('button',{name:'关闭工具面板'}).click();
    }
    await open('表格设计');
    await panel.locator('#slot-chk-first-column [role=checkbox]').click();
    await panel.locator('#slot-field-table-styles .button button').first().click();
    await panel.locator('.menu-picker:visible .item:visible').nth(2).click();
    if(await panel.isVisible())await panel.getByRole('button',{name:'关闭工具面板'}).click();
    await open('表格设计');await panel.locator('#slot-btn-insert-pivot button').click();
    const dlg=f.locator('.asc-window:visible').last();await dlg.getByText(/^(确定|创建)$/).last().click();
    if(await panel.isVisible())await panel.getByRole('button',{name:'关闭工具面板'}).click();
    await open('数据透视表');await bounds();await panel.getByRole('button',{name:'关闭工具面板'}).click();
    await f.locator('[data-sheet-menu="文件"]').click();
    await f.getByRole('menuitem',{name:'表格',exact:true}).hover();
    await f.getByRole('menuitem',{name:'下载为',exact:true}).hover();
    const [dl]=await Promise.all([p.waitForEvent('download'),f.getByRole('menuitem',{name:'下载 Excel 工作簿'}).click()]);
    const output=path.join(out,'table-design.xlsx');await dl.saveAs(output);
    execFileSync('python3',['-c',`import sys,zipfile,xml.etree.ElementTree as E
with zipfile.ZipFile(sys.argv[1]) as z:
 t=E.fromstring(z.read('xl/tables/table1.xml')).find('{*}tableStyleInfo')
 assert t.get('showFirstColumn') in ('true','1') and t.get('name')!='TableStyleMedium2', t.attrib
 assert 'xl/pivotTables/pivotTable1.xml' in z.namelist()`,output]);
    assert.deepEqual(errors,[]);console.log('XLSX: table style, first column, new pivot and popup geometry verified');
}finally{await b.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
