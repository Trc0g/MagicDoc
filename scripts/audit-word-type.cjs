// Activate each font/point-size option and read back the actual caret formatting.
const officeFrame=require('./office-frame.cjs');
const {chromium}=require('playwright'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const out=process.argv[2],origin=process.env.STUDIO_ORIGIN||'http://localhost:8084';
(async()=>{const b=await chromium.launch({channel:'chrome'});try{
    const p=await b.newPage({viewport:{width:480,height:800}});p.setDefaultTimeout(9000);
    const r=await p.request.post(origin+'/example/upload',{multipart:{uploadedFile:{name:`字体验收-${Date.now()}.docx`,mimeType:'application/octet-stream',buffer:fs.readFileSync('studio/public/templates/writing.docx')}}});
    await p.goto(origin+'/studio/?file='+encodeURIComponent((await r.json()).filename));
    const f=await officeFrame(p),results=[];
    await f.locator('.md-word-ribbon-ready .md-word').waitFor({timeout:30000});
    await p.frames().find(x=>/editor\/main\/index/.test(x.url())).waitForFunction(()=>DE.getController('Main')._isDocReady&&Common.Controllers.LaunchController.isScriptLoaded(),null,{timeout:30000});
    const get=()=>f.locator('body').evaluate(()=>{const api=DE.getController('Main').api,pr=api.get_TextProps().get_TextPr(),doc=api.WordControl.m_oLogicDocument;
        return {font:pr.get_FontFamily().get_Name(),size:pr.get_FontSize(),base:doc.GetStyles().Get_DefaultTextPr()?.RFonts?.Ascii?.Name||doc.GetTheme?.()?.themeElements?.fontScheme?.minorFont?.latin||'Arial'};});
    for(const [kind,trigger] of [['font','字体'],['size','选择字号']]){
        const btn=f.getByRole('button',{name:trigger,exact:true}),opts=f.locator('.md-type-option');
        await btn.click();const names=await opts.allTextContents();assert(names.length>1);
        for(const name of names){
            if(!await opts.first().isVisible())await btn.click();
            await opts.filter({has:f.getByText(name,{exact:true})}).click();
            const initial=await get(),expected=name==='默认'?initial.base:kind==='size'?Number(name):name;
            if(kind==='font'&&initial.font!==expected){
                await p.frames().find(x=>/editor\/main\/index/.test(x.url())).waitForFunction(name=>DE.getController('Main').api.get_TextProps().get_TextPr().get_FontFamily().get_Name()===name,expected,{timeout:5000}).catch(()=>{});
            }
            const actual=(await get())[kind];
            results.push({kind,name,actual,pass:actual===expected});
        }
    }
    fs.writeFileSync(path.join(out,'word-type.json'),JSON.stringify(results,null,2));
    const layout=async label=>{
        await p.getByRole('button',{name:'文档操作'}).click();await p.getByText('工具栏布局',{exact:true}).click();
        await p.getByText(label,{exact:true}).click();
    };
    await layout('隐藏工具栏');await f.locator('html.md-rail-hidden').waitFor({state:'attached'});
    await p.reload();await f.locator('html.md-rail-hidden').waitFor({state:'attached',timeout:30000});
    await layout('单行工具栏');assert.equal(await f.locator('html.md-rail-hidden,html.md-professional').count(),0);
    await layout('双行工具栏');await f.locator('html.md-professional').waitFor({state:'attached'});
    const fail=results.filter(i=>!i.pass);console.log(results.length+' options; mismatches:',fail);assert.deepEqual(fail,[]);
}finally{await b.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
