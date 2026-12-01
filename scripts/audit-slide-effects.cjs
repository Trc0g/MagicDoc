// Apply effects to an actual selected shape/slide, then verify the exported OOXML.
const {chromium}=require('playwright'),fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const out=process.argv[2],origin=process.env.STUDIO_ORIGIN||'http://localhost:8084';
(async()=>{const b=await chromium.launch({channel:'chrome'});try{
    const p=await b.newPage({viewport:{width:1360,height:800}});p.setDefaultTimeout(9000);
    const r=await p.request.post(origin+'/example/upload',{multipart:{uploadedFile:{name:`效果验收-${Date.now()}.pptx`,mimeType:'application/octet-stream',buffer:fs.readFileSync('studio/public/templates/presentation.pptx')}}});
    await p.goto(origin+'/studio/?file='+encodeURIComponent((await r.json()).filename));
    const f=p.frameLocator('iframe[title]').frameLocator('[name=frameEditor]');
    await f.locator('.md-slide-add:not(:disabled)').waitFor({timeout:30000});
    const canvas=f.locator('#id_viewer'),area=await canvas.boundingBox(),slide=await canvas.evaluate(()=>PE.getController('Main').api.WordControl.m_oDrawingDocument.SlideCurrectRect);
    await p.mouse.click(area.x+slide.left+.23*(slide.right-slide.left),area.y+slide.top+.42*(slide.bottom-slide.top));
    const panel=f.locator('[data-md-command-surface]');
    for(const [key,name] of [['animate','动画效果'],['transit','切换效果']]){
        await f.locator('.md-slide-tools').getByRole('button',{name:'更多',exact:true}).click();
        const group=await f.locator(`[data-command-group="${key}"]`).textContent();
        await f.locator('.md-reader-menu').getByRole('menuitem',{name:group,exact:true}).click();
        await panel.getByRole('button',{name,exact:true}).click();
        const choice=panel.locator('.menu-picker:visible .item:visible').nth(1);await choice.click();
        await p.keyboard.press('Escape');
        if(await panel.isVisible())await panel.getByRole('button',{name:'关闭工具面板'}).click();
    }
    await f.locator('.md-reader-rail').getByRole('button',{name:'菜单',exact:true}).click();
    const [dl]=await Promise.all([p.waitForEvent('download'),f.getByRole('menuitem',{name:'下载 PPTX'}).click()]);
    const output=path.join(out,'effects.pptx');await dl.saveAs(output);
    execFileSync('python3',['-c',`import sys,zipfile,xml.etree.ElementTree as E
with zipfile.ZipFile(sys.argv[1]) as z:
 root=E.fromstring(z.read('ppt/slides/slide1.xml'))
 assert any(len(e) for e in root.iter('{*}transition')) or root.findall('.//{*}transition/*'), 'missing transition'
 assert root.findall('.//{*}timing//{*}spTgt'), 'missing shape animation target'`,output]);
    console.log('PPTX: object animation and slide transition written to slide1.xml');
}finally{await b.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
