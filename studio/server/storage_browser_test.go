package main

import (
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
  const page=await browser.newPage()
  page.setDefaultTimeout(10000)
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
  await page.locator('input[accept*="image/png"]').first().setInputFiles({name:'图.png',mimeType:'image/png',buffer:original})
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
  const saved=page.waitForResponse(r=>r.request().method()==='POST' &&
    r.url().endsWith('/'+url.split('/').pop()) && r.request().postData()?.includes('file.bin') && r.ok())
  await page.locator('.rich-toolbar input[type=file]:not([accept])').first().setInputFiles({
    name:'file.bin',mimeType:'application/octet-stream',buffer:Buffer.from('hello')
  })
  await saved
  await page.reload()
  await loaded(4)
  await page.waitForFunction(()=>document.querySelector('.tiptap')?.textContent.includes('继续编辑'))
  const card=page.locator('.rich-file-card').first()
  await card.hover()
  const [file]=await Promise.all([page.waitForEvent('download'),card.locator('.rich-file-open').click()])
  assert.equal(require('node:fs').readFileSync(await file.path(),'utf8'),'hello')
  await page.getByLabel('文档操作',{exact:true}).click()
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByText('导出 Word (.docx)',{exact:true}).click()])
  const zip=require('node:child_process').execFileSync('unzip',['-p',await download.path(),'word/media/*'])
  assert.ok(zip.includes(original),'Word must contain the original image')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})`)
	cmd.Env = append(os.Environ(), "DOC_URL="+root+"/studio/docs/"+doc, "SESSION="+owner.cookies["test"].Value, "IMAGE="+inline)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("%v %s", err, out)
	}
}
