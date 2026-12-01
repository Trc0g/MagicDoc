export async function markdownAPI(path='',body,signal){
 const res=await fetch('/studio/api/markdown/'+path,{signal,cache:'no-store',...(body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});
 if(!res.ok)throw Error((await res.json().catch(()=>({}))).error||'Markdown 服务暂不可用');
 return res.json();
}
