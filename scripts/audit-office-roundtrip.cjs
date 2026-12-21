// End-to-end checks on copies only. Set FIXTURE_PDF and FIXTURE_VSDX to actual fixtures.
const officeFrame=require('./office-frame.cjs');
const {chromium}=require('playwright'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const out=process.argv[2],origin=process.env.STUDIO_ORIGIN||'http://localhost:8084';
const input={docx:'studio/public/templates/writing.docx',xlsx:'studio/public/templates/grid.xlsx',pptx:'studio/public/templates/presentation.pptx',pdf:process.env.FIXTURE_PDF,vsdx:process.env.FIXTURE_VSDX};
(async()=>{const b=await chromium.launch({channel:'chrome'});
try{
    for(const ext of process.argv[3]?.split(',')||Object.keys(input)){
        const p=await b.newPage({viewport:{width:1440,height:820}}),errors=[];
        p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(11000);
        async function load(buf,stage){
            const r=await p.request.post(origin+'/example/upload',{multipart:{uploadedFile:{name:`验证-${stage}-${Date.now()}.${ext}`,mimeType:'application/octet-stream',buffer:buf}}});
            const file=(await r.json()).filename;assert(file);await p.goto(origin+'/studio/?file='+encodeURIComponent(file));
            const f=await officeFrame(p);
            await f.locator('.md-word-ribbon-ready .md-word,.md-reader-rail,.md-sheet').first().waitFor({timeout:30000});
            await f.locator('#loading-mask').waitFor({state:'detached',timeout:30000});
            await p.frames().find(x=>/editor\/main\/index/.test(x.url())).waitForFunction(()=> (window.SSE||window.PE||window.PDFE||window.VE||window.DE)?.getController('Main')?._isDocReady,null,{timeout:30000});
            await f.locator('.modals-mask:visible,.asc-loadmask:visible').first().waitFor({state:'hidden',timeout:10000});
            return f;
        }
        try{
            let f=await load(fs.readFileSync(input[ext]),'原始');
            if(ext==='docx'){
                await f.getByRole('button',{name:'表格',exact:true}).click();
                await f.getByRole('menuitem',{name:'2 行 3 列',exact:true}).click();
                await f.locator('.md-table-options>button').click();await f.getByRole('menuitemcheckbox',{name:'标题列'}).click();
                await f.getByRole('button',{name:'段落样式',exact:true}).click();await f.getByRole('menuitemradio',{name:'标题1',exact:true}).click();
                await f.getByRole('button',{name:'字体',exact:true}).click();await f.getByRole('menuitemradio',{name:'Liberation Sans',exact:true}).click();
                await f.getByRole('button',{name:'选择字号',exact:true}).click();await f.getByRole('menuitemradio',{name:'21',exact:true}).click();
                await f.locator('#area_id').focus();await p.keyboard.type('MagicDoc Audit');await p.getByRole('button',{name:'文档操作'}).click();
            }else if(ext==='xlsx'){
                await f.locator('#id-toolbar-btn-bold:not(:disabled):not(.disabled)').waitFor();
                const grid=await f.locator('#editor_sdk').boundingBox();await p.mouse.click(grid.x+70,grid.y+42);
                await p.keyboard.type('=7+8');await p.keyboard.press('Enter');
                await f.locator('#slot-field-fontsize .dropdown-toggle').click();await f.locator('#slot-field-fontsize .md-sheet-options').getByText('18',{exact:true}).click();
                await f.locator('#slot-btn-format .dropdown-toggle').click();await f.locator('#slot-btn-format .md-sheet-options').getByText('数值',{exact:true}).click();
                await f.locator('#status-btn-addtab').click();assert.equal(await f.locator('body').evaluate(()=>SSE.getController('Main').api.asc_getWorksheetsCount()),2);
                await f.locator('.md-sheet [data-sheet-menu=文件]').click();
            }else if(ext==='pptx'){
                await f.locator('.md-slide-add:not(:disabled)').click();await f.locator('.md-slide-add-opts').click();
                await f.getByRole('menuitem',{name:'复制当前页'}).click();
                assert.equal(await f.locator('body').evaluate(()=>PE.getController('Main').api.getCountPages()),5);
                await p.getByRole('button',{name:/开始演示/}).click();await f.locator('#pe-preview:visible').waitFor();
                await f.locator('#btn-preview-close').evaluate(n=>n.click());await f.locator('#pe-preview').waitFor({state:'hidden'});
                await f.locator('.md-reader-rail').getByRole('button',{name:'菜单',exact:true}).click();
            }else{
                const scale=()=>f.locator('body').evaluate(()=>{const c=(window.PDFE||window.VE).getController('Statusbar');return c.getZoom?.()??c._state?.zoom_percent;});
                const before=await scale();await f.getByRole('button',{name:'放大',exact:true}).click();assert.notEqual(await scale(),before);
                await f.getByRole('button',{name:'缩小',exact:true}).click();await f.getByRole('button',{name:'适合宽度',exact:true}).first().click();
                if(ext==='pdf'){
                    await f.locator('[data-command-group=comment]').click();
                    await f.locator('#slot-btn-stamp button:visible').first().click();
                    const box=await f.locator('#editor_sdk').boundingBox();
                    await p.mouse.click(box.x+box.width*.55,box.y+box.height*.44);
                    await p.keyboard.press('Escape');
                }
                await f.locator('.md-reader-rail').getByRole('button',{name:'菜单',exact:true}).click();
            }
            if(ext==='xlsx'){
                await f.getByRole('menuitem',{name:'表格',exact:true}).hover();
                await f.getByRole('menuitem',{name:'下载为',exact:true}).hover();
            }
            const label={docx:/^Word 文档/,xlsx:'下载 Excel 工作簿',pptx:'下载 PPTX',pdf:'下载 PDF',vsdx:/下载 (VSDX)|下载原文件/}[ext];
            const [d]=await Promise.all([p.waitForEvent('download'),(ext==='docx'?p.getByRole('button',{name:label}):f.getByRole('menuitem',{name:label}).first()).click()]);
            const artifact=path.join(out,'roundtrip.'+ext);await d.saveAs(artifact);
            if(ext==='pdf')require('node:child_process').execFileSync('python3',['-c',`import fitz,sys
with fitz.open(sys.argv[1]) as doc:
 assert any(a.type[1]=='Stamp' for p in doc for a in p.annots()), 'PDF stamp missing'`,artifact]);
            f=await load(fs.readFileSync(artifact),'回读');const value=await f.locator('body').evaluate((_,ext)=>{
                if(ext==='docx'){const t=DE.getController('Main').api.WordControl.m_oLogicDocument.Content.find(n=>n.Get_TableStyle);return [t.Content.length,t.Content[0].Content.length,t.Get_TableLook().FirstCol];}
                if(ext==='xlsx')return SSE.getController('Main').api.asc_getWorksheetsCount();
                if(ext==='pptx')return PE.getController('Main').api.getCountPages();
                return (window.PDFE||window.VE).getController('Main').api.getCountPages();
            },ext);
            if(ext==='docx')assert.deepEqual(value,[2,3,true]);else assert.equal(value,{xlsx:2,pptx:5,pdf:1,vsdx:1}[ext]);assert.deepEqual(errors,[]);
            console.log(ext+' export/reopen verified: '+JSON.stringify(value));
        }catch(e){console.error(ext,String(e));process.exitCode=1;}finally{await p.close();}
    }
}finally{await b.close();}})();
