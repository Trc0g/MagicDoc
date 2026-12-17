package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"strings"
	"testing"
)

// Use an isolated Studio build and two independent cookies from the mock issuer.
func checkBrowser(t *testing.T, a *app, doc string, left, right browser) {
	mux := http.NewServeMux()
	mux.Handle("/studio/", http.StripPrefix("/studio/", http.FileServer(http.Dir("../dist"))))
	mux.HandleFunc("/studio/docs/", func(w http.ResponseWriter, r *http.Request) { http.ServeFile(w, r, "../dist/index.html") })
	api := func(w http.ResponseWriter, r *http.Request) {
		r.URL.Path = strings.TrimPrefix(strings.TrimPrefix(r.URL.Path, "/studio"), "/api")
		r.URL.Path = strings.Replace(r.URL.Path, "/documents/", "/rich/", 1)
		if r.Header.Get("Origin") == "http://"+r.Host {
			r.Header.Set("Origin", a.auth.origin)
		}
		a.ServeHTTP(w, r)
	}
	mux.HandleFunc("/studio/auth/", api)
	mux.HandleFunc("/studio/api/", api)
	srv := httptest.NewServer(mux)
	defer srv.Close()
	cmd := exec.Command("node", "-e", `
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({channel:'chrome',args:['--no-proxy-server']})
 try{
 const url=process.env.DOC_URL
 const pages=await Promise.all([process.env.LEFT,process.env.RIGHT].map(async value=>{
 const page=await browser.newPage()
 page.on('response',r=>{if(r.status()>=400)console.error(r.status(),r.url())})
 await page.context().addCookies([{url:new URL(url).origin+'/',name:'test',value}])
 await page.goto(url)
 return page
 }))
 const body=p=>p.getByRole('textbox',{name:'文档正文'})
 const check=(p,s)=>p.waitForFunction(text=>document.querySelector('.tiptap')?.textContent.includes(text),s,{timeout:10000})
 const first=pages[0]
 first.on('console',msg=>{if(msg.type()==='error')console.error(msg.text().slice(0,250))})
 const preview=first.locator('iframe.rich-diagram').first()
 await preview.scrollIntoViewIfNeeded({timeout:8000})
 await first.frameLocator('iframe.rich-diagram').first().locator('svg').waitFor({timeout:9000})
 for(const selector of ['.rich-contents','.rich-equation','.rich-callout','table','li[data-checked=true]']){
 await first.locator('.tiptap '+selector).first().waitFor({timeout:3000})
 }
 await first.locator('.tiptap li[data-checked=true] input').first().check({force:true})
 await first.locator('.tiptap li[data-checked=false] input').last().click({force:true})
 await pages[1].waitForFunction(()=>document.querySelectorAll('.tiptap li[data-checked=true]').length===2,null,{timeout:6000})
 for(const [i,text] of ['协同甲','协同乙'].entries()){
 await body(pages[i]).locator('p').last().click({timeout:10000})
 await pages[i].keyboard.insertText(text)
 await check(pages[1-i],text)
 }
 await pages[0].reload()
 await check(pages[0],'协同甲')
 await check(pages[0],'协同乙')
 await first.waitForFunction(()=>document.querySelectorAll('.tiptap li[data-checked=true]').length===2,null,{timeout:6000})
 await pages[0].locator('.tiptap .rich-equation').first().waitFor({timeout:5000})
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})`)
	cmd.Env = append(os.Environ(), "DOC_URL="+srv.URL+"/studio/docs/"+doc, "LEFT="+left.cookies["test"].Value, "RIGHT="+right.cookies["test"].Value)
	if out, e := cmd.CombinedOutput(); e != nil {
		t.Fatalf("%v %s", e, out)
	}
}
