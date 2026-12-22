package main

import (
	"encoding/base64"
	"os"
	"os/exec"
	"testing"
)

func checkMediaBrowser(t *testing.T, owner browser, doc, inline string) {
	root := workspaceTestServer(t, owner.a)
	cmd := exec.Command("node", "-e", `
const {chromium}=require('playwright'), assert=require('node:assert/strict')
;(async()=>{
 const browser=await chromium.launch({channel:'chrome',args:['--no-proxy-server']})
 try{
  const url=process.env.DOC_URL
  const context=await browser.newContext()
  const page=await context.newPage()
  page.setDefaultTimeout(10000)
  const direct=process.env.DIRECT_ORIGIN
  const transfers=[]
  page.on('request',r=>{
    if (direct && new URL(r.url()).origin===direct)
      transfers.push([r.method(),r.headers()['x-magicdoc-account']])
  })
  page.on('pageerror',e=>console.error(e.message))
  page.on('response',r=>{if(r.status()>=400 && r.url().includes('/studio/api/')) console.error(r.status(),new URL(r.url()).pathname)})
  await page.context().addCookies([{url:new URL(url).origin+'/',name:'test',value:process.env.SESSION}])
  await page.goto(url)
  const doc=page.locator('.tiptap').first()
  await doc.click()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('End')
  await page.keyboard.insertText('图示')
  const original=Buffer.from(process.env.IMAGE.split(',')[1],'base64')
  const sibling=await context.newPage()
  await sibling.goto(url)
  await sibling.locator('.tiptap').waitFor()
  await page.bringToFront()
  let release
  const gate=new Promise(resolve=>release=resolve)
  await page.route('**/images',async route=>{await gate;await route.continue()},{times:1})
  await page.locator('input[accept*="image/png"]').first().setInputFiles({name:'图.png',mimeType:'image/png',buffer:original})
  const pending=page.locator('.rich-upload')
  await pending.getByRole('progressbar').waitFor()
  await pending.locator('img[src^="blob:"]').waitFor()
  await page.keyboard.insertText('上传时继续输入')
  const api=url.replace('/docs/','/api/documents/')
  await page.waitForFunction(async api=>{
    const snapshot=JSON.stringify((await (await fetch(api)).json()).content)
    return snapshot.includes('上传时继续输入')&&!snapshot.includes('blob:')&&!snapshot.includes('图.png')
  },api)
  await sibling.waitForFunction(()=>document.querySelector('.tiptap')?.textContent.includes('上传时继续输入'))
  assert.equal(await sibling.locator('.rich-upload,.rich-peer-caret').count(),0)
  await sibling.close()
  release()
  await pending.waitFor({state:'detached'})
  assert(await doc.evaluate(el=>{
    const pos=el.innerHTML.indexOf('alt="图.png"')
    return pos>=0 && pos < el.innerHTML.indexOf('上传时继续输入')
  }))
  const loaded=n=>page.waitForFunction(n=>{
    const images=[...document.querySelectorAll('.tiptap img[src*="/images/"]')]
    return images.length===n && images.every(i=>i.naturalWidth>0)
  },n)
  await loaded(2)
  await doc.evaluate((el,src)=>{
    const data=new DataTransfer()
    data.setData('text/html','<p>粘贴图片<img src="'+src+'"></p>')
    el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))
  },process.env.IMAGE)
  await loaded(3)
  await page.keyboard.insertText('继续编辑')
  await doc.evaluate(async(el,src)=>{
    const transfer=new DataTransfer()
    transfer.items.add(new File([await (await fetch(src)).blob()],'drop.png',{type:'image/png'}))
    const rect=el.getBoundingClientRect()
    el.dispatchEvent(new DragEvent('drop',{dataTransfer:transfer,bubbles:true,cancelable:true,clientX:rect.left+10,clientY:rect.top+5}))
  },process.env.IMAGE)
  await loaded(4)
  const picker=page.locator('.rich-toolbar input[type=file]:not([accept])').first()
  const binary={name:'file.bin',mimeType:'application/octet-stream',buffer:Buffer.from('hello')}
  const cdp=await context.newCDPSession(page)
  await cdp.send('Network.enable')
  await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:20,downloadThroughput:-1,uploadThroughput:131072})
  await picker.setInputFiles({...binary,buffer:Buffer.alloc(524288)})
  await page.waitForFunction(()=>{
    const value=Number(document.querySelector('.rich-upload [role=progressbar]')?.getAttribute('aria-valuenow'))
    return value>0 && value<100
  })
  await pending.getByRole('button',{name:'取消上传'}).click()
  await cdp.detach()
  await pending.waitFor({state:'detached'})
  assert.equal(await page.locator('.rich-file-card').count(),0)
  await page.route('**/attachments',route=>route.fulfill({status:503,json:{error:'上传暂不可用'}}),{times:2})
  await picker.setInputFiles(binary)
  await pending.getByRole('alert').waitFor()
  await pending.getByRole('button',{name:'取消上传'}).click()
  assert.equal(await pending.count(),0)
  assert.equal(await page.locator('.rich-file-card').count(),0)
  await picker.setInputFiles(binary)
  await pending.getByText('上传暂不可用').waitFor()
  const saved=page.waitForResponse(r=>r.request().method()==='POST' &&
    r.url().endsWith('/'+url.split('/').pop()) && r.request().postData()?.includes('file.bin') && r.ok())
  await pending.getByRole('button',{name:'重试上传'}).click()
  await saved
  await page.reload()
  await loaded(4)
  await page.waitForFunction(()=>document.querySelector('.tiptap')?.textContent.includes('继续编辑'))
  const card=page.locator('.rich-file-card').first()
  await card.hover()
  const [file]=await Promise.all([page.waitForEvent('download'),card.locator('.rich-file-open').click()])
  assert.equal(require('node:fs').readFileSync(await file.path(),'utf8'),'hello')
  // A click in the middle of this fixture can select and replace drop.png.
  await doc.locator('p').last().click()
  await page.keyboard.press('End')
  await page.locator('input[accept*="image/avif"]').first().setInputFiles(['webp','avif'].map(type=>({
    name:'导出.'+type,mimeType:'image/'+type,buffer:Buffer.from(process.env[type.toUpperCase()],'base64')
  })))
  await loaded(6)
  await page.waitForFunction(()=>['导出.webp','导出.avif'].every(alt=>
    document.querySelector('.tiptap img[alt="'+alt+'"]')?.naturalWidth===24))
  await page.getByLabel('文档操作',{exact:true}).click()
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByText('导出 Word (.docx)',{exact:true}).click()])
  const zip=require('node:child_process').execFileSync('unzip',['-p',await download.path(),'word/media/*'])
  assert.ok(zip.includes(original),'Word must contain the original image')
  const pngHeader=Buffer.from('89504e470d0a1a0a0000000d494844520000001800000012','hex')
  assert(zip.includes(pngHeader),'missing 24x18 PNG fallback for WebP/AVIF')
  if(direct){
    assert(transfers.some(([method])=>method==='PUT'))
    assert(transfers.some(([method])=>method==='GET'))
    assert(transfers.every(([,account])=>!account))
  }
  await doc.locator('p').last().click()
  await picker.setInputFiles([{...binary,name:'order1.bin'},{...binary,name:'order2.bin'}])
  await page.waitForFunction(()=>document.querySelectorAll('.rich-file-card').length===3)
  const html=await doc.innerHTML()
  assert(html.includes('order1.bin') && html.indexOf('order1.bin')<html.indexOf('order2.bin'))
  await doc.evaluate(el=>{
    const data=new DataTransfer()
    data.items.add(new File(['abc'],'paste.bin',{type:'application/octet-stream'}))
    el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))
  })
  await page.waitForFunction(()=>document.querySelectorAll('.rich-file-card').length===4)
  await page.waitForFunction(async api=>JSON.stringify((await (await fetch(api)).json()).content).includes('paste.bin'),api)
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})`)
	cmd.Env = append(os.Environ(), "DOC_URL="+root+"/studio/docs/"+doc, "SESSION="+owner.cookies["test"].Value, "IMAGE="+inline, "WEBP="+base64.StdEncoding.EncodeToString(modernImage(t, "webp")), "AVIF="+base64.StdEncoding.EncodeToString(modernImage(t, "avif")))
	if owner.a.storage.direct != nil {
		cmd.Env = append(cmd.Env, "DIRECT_ORIGIN="+os.Getenv("MAGICDOC_S3_PUBLIC_ENDPOINT"))
	}
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("%v %s", err, out)
	}
}

