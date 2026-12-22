// Check actual content propagation across two local Studio clients on a disposable file.
const officeFrame=require('./office-frame.cjs');
const {chromium}=require('playwright'),fs=require('node:fs');
const origin=process.env.STUDIO_ORIGIN||'http://localhost:8084';
(async()=>{const b=await chromium.launch({channel:'chrome'});try{
    const a=await b.newPage(),other=await b.newPage();
    const upload=await a.request.post(origin+'/studio/api/office/upload',{multipart:{file:{name:`双窗口-${Date.now()}.docx`,mimeType:'application/octet-stream',buffer:fs.readFileSync('studio/public/templates/blank.docx')}}});
    const doc=await upload.json();
    if(!upload.ok()||!doc.managedOffice)throw Error('Managed Office upload failed');
    const url=origin+'/studio/docs/'+doc.id;
    async function load(p){
        await p.goto(url);const f=await officeFrame(p);
        await f.locator('.md-word-ribbon-ready .md-word').waitFor({timeout:30000});
        const fr=p.frames().find(x=>/editor\/main\/index/.test(x.url()));await fr.waitForFunction(()=>DE.getController('Main')._isDocReady&&Common.Controllers.LaunchController.isScriptLoaded());
        await f.locator('.asc-loadmask:visible,.modals-mask:visible').first().waitFor({state:'hidden',timeout:25000});
        return {p,f,fr};
    }
    async function write(src,text){
        await src.p.bringToFront();
        const caret=await src.f.locator('#id_target_cursor').boundingBox();
        if(caret)await src.p.mouse.click(caret.x+1,caret.y+caret.height/2);
        await src.f.locator('#area_id').focus();
        await src.p.keyboard.type(text);await received(src,text);
    }
    async function received(dst,text){
        try{await dst.fr.waitForFunction(text=>DE.getController('Main').api.WordControl.m_oLogicDocument.Content.some(n=>n.GetText?.()?.includes(text)),text,{timeout:20000});}
        catch(e){console.error(text,await dst.fr.evaluate(()=>[document.querySelector('.asc-window')?.innerText,DE.getController('Main').api.WordControl.m_oLogicDocument.Content.map(n=>n.GetText?.())]));throw e;}
    }
    const left=await load(a);
    await write(left,'First paragraph');await a.keyboard.press('Enter');await write(left,'Second paragraph');
    const right=await load(other);await received(right,'Second paragraph');
    // Move the left caret to the first paragraph; test edits on separate paragraphs
    // so a same-paragraph lock in strict co-editing mode isn't a false failure.
    await left.f.locator('#area_id').focus();await a.keyboard.press('Control+Home');await a.keyboard.press('Home');
    await a.keyboard.type('StudioAlpha');await received(right,'StudioAlpha');
    await other.bringToFront();
    // The model updates before remote edits are painted and the caret accepts input.
    await other.waitForTimeout(2500);
    const para=await right.fr.evaluate(()=>{
        const doc=DE.getController('Main').api.WordControl.m_oLogicDocument,paragraph=doc.Content[1];
        const bounds=paragraph.GetPageBounds(0);
        const pos=doc.DrawingDocument.ConvertCoordsToCursorWR(bounds.Left+4,(bounds.Top+bounds.Bottom)/2,0);
        return {x:pos.X,y:pos.Y};
    });
    const frameBox=await (await right.fr.frameElement()).boundingBox();await other.mouse.click(frameBox.x+para.x,frameBox.y+para.y);
    await other.keyboard.press('End');
    await other.keyboard.type('StudioBeta');await received(right,'StudioBeta');await received(left,'StudioBeta');
    await a.close();await other.close();
    const reopened=await b.newPage();
    const deadline=Date.now()+45000;
    for(;;){
        const result=await reopened.request.get(origin+'/studio/api/office/'+doc.id);
        if(result.ok()&&(await result.json()).version>doc.version)break;
        if(Date.now()>deadline)throw Error('Timed out waiting for a saved Office version');
        await reopened.waitForTimeout(500);
    }
    const saved=await load(reopened);
    await received(saved,'StudioAlpha');await received(saved,'StudioBeta');
    console.log('Both clients received each other’s edits without refresh and both edits survived reopening');
}finally{await b.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
