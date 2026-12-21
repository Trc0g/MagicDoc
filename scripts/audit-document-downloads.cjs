// Exercise every offered Word export format through the title menu on a test copy.
const officeFrame=require('./office-frame.cjs');
const {chromium}=require('playwright'),fs=require('node:fs'),path=require('node:path');
const [url,out]=process.argv.slice(2);fs.mkdirSync(out,{recursive:true});
(async()=>{const b=await chromium.launch({channel:'chrome'});try{
    const p=await b.newPage({viewport:{width:480,height:800}});p.setDefaultTimeout(9000);
    await p.goto(url);const open=p.getByRole('button',{name:'文档操作'}),menu=p.locator('.doc-title-menu');
    await open.click();await menu.getByText('更多格式',{exact:true}).click({timeout:35000});
    const formats=await menu.locator('.action small').allTextContents();await p.keyboard.press('Escape');
    const results=[];
    for(const ext of formats){
        try{
            await open.click();const action=menu.locator('button').filter({has:p.locator('small',{hasText:new RegExp('^'+ext+'$')})});
            if(!await action.isVisible())await menu.getByText('更多格式',{exact:true}).click();
            const [dl]=await Promise.all([p.waitForEvent('download',{timeout:30000}),(async()=>{
                await action.click();
                if(ext==='TXT'||ext==='RTF'){
                    const f=await officeFrame(p);
                    const confirm=()=>f.locator('.asc-window:visible').last().getByText('确定',{exact:true}).click();
                    await confirm();if(ext==='TXT')await confirm();
                }
            })()]);
            const dest=path.join(out,ext+'-'+path.basename(dl.suggestedFilename()));await dl.saveAs(dest);
            const buf=fs.readFileSync(dest);if(!buf.length)throw Error('empty download');
            results.push({ext,bytes:buf.length,file:path.basename(dest),signature:buf.subarray(0,8).toString('hex')});
        }catch(e){results.push({ext,error:String(e).split('\n')[0]});await p.keyboard.press('Escape');}
        fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(results,null,2));
    }
    console.log(results.map(r=>r.ext+': '+(r.error||r.bytes)).join('\n'));
}finally{await b.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