func checkMarkdownBrowser(t *testing.T, owner browser) {
	t.Helper()
	doc := str(owner.api("/", M{"name": "上传测试.md", "text": ""}, 201)["id"])
	root := workspaceTestServer(t, owner.a)
	cmd := exec.Command("node", "-e", `
const {chromium}=require('playwright'), assert=require('node:assert/strict')
;(async()=>{
 const browser=await chromium.launch({channel:'chrome',args:['--no-proxy-server']})
 try {
  const url=process.env.DOC_URL, api=url.replace('/docs/','/api/markdown/')
  const page=await browser.newPage({viewport:{width:1400,height:780}})
  page.setDefaultTimeout(12000)
  const errors=[],direct=process.env.DIRECT_ORIGIN
  const transfers=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',r=>{if(direct&&new URL(r.url()).origin===direct) transfers.push(r.method())})
  page.on('response',r=>{if(r.status()>=400) console.error(r.status(),new URL(r.url()).pathname)})
  await page.context().addCookies([{url:new URL(url).origin+'/',name:'test',value:process.env.SESSION}])
  await page.goto(url)
  const editor=page.locator('.cm-content')
  await editor.click()
  let release
  const gate=new Promise(done=>release=done)
  await page.route('**/images',async r=>{await gate;await r.continue()},{times:1})
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.getByRole('button',{name:'上传图片',exact:true}).click()])
  await chooser.setFiles({name:'示例[1].webp',mimeType:'image/webp',buffer:Buffer.from(process.env.WEBP,'base64')})
  await page.locator('.mdx-upload progress').waitFor()
  await editor.focus()
  await page.keyboard.insertText('继续编辑')
  release()
  const preview=page.locator('.markdown-preview')
  await preview.locator('img').waitFor()
  await editor.press('ControlOrMeta+End')
  await editor.press('Enter')
  await editor.evaluate((el,src)=>{
    const data=new DataTransfer()
    data.items.add(new File([Uint8Array.from(atob(src),c=>c.charCodeAt(0))],'图.avif',{type:'image/avif'}))
    el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))
  },process.env.AVIF)
  await preview.locator('img').nth(1).waitFor()
  await editor.evaluate(el=>{
    const dataTransfer=new DataTransfer()
    dataTransfer.items.add(new File(['hello'],'演示.txt',{type:'text/plain'}))
    const rect=el.getBoundingClientRect()
    el.dispatchEvent(new DragEvent('drop',{dataTransfer,bubbles:true,cancelable:true,clientX:rect.left+2,clientY:rect.top+5}))
  })
  await preview.locator('a').waitFor()
  let text=''
  for(let attempt=0;attempt<60;attempt++){
    text=await page.evaluate(async url=>(await (await fetch(url,{cache:'no-store'})).json()).text,api)
    if(text.includes('继续编辑') && text.includes('演示.txt') && text.includes('图.avif') && text.includes('.webp'))break
    await page.waitForTimeout(100)
  }
  assert(text.includes('演示.txt') && text.includes('继续编辑') && text.includes('图.avif') && text.includes('.webp'),text)
  await page.reload()
  await page.waitForFunction(()=>{
    const imgs=[...document.querySelectorAll('.markdown-preview img')]
    return imgs.length===2&&imgs.every(im=>im.naturalWidth===24)
  })
  const [download]=await Promise.all([page.waitForEvent('download'),preview.locator('a').click()])
  assert.equal(require('node:fs').readFileSync(await download.path(),'utf8'),'hello')
  if(direct) assert(transfers.includes('GET') && transfers.filter(m=>m==='PUT').length===3)
  assert.deepEqual(errors,[])
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})`)
	cmd.Env = append(os.Environ(), "DOC_URL="+root+"/studio/docs/"+doc, "SESSION="+owner.cookies["test"].Value,
		"WEBP="+base64.StdEncoding.EncodeToString(modernImage(t, "webp")), "AVIF="+base64.StdEncoding.EncodeToString(modernImage(t, "avif")))
	if owner.a.storage.direct != nil {
		cmd.Env = append(cmd.Env, "DIRECT_ORIGIN="+os.Getenv("MAGICDOC_S3_PUBLIC_ENDPOINT"))
	}
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("markdown direct=%v: %v %s", owner.a.storage.direct != nil, err, out)
	}
}
