import React,{useEffect,useState} from 'react';
import {LockKeyhole} from 'lucide-react';
import {account,loginURL,workspaceFetch,linkToken,restoreDocumentHash} from './session';
import {DocumentOpening} from './document-opening';
import {Dropdown} from './ui';

async function visit(id,body){
 const res=await workspaceFetch('/studio/api/links/'+id,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 const data=await res.json();
 if(!res.ok)throw Error(data.error||'无法访问文档');
 return data;
}

// Public links exchange the fragment for a ticket. Organization links never
// require a fragment; protected documents can challenge the ordinary URL too.
export function LinkReader({ id, children, unlock = false }) {
  const [ready, setReady] = useState(!unlock && !linkToken);
  const [password, enter] = useState('');
  const [prompt, ask] = useState(unlock);
  const [error, warn] = useState('');
  const [busy, wait] = useState(false);

  async function open(pass) {
    wait(true);
    warn('');
    try {
      const data = await visit(id, { token: linkToken || undefined, password: pass });
      if (data.login) {
        location.replace(loginURL());
        return;
      }
      if (data.password) {
        ask(true);
        return;
      }
      if (!data.ok) throw Error('无法访问文档');
      restoreDocumentHash(data.public ? linkToken : '');
      // A protected address was resolved with no rights (or only view
      // rights). Discard that snapshot, including any read-only Office config.
      if (unlock) location.reload();
      else setReady(true);
    } catch (e) {
      warn(e.message);
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    if (!unlock && linkToken) open();
  }, [id, unlock]);
  if (ready) return children;
  if (!prompt) return <DocumentOpening error={error} />;
  return (
    <main className="document-opening">
      <form className="md-gate" onSubmit={e => { e.preventDefault(); if (!busy) open(password); }}>
        <LockKeyhole /><strong>请输入文档访问密码</strong>
        <input type="password" aria-label="访问密码" autoFocus required placeholder="请输入访问密码"
          autoComplete="off" value={password} onChange={e => enter(e.target.value)} />
        {error && <p role="alert">{error}</p>}
        <button className="share-send-btn" disabled={busy}>打开文档</button>
      </form>
    </main>
  );
}

export function AccessRequest({id,message}){
 const [state,set]=useState(null),[role,change]=useState('viewer'),[busy,wait]=useState(false),[error,warn]=useState('');
 useEffect(()=>{if(account)visit(id,{action:'check'}).then(set).catch(()=>set(false));else set(false)},[id]);
 if(state?.password)return <LinkReader id={id} unlock />;
 if(!state)return <DocumentOpening error={state===false?message:''}/>;
 async function send(){
   wait(true);try{set(await visit(id,{action:'request',role}))}catch(e){warn(e.message)}finally{wait(false)}
 }
 return <main className="document-opening"><div className="md-gate"><LockKeyhole/>
  <strong>{state.requested?'已提交访问申请':'你还没有文档访问权限'}</strong>
  {state.requested?<><span>审批完成后，可在此重新检查权限</span><button className="share-send-btn" onClick={()=>location.reload()}>重新检查权限</button></>:<>
    <Dropdown label="申请权限" value={role} options={[['viewer','申请查看'],['editor','申请编辑']]} onChange={change}/>
    <button className="share-send-btn" disabled={busy} onClick={send}>申请访问</button></>}
  {error&&<span role="alert">{error}</span>}<a href="/studio/">返回工作台</a>
 </div></main>
}

export function useRights(rights, onRestrictedKey){
 const {copy=true,download=true,print=true}=rights||{};
 useEffect(()=>{
   const guard=e=>{
     if(e.target.closest?.('.md-sharing,.md-gate'))return;
     if(e.type==='keydown'){
       if(!e.ctrlKey&&!e.metaKey)return;
       const key=e.key.toLowerCase();
       if(!(!print&&key==='p'||!download&&key==='s'||!copy&&['x','c'].includes(key)))return;
     }else if(copy)return;
     e.preventDefault();e.stopImmediatePropagation()
     if(e.type==='keydown')onRestrictedKey?.(e)
   };
   const events=['copy','cut','dragstart','keydown'];
   for(const k of events)document.addEventListener(k,guard,true);
   if(!print)document.documentElement.dataset.noPrint='true';
   return ()=>{for(const k of events)document.removeEventListener(k,guard,true);delete document.documentElement.dataset.noPrint}
 },[copy,download,print,onRestrictedKey]);
 return {copy,download,print}
}
