// Deployed Studio: exercise creation, simultaneous edits, reload, export, and Word formatting.
const officeFrame=require('./office-frame.cjs');
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const origin=process.env.STUDIO_ORIGIN||'http://localhost:8084',out=process.argv[2]||'.artifacts/markdown';
fs.mkdirSync(out,{recursive:true});
(async()=>{const browser=await chromium.launch({channel:'chrome'});
try{
 const workspace=await browser.newPage(),q=await browser.newPage({viewport:{width:480,height:800}});workspace.setDefaultTimeout(18000);q.setDefaultTimeout(18000);
 // Exercise the HTTP fallback here so the barrier below controls both requests.
 for(const page of [workspace,q]) await page.context().routeWebSocket('**/studio/api/collaboration/md/**', ws=>ws.close());
 await workspace.goto(origin+'/studio/?new=1');
 const [p]=await Promise.all([workspace.waitForEvent('popup'),workspace.getByRole('button',{name:'Markdown',exact:true}).click()]);
 p.setDefaultTimeout(18000);
 const errors=[];for(const a of [p,q])a.on('pageerror',e=>errors.push(e.message));
 const edit=a=>a.getByRole('textbox',{name:'Markdown 源码'});
 await edit(p).fill('# 同步测试\n\n**正文**');await p.getByText('已保存',{exact:true}).waitFor();
 assert.equal(await p.getByRole('article').locator('h1').textContent(),'同步测试');
 await q.goto(p.url());await edit(q).waitFor();assert.match(await edit(q).innerText(),/同步测试/);
 // Hold both outbound edits until both clients have changed the same version.
 let release;const barrier=new Promise(resolve=>release=resolve);
 for(const a of [p,q])await a.route('**/studio/api/markdown/*',async route=>{if(route.request().method()==='POST')await barrier;await route.continue();});
 await edit(p).press('Control+End');await p.keyboard.insertText(' 来自甲🌱');
 await edit(q).press('Control+Home');await q.keyboard.insertText('来自乙 ');
 release();
 for(const a of [p,q])await a.waitForFunction(()=>{const s=document.querySelector('.cm-content')?.textContent;return s?.includes('来自甲🌱')&&s.includes('来自乙');});
 await q.reload();await edit(q).waitFor();assert.match(await edit(q).innerText(),/来自甲🌱/);assert.match(await edit(q).innerText(),/来自乙/);
 await q.getByRole('button',{name:'文档操作'}).click();
 const [md]=await Promise.all([q.waitForEvent('download'),q.getByRole('button',{name:'下载原文件'}).click()]);
 await md.saveAs(path.join(out,'shared.md'));assert.match(fs.readFileSync(path.join(out,'shared.md'),'utf8'),/\*\*正文\*\*/);
 console.log('Markdown: creation, rendered preview, concurrent two-way edits, reload and .md export passed');
 const storageName=require('node:crypto').randomUUID().replaceAll('-','')+'.docx';
 const r=await p.request.post(origin+'/example/upload',{multipart:{uploadedFile:{name:storageName,mimeType:'application/octet-stream',buffer:fs.readFileSync('studio/public/templates/writing.docx')}}});
 assert.equal((await r.json()).filename, storageName);
 const fileResponse=await p.request.post(origin+'/studio/api/office/',{headers:{Origin:origin},data:{storageName,name:'Markdown 语法.docx'}});
 assert.equal(fileResponse.status(),201);
 await p.goto(origin+'/studio/docs/'+(await fileResponse.json()).id+'?mode=edit');
 const f=await officeFrame(p);await f.locator('.md-word').waitFor();
 const fr=p.frames().find(x=>x.url().includes('editor/main/'));await fr.waitForFunction(()=>DE.getController('Main')._isDocReady&&Common.Controllers.LaunchController.isScriptLoaded());
 await f.locator('#area_id').focus();
 for(let level=1;level<=6;level++){await p.keyboard.type('#'.repeat(level)+' Heading'+level);await p.keyboard.press('Enter');}
 await p.keyboard.type('####### literal');await p.keyboard.press('Enter');
 for(const sequence of ['**bold** ','*italic* ','~~strike~~ ']){await p.keyboard.type(sequence);await fr.waitForFunction(()=>!document.body.querySelector('span[style*="-10000px"] strong,span[style*="-10000px"] em,span[style*="-10000px"] s'));}
 await p.keyboard.type('tail');await p.getByRole('button',{name:'文档操作'}).click();
 await p.getByRole('button',{name:'下载到本地'}).click();
 const [word]=await Promise.all([p.waitForEvent('download'),p.getByRole('button',{name:/^Word 文档/}).click()]);
 const file=path.join(out,'formatted.docx');await word.saveAs(file);
 execFileSync('python3',['-c',`import sys,zipfile,xml.etree.ElementTree as E
with zipfile.ZipFile(sys.argv[1]) as z:
 root=E.fromstring(z.read('word/document.xml')); styles=E.fromstring(z.read('word/styles.xml'));w='{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
 pars=root.findall('.//{*}body/{*}p')
 text=lambda n: ''.join(t.text or '' for t in n.findall('.//{*}t'))
 for level in range(1,7):
  heading=next(p for p in pars if text(p)=='Heading'+str(level));sid=heading.find('{*}pPr/{*}pStyle').get(w+'val')
  assert any(s.get(w+'styleId')==sid and s.find('{*}name').get(w+'val').lower()=='heading '+str(level) for s in styles.findall('{*}style')), level
 assert any(text(p)=='####### literal' for p in pars)
 for token,prop in [('bold','b'),('italic','i'),('strike','strike')]:
  assert any(token==text(r).lower() and r.find('{*}rPr/{*}'+prop) is not None for r in root.findall('.//{*}r')), token
 assert not any(c in text(root) for c in '*~') and 'tail' in text(root)`,file],{stdio:'inherit'});
 assert.deepEqual(errors,[]);console.log('DOCX: all six heading levels, literal seven hashes, bold, italic, strike and trailing text passed');
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
