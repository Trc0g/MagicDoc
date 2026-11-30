import React,{useCallback,useEffect,useRef,useState} from 'react';
import {Home,Plus,Star,Folder,CheckCircle2,CloudUpload,Share2,Menu,Undo2,Redo2,Paintbrush,RemoveFormatting,CirclePlus,ChevronDown,Bold,Italic,Underline,Strikethrough,AlignLeft,AlignCenter,AlignRight,List,ListOrdered,IndentIncrease,IndentDecrease,Printer,Type,MoreHorizontal,Save,Download,ExternalLink,PanelTop,Table2,FilePlus2,Ellipsis,Info,Link as LinkIcon} from 'lucide-react';
import {Action,Popup,Tool} from './ui';
import {nativeURL,extOf,meta,update} from './files';
import {connect} from './editor-bridge';
export function Editor({name,notify}){
 const ref=useRef(null),off=useRef(null);
 const [s,S]=useState({ready:false,font:'',size:'',style:''}),[classic,C]=useState(false),[star,F]=useState(!!meta()[name]?.star);
 const change=useCallback(bits=>S(old=>({...old,...bits})),[]);
 const start=()=>{off.current?.();off.current=connect(ref.current,change)};
 useEffect(()=>{document.title=name+' · 云页文档';update(name,{opened:Date.now()});return()=>off.current?.()},[name]);
 const run=(m,...v)=>{try{s.bridge?.run(m,...v)}catch(e){notify(e.message)}};
 const save=()=>{if(s.custom)run('asc_Save');else notify('请使用编辑器中的保存命令')};
 const toggle=()=>{s.bridge.mode(classic);C(!classic)};
 const download=async()=>{try{if(s.custom){s.bridge.exportAs(s.sheet?'XLSX':'DOCX');return}if(s.dirty){notify('正在编辑，请先保存后再下载');return}
 const h=new DOMParser().parseFromString(await(await fetch('/example/',{cache:'no-store'})).text(),'text/html');
 const a=[...h.querySelectorAll('a[href*="/download?"]')].find(a=>new URL(a.href).searchParams.get('fileName')===name);
 if(!a)throw Error('未找到已保存的文件');const url=new URL(a.href);location.assign(url.pathname+url.search)
 }catch(e){notify(e.message)}};
 const share=async()=>{try{await navigator.clipboard.writeText(location.href);notify('已复制本机文档链接')}catch{notify('请复制地址栏中的文档链接')}};
 const select=(label,value,opts,cb)=> <select aria-label={label} title={label} value={value} onChange={e=>cb(e.target.value)}>{!opts.some(o=>o[0]===value)&&<option value={value}>{value||label}</option>}{opts.map(([v,t])=><option value={v} key={v}>{t}</option>)}</select>;
 const sep=<i className="sep"/>;
 const menu=<><Action onClick={()=>location.assign('/studio/')}><Home/>返回工作台</Action><Action onClick={download}><Download/>下载已保存文件</Action>{s.custom&&<Action onClick={toggle}><PanelTop/>{classic?'紧凑工具栏':'完整工具栏'}</Action>}<Action onClick={()=>window.open(nativeURL(name),'_blank','noopener')}><ExternalLink/>在原版编辑器打开</Action><Action onClick={()=>window.open('/studio/about.html','_blank','noopener')}><Info/>关于与源码</Action></>;
 const compact=s.custom&&!s.sheet&&!classic;
 return <main className="edit-page">
 <header className="doc-head"><a className="tool" href="/studio/" aria-label="工作台"><Home size={17}/></a><a className="tool" href="/studio/?new=1" aria-label="新建"><Plus size={18}/></a>{sep}<strong title={name}>{name.replace(/\.[^.]+$/,'')}</strong><Tool label="星标" icon={Star} active={star} onClick={()=>{update(name,{star:!star});F(!star)}}/><a className="tool optional" href="/studio/?view=云盘" aria-label="所在云盘"><Folder size={15}/></a><span className="saved">{s.dirty?<CloudUpload/>:<CheckCircle2/>}{!s.ready?'正在载入':s.dirty?'正在同步更改':'已连接文档服务'}</span><div className="grow"/><Popup align="end" trigger={<button className="tool" aria-label="文档操作"><Menu size={18}/></button>}>{menu}</Popup><Popup align="end" trigger={<button className="sharebtn"><Share2 size={13}/>分享</button>}><h4>分享文档</h4><Action onClick={share}><LinkIcon/>复制本机编辑链接</Action></Popup><span className="avatar tiny">云</span></header>
 {compact&&<div className="ribbon" aria-label="文档格式工具栏">
 <Popup trigger={<button className="tool"><Menu size={14}/>菜单<ChevronDown size={11}/></button>}>{menu}</Popup>{sep}
 <Tool icon={Undo2} label="撤销" disabled={!s.undo} onClick={()=>run('Undo')}/><Tool icon={Redo2} label="重做" disabled={!s.redo} onClick={()=>run('Redo')}/>
 <Tool icon={RemoveFormatting} label="清除格式" onClick={()=>run('ClearFormating')}/>{sep}
 <Popup trigger={<button className="tool"><CirclePlus size={15}/>插入<ChevronDown size={11}/></button>}><Action onClick={()=>run('put_Table',3,3)}><Table2/>3 × 3 表格</Action><Action onClick={()=>run('put_AddPageBreak')}><FilePlus2/>分页符</Action></Popup>{sep}
 {select('样式',s.style||'Normal',[['Normal','正文'],['Title','标题'],['Heading 1','一级标题'],['Heading 2','二级标题']],v=>run('put_Style',v))}
 {select('字体',s.font||'Arial',['Arial','宋体','微软雅黑','黑体','Times New Roman'].map(f=>[f,f]),v=>run('put_TextPrFontName',v))}
 {select('字号',String(s.size||11),[9,10,11,12,14,16,18,20,24,28,32,36].map(x=>[String(x),String(x)]),v=>run('put_TextPrFontSize',+v))}
 <Tool label="增大字号" onClick={()=>run('FontSizeIn')}>A<sup>+</sup></Tool><Tool label="减小字号" onClick={()=>run('FontSizeOut')}>A<sup>−</sup></Tool>{sep}
 {[[Bold,'加粗','bold','put_TextPrBold'],[Italic,'斜体','italic','put_TextPrItalic'],[Underline,'下划线','underline','put_TextPrUnderline'],[Strikethrough,'删除线','strike','put_TextPrStrikeout']].map(([I,l,k,m])=><Tool key={k} label={l} icon={I} aria-pressed={!!s[k]} active={!!s[k]} onClick={()=>run(m,!s[k])}/>)}
 <Popup trigger={<button className="tool ink" title="文字颜色" aria-label="文字颜色"><Type size={15}/><ChevronDown size={10}/></button>}><h4>文字颜色</h4><div className="swatches">{['#202124','#e24248','#ed8814','#0b9763','#246bff','#7b4ddd'].map(c=><Action key={c} onClick={()=>{try{s.bridge.color(c)}catch(e){notify(e.message)}}}><i style={{background:c}} aria-label={c}/></Action>)}</div></Popup>{sep}
 {[[AlignLeft,'左对齐',1],[AlignCenter,'居中',2],[AlignRight,'右对齐',0]].map(([I,l,n])=><Tool key={l} label={l} icon={I} onClick={()=>run('put_PrAlign',n)}/>)}
 {sep}<Tool icon={List} label="项目符号" onClick={()=>run('put_ListType',0,1)}/><Tool icon={ListOrdered} label="编号" onClick={()=>run('put_ListType',1,1)}/><Tool icon={IndentDecrease} label="减少缩进" onClick={()=>run('DecreaseIndent')}/><Tool icon={IndentIncrease} label="增加缩进" onClick={()=>run('IncreaseIndent')}/>{sep}
 <Tool icon={MoreHorizontal} label="完整工具栏" onClick={toggle}>更多</Tool><div className="grow"/><Tool icon={Download} label="导出 PDF" onClick={()=>s.bridge.exportAs('PDF')}>导出 PDF</Tool>{sep}<Tool icon={Save} label="保存" onClick={save}/><Tool icon={Printer} label="打印" onClick={()=>run('asc_Print')}>打印</Tool>
 </div>}
 <div className="editor-host"><iframe ref={ref} title={extOf(name)==='docx'?'文字编辑器':'Office 编辑器'} src={nativeURL(name)} onLoad={start}/></div>
 {s.failed&&<p className="errorbar">紧凑工具栏未能载入。<a href={nativeURL(name)}>打开原版编辑器</a></p>}
 </main>
}
