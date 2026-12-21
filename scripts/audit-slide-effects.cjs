// Apply effects to an actual selected shape/slide, then verify the exported OOXML.
const officeFrame=require('./office-frame.cjs');
const {chromium}=require('playwright'),fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const out=process.argv[2],origin=process.env.STUDIO_ORIGIN||'http://localhost:8084';
(async()=>{const b=await chromium.launch({channel:'chrome'});try{
    const p=await b.newPage({viewport:{width:1360,height:800}});p.setDefaultTimeout(9000);
    const r=await p.request.post(origin+'/example/upload',{multipart:{uploadedFile:{name:`效果验收-${Date.now()}.pptx`,mimeType:'application/octet-stream',buffer:fs.readFileSync('studio/public/templates/presentation.pptx')}}});
    await p.goto(origin+'/studio/?file='+encodeURIComponent((await r.json()).filename));
    const f=await officeFrame(p);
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

    // Exercise each direction independently. The converter also writes a fade
    // fallback, so checking for the presence of just any transition is insufficient.
    const labels = [
        '向左翻转立方体', '向右翻转立方体', '向上翻转立方体', '向下翻转立方体',
        '从右侧滑入+淡出', '从底部滑入+淡出', '从左侧滑入+淡出', '从上部滑入+淡出',
        '向右翻转', '向左翻转', '向上翻转', '向下翻转', '平面旋转'
    ];
    const tools = f.locator('.md-slide-tools');
    const editor = f.locator('body');
    const count = await editor.evaluate(() => PE.getController('Main').api.getCountPages());
    for (let i = count; i < labels.length; i++) await f.locator('.md-slide-add').click();
    await tools.getByRole('button', {name: '格式', exact: true}).click();
    const effects = f.getByLabel('过渡效果', {exact: true});
    for (const [index, label] of labels.entries()) {
        await editor.evaluate((_, page) => PE.getController('Main').api.WordControl.GoToPage(page), index);
        await effects.selectOption({label});
    }
    await f.locator('.md-reader-rail').getByRole('button', {name: '菜单', exact: true}).click();
    const [effectDownload] = await Promise.all([
        p.waitForEvent('download'), f.getByRole('menuitem', {name: '下载 PPTX'}).click()
    ]);
    const effectPath = path.join(out, 'directional-effects.pptx');
    await effectDownload.saveAs(effectPath);
    execFileSync('python3', ['-c', `import sys, zipfile, xml.etree.ElementTree as E
office = '{http://schemas.microsoft.com/office/powerpoint/2010/main}'
pml = '{http://schemas.openxmlformats.org/presentationml/2006/main}'
vertical = '{urn:magicdoc:slide-transitions:1}verticalFlip'
cases = [(office+'prism', d, None) for d in 'lrud']
cases += [(office+'pan', d, None) for d in 'lurd']
cases += [(office+'flip', d, axis) for d,axis in [('r',None),('l',None),('l','u'),('r','d')]]
cases += [(pml+'newsflash', None, None)]
with zipfile.ZipFile(sys.argv[1]) as z:
    for index, (tag, direction, axis) in enumerate(cases, 1):
        root = E.fromstring(z.read(f'ppt/slides/slide{index}.xml'))
        effect = root.find('.//{*}transition/' + tag)
        assert effect is not None and effect.get('dir') == direction, (index, tag, direction)
        assert effect.get(vertical) == axis, (index, axis)
        if tag == office+'prism':
            assert effect.get('isContent') in ('0', 'false') and effect.get('isInverted') in ('0', 'false')`, effectPath]);
    console.log('PPTX: cube, slide fade, flip and planar rotation written with all requested directions');
}finally{await b.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
