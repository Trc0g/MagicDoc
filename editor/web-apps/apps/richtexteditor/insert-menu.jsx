import {toolTitle} from './shortcuts';
import {insertFiles} from './media';
import React,{useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import * as Pop from '@radix-ui/react-popover';
import {AtSign,CirclePlus,ChevronLeft,ChevronRight,Table2,ImagePlus,Minus,Link,Quote,SquareCheck,SquareChevronRight,Code2,Sigma,MessageSquareText,List,ListOrdered,Columns3,Folder,FileText,Layers,Smile,Type,Rows3,Merge,Split,Trash2,Omega,FileSymlink} from 'lucide-react';
import {formulaML} from './blocks';
import {advanceTriggerSession,findSlashTrigger,mapInsertAnchor,mapSlashRange,validateSlashRange} from './slash-range';

const recentKey='magicdoc.rich.insert.recent';
const emoji=Array.from('😀😄😊😉😍🥳🤔😎🙌👏👍👌🙏💡🎯✨🔥🎉✅⭐📌📅📎⚡');
const symbols=Array.from('©®™§°℃‰±×÷≈≠≤≥∞∑√πΩαβγ→←↑↓↔✓★');
const isHeading=name=>/^标题 [1-6]$/.test(name);
const SLASH_WIDTH=264;
const SLASH_MAX_HEIGHT=440;

function readRecent(){
  try{const value=JSON.parse(localStorage.getItem(recentKey));return Array.isArray(value)?value:[]}catch{return []}
}

function WorkspaceFiles({onPick,ui,workspace}){
  const {Glyph}=ui;
  const {extOf,listFiles,meta}=workspace;
  const [rows,setRows]=useState(null),[error,setError]=useState(''),[search,setSearch]=useState('');
  useEffect(()=>{
    let alive=true;
    listFiles().then(files=>{if(alive)setRows(files.filter(file=>!meta()[file.key]?.trashed))}).catch(e=>{if(alive)setError(e.message)});
    return ()=>{alive=false};
  },[listFiles,meta]);
  const matches=(rows||[]).filter(file=>file.name.toLowerCase().includes(search.toLowerCase()));
  return <div className="insert-files"><div className="insert-files-search"><input autoFocus aria-label="搜索工作台文件" placeholder="搜索工作台文件" value={search} onChange={e=>setSearch(e.target.value)}/></div>
    <div className="insert-files-list">{matches.map(file=>{const ext=file.key?.startsWith('rich:')?'rich':(file.kind||extOf(file.name));return <button type="button" key={file.key} className="action" title={file.name} onClick={()=>onPick(file)}><Glyph kind={ext} small/><span className="insert-file-name">{file.name}</span></button>})}
    {!matches.length&&<small className="insert-files-empty">{error||(rows?'没有匹配的文件':'正在读取文件…')}</small>}</div></div>;
}

function SideRow({item,active,highlighted,setActive,onHover,onSelect,children}){
  const rowRef=useRef(null),arrow=useRef(null),timer=useRef(0);
  const virtualAnchor=useRef({
    get contextElement(){return rowRef.current||undefined},
    getBoundingClientRect(){
      const row=rowRef.current;
      if(!row)return new DOMRect(0,0,0,0);
      const rowRect=row.getBoundingClientRect();
      const menu=row.closest('.rich-insert');
      if(!menu)return rowRect;
      const menuRect=menu.getBoundingClientRect();
      return new DOMRect(menuRect.left,rowRect.top,menuRect.width,rowRect.height);
    },
  });
  function cancel(){clearTimeout(timer.current)}
  function leave(){cancel();timer.current=setTimeout(()=>setActive(value=>value===item.name?'':value),180)}
  useEffect(()=>()=>clearTimeout(timer.current),[]);
  return <Pop.Root open={active} onOpenChange={value=>setActive(value?item.name:'')}>
    <Pop.Anchor virtualRef={virtualAnchor}/>
    <div ref={rowRef} className="insert-side-row" data-open={active} data-active={highlighted||undefined}
      onPointerEnter={e=>{cancel();onHover?.();if(e.pointerType==='mouse')setActive(item.name)}} onPointerLeave={leave}
      onKeyDown={e=>{if(e.key==='ArrowRight'){e.preventDefault();setActive(item.name);requestAnimationFrame(()=>document.querySelector('.insert-flyout button')?.focus())}}}>
      <button type="button" className="action" onClick={()=>onSelect(item)}><item.icon size={16}/>{item.name}</button>
      <button type="button" ref={arrow} className="insert-expand" aria-label={item.name+'选项'} aria-expanded={active} onClick={()=>setActive(item.name)}><ChevronRight size={14}/></button>
    </div>
    <Pop.Portal><Pop.Content className="word-popover popover insert-flyout" side={window.matchMedia('(max-width:560px)').matches?'bottom':'right'} align="start" sideOffset={8} alignOffset={-4} collisionPadding={8}
      onMouseDown={e=>e.preventDefault()}
      onOpenAutoFocus={e=>e.preventDefault()} onCloseAutoFocus={e=>e.preventDefault()}
      onPointerEnter={cancel} onPointerLeave={leave} onEscapeKeyDown={e=>{e.preventDefault();setActive('');arrow.current?.focus()}}
      onKeyDown={e=>{if(e.key==='ArrowLeft'){e.preventDefault();setActive('');arrow.current?.focus()}}}>{children}</Pop.Content></Pop.Portal>
  </Pop.Root>;
}

export function InsertMenu({editor,enabled,open,setOpen,slashKeyRef,pickImage,openLink,notify,ui,workspace}){
  const {Popup}=ui;
  const {fileURL,mentionsEnabled,showTemplates,upload,uploadAttachment}=workspace;
  const [query,setQuery]=useState(''),[panel,setPanel]=useState(''),[side,setSide]=useState(''),[recent,setRecent]=useState(readRecent);
  const [size,setSize]=useState([3,3]),[latex,setLatex]=useState(''),[error,setError]=useState('');
  const [armedFrom,setArmedFrom]=useState(null);
  const [handleAnchor,setHandleAnchor]=useState(null);
  const [lockedSlash,setLockedSlash]=useState(null);
  const [selectedIndex,setSelectedIndex]=useState(0);
  const [slashPos,setSlashPos]=useState(null);
  const search=useRef(null),fileInput=useRef(null),slashMenuRef=useRef(null);

  const toolbarOpen=open===true;

  useEffect(()=>{
    if(toolbarOpen||!enabled||!editor||editor.isDestroyed||!editor.isEditable){
      setArmedFrom(null);
      setHandleAnchor(null);
      return;
    }
    const onTx=({transaction})=>{
      const explicit=transaction.getMeta('openInsertMenu');
      if(explicit&&typeof explicit.anchor==='number'){
        setArmedFrom(null);
        setHandleAnchor(explicit.anchor);
        return;
      }
      const next=findSlashTrigger(editor.state);
      setArmedFrom(prev=>advanceTriggerSession(prev,transaction,next));
      setHandleAnchor(prev=>{
        if(prev==null)return null;
        if(transaction.docChanged){
          if(transaction.getMeta('remoteSync')){
            const mapped=transaction.mapping.mapResult(prev,1);
            return mapped.deleted?null:mapped.pos;
          }
          return null;
        }
        const {empty,from}=editor.state.selection;
        return empty&&from===prev?prev:null;
      });
    };
    editor.on('transaction',onTx);
    return ()=>{editor.off('transaction',onTx)};
  },[toolbarOpen,enabled,editor,editor?.isEditable]);

  const liveSlash=useMemo(()=>{
    if(toolbarOpen||!enabled||!editor||editor.isDestroyed||!editor.isEditable)return null;
    if(armedFrom!==null){
      const hit=findSlashTrigger(editor.state);
      if(hit&&hit.from===armedFrom)return hit;
    }
    if(handleAnchor!==null){
      const pos=Math.min(Math.max(0,handleAnchor),editor.state.doc.content.size);
      return {from:pos,to:pos,query:'',text:''};
    }
    return null;
  },[toolbarOpen,enabled,editor,editor?.state,armedFrom,handleAnchor]);

  const activeSlash=toolbarOpen?null:(lockedSlash||liveSlash);

  useEffect(()=>{
    if(!lockedSlash||!editor||editor.isDestroyed)return;
    const onTx=({transaction})=>{
      if(!transaction.docChanged)return;
      slashRangeRef.current=mapSlashRange(slashRangeRef.current,transaction);
      if(insertAnchorRef.current!=null){
        insertAnchorRef.current=mapInsertAnchor(insertAnchorRef.current,transaction);
      }
      setLockedSlash(prev=>{
        if(!prev)return null;
        const mapped=mapSlashRange(prev.range,transaction);
        const anchor=mapped?mapped.from:mapInsertAnchor(prev.anchor,transaction);
        if(anchor==null)return null;
        if(mapped===prev.range&&anchor===prev.anchor)return prev;
        return {anchor,range:mapped,query:prev.query};
      });
    };
    editor.on('transaction',onTx);
    return ()=>{editor.off('transaction',onTx)};
  },[Boolean(lockedSlash),editor]);

  useEffect(()=>{
    if(!activeSlash){
      if(lockedSlash)setLockedSlash(null);
      if(!toolbarOpen){setPanel('');setSide('');setError('')}
    }
  },[Boolean(activeSlash),lockedSlash,toolbarOpen]);

  const closeAll=useCallback((focusEditor=false)=>{
    setPanel('');setSide('');setQuery('');setError('');setLockedSlash(null);setArmedFrom(null);setHandleAnchor(null);
    if(toolbarOpen)setOpen(false);
    if(focusEditor&&editor&&!editor.isDestroyed)editor.commands.focus();
  },[toolbarOpen,setOpen,editor]);

  function resetToolbar(value){
    setPanel('');setSide('');setQuery('');setError('');setLockedSlash(null);setArmedFrom(null);setHandleAnchor(null);
    setOpen(!!value);
  }

  const slashRangeRef=useRef(null);
  slashRangeRef.current=lockedSlash?lockedSlash.range:(activeSlash&&activeSlash.text?{from:activeSlash.from,to:activeSlash.to,text:activeSlash.text}:null);
  const insertAnchorRef=useRef(null);
  insertAnchorRef.current=lockedSlash&&!lockedSlash.range?lockedSlash.anchor:(activeSlash&&!activeSlash.text?activeSlash.from:null);

  function consumeSlashRange(override){
    const raw=override!==undefined?override:slashRangeRef.current;
    if(override===undefined)slashRangeRef.current=null;
    return validateSlashRange(editor?.state?.doc,raw);
  }

  function consumeInsertAnchor(){
    const pos=insertAnchorRef.current;
    insertAnchorRef.current=null;
    if(pos==null||!editor?.state?.doc)return null;
    const max=editor.state.doc.content.size;
    return pos>=0&&pos<=max?pos:null;
  }

  function run(){
    const chain=editor.chain().focus();
    const range=consumeSlashRange();
    if(range)chain.deleteRange({from:range.from,to:range.to}).setTextSelection(range.from);
    else{
      const anchor=consumeInsertAnchor();
      if(anchor!=null)chain.setTextSelection(anchor);
    }
    return chain;
  }

  function clearSlash(){
    const range=consumeSlashRange();
    if(range)editor.chain().focus().deleteRange({from:range.from,to:range.to}).setTextSelection(range.from).run();
  }

  function remember(name){
    const next=[name,...readRecent().filter(v=>v!==name)].slice(0,5);
    setRecent(next);try{localStorage.setItem(recentKey,JSON.stringify(next))}catch{}
  }

  function finish(name,fn){
    if(!editor.isEditable)return;
    const range=slashRangeRef.current;
    const anchor=insertAnchorRef.current;
    setPanel('');setSide('');setQuery('');setError('');setLockedSlash(null);setArmedFrom(null);setHandleAnchor(null);
    if(toolbarOpen)setOpen(false);
    slashRangeRef.current=range;
    insertAnchorRef.current=anchor;
    try{if(fn()!==false)remember(name)}catch(e){notify(e.message)}
  }

  function selectPanel(name){
    if(activeSlash&&!lockedSlash&&name){
      const range=activeSlash.text?validateSlashRange(editor?.state?.doc,{from:activeSlash.from,to:activeSlash.to,text:activeSlash.text}):null;
      setLockedSlash({anchor:activeSlash.from,range,query:activeSlash.query});
    }
    if(!name&&lockedSlash){
      if(lockedSlash.range){
        setArmedFrom(lockedSlash.range.from);
        setHandleAnchor(null);
      }else{
        setHandleAnchor(lockedSlash.anchor);
        setArmedFrom(null);
      }
      setLockedSlash(null);
      editor.commands.focus();
    }
    setPanel(name);setSide('');setError('');
    if(name==='公式')setLatex(editor.getAttributes('formula').latex||'');
  }

  function insertTable(rows=3,cols=3){finish('表格',()=>run().insertTable({rows,cols,withHeaderRow:true}).run())}
  function insertColumns(count){
    const content=Array.from({length:count},()=>({type:'layoutColumn',content:[{type:'paragraph'}]}));
    finish('分栏',()=>run().insertContent({type:'layoutColumns',content}).run());
  }
  function insertFileCard(name,attrs){
    finish(name,()=>{
      const chain=run();
      const {selection}=editor.state;
      const content=[{type:'fileCard',attrs},{type:'paragraph'}];
      if(selection.node?.type.name==='fileCard'){
        return chain.insertContentAt(selection.to,content).run();
      }
      return chain.insertContent(content).run();
    });
  }
  function fileLink(name,file){
    const href=fileURL(file.key);
    const ext=file.key?.startsWith('rich:')?'rich':(file.kind||(file.name||'').match(/\.([^.]+)$/)?.[1]||'').toLowerCase();
    insertFileCard(name,{name:file.name,href,ext,size:file.size||0,mode:'document'});
  }
  async function insertTemplate(key,title){
    let tracked=consumeSlashRange();
    const hadSlash=!!tracked;
    let trackedAnchor=!hadSlash?consumeInsertAnchor():null;
    if(!hadSlash&&trackedAnchor==null&&editor?.state){
      const {selection}=editor.state;
      trackedAnchor=selection.node?selection.to:selection.from;
    }
    setPanel('');setSide('');setQuery('');setError('');setLockedSlash(null);setArmedFrom(null);setHandleAnchor(null);
    if(toolbarOpen)setOpen(false);
    const onTx=({transaction})=>{
      if(!transaction.docChanged)return;
      if(tracked)tracked=mapSlashRange(tracked,transaction);
      if(trackedAnchor!=null)trackedAnchor=mapInsertAnchor(trackedAnchor,transaction);
    };
    editor.on('transaction',onTx);
    try{
      const {readWord}=await import('./import-word');
      const response=await fetch('/studio/templates/'+key+'.docx');
      if(!response.ok)throw Error('无法读取模板');
      const doc=await readWord(new File([await response.blob()],title+'.docx'));
      await workspace.prepareImages(doc);
      if(!editor.isDestroyed&&editor.isEditable){
        if(hadSlash){
          const verified=consumeSlashRange(tracked);
          if(!verified)return;
          if(editor.chain().focus().deleteRange({from:verified.from,to:verified.to}).insertContentAt(verified.from,doc.content).run()!==false){
            remember('模板内容');
          }
        }else{
          if(trackedAnchor==null)return;
          const pos=Math.min(Math.max(0,trackedAnchor),editor.state.doc.content.size);
          if(editor.chain().focus().insertContentAt(pos,doc.content).run()!==false){
            remember('模板内容');
          }
        }
      }
    }catch(e){notify(e.message)}
    finally{editor.off('transaction',onTx)}
  }

  const command=(name,icon,alias,apply)=>({name,icon,alias,apply});
  const code=command('代码块',Code2,'dmk',()=>run().toggleCodeBlock().run());
  const highlight=command('高亮块',MessageSquareText,'glk',()=>run().toggleWrap('callout').run());
  const toggleBlock=command('折叠块',SquareChevronRight,'zdk',()=>run().insertToggle().run());
  const cols={name:'分栏',icon:Columns3,side:true};
  const basics=[
    command('正文',Type,'zw',()=>run().setParagraph().run()),
    ...Array.from({length:6},(_,i)=>command('标题 '+(i+1),Type,'h'+(i+1),()=>run().setHeading({level:i+1}).run())),
    command('链接',Link,'lj',()=>{clearSlash();openLink()}),
    command('编号列表',ListOrdered,'bh',()=>run().toggleOrderedList().run()),
    command('项目符号列表',List,'xmfh',()=>run().toggleBulletList().run()),
    command('待办事项',SquareCheck,'db',()=>run().toggleTaskList().run()),
    command('引用',Quote,'yy',()=>run().toggleBlockquote().run())
  ];
  const groups=[
    ['通用',[
      command('图片',ImagePlus,'tp',()=>{clearSlash();pickImage()}),
      {name:'表格',icon:Table2,side:true},
      {name:'文件',icon:Folder,side:true},
      code,
      ...(mentionsEnabled?[command('提及用户',AtSign,'at',()=>{
        const range=consumeSlashRange();
        const chain=editor.chain().focus();
        if(range)chain.deleteRange({from:range.from,to:range.to});
        const pos=range?range.from:editor.state.selection.from;
        const $pos=editor.state.doc.resolve(Math.min(pos,editor.state.doc.content.size));
        const prev=$pos.parentOffset?$pos.parent.textBetween($pos.parentOffset-1,$pos.parentOffset,'\uFFFC','\uFFFC'):'';
        return chain
          .insertContent(/[A-Za-z0-9._%+-]/.test(prev)?' @':'@')
          .command(({tr})=>{tr.setMeta('openMention',true);return true})
          .run();
      })]:[]),
      ...(showTemplates?[command('模板内容',Layers,'mbnr')]:[]),
      command('表情',Smile,'bq'),
      command('公式',Sigma,'gs')
    ]],
    ['样式布局',[highlight,toggleBlock,cols,command('分割线',Minus,'fgx',()=>run().setHorizontalRule().run())]]
  ];
  const extra=[command('分页符',FileSymlink,'fyf',()=>run().insertContent({type:'pageDivider'}).run()),command('特殊符号',Omega,'tsfh')];
  const tableCommands=[
    ['在下方插入行',Rows3,'addRowAfter'],['在右侧插入列',Columns3,'addColumnAfter'],['合并单元格',Merge,'mergeCells'],['拆分单元格',Split,'splitCell'],
    ['删除行',Rows3,'deleteRow'],['删除列',Columns3,'deleteColumn'],['删除表格',Trash2,'deleteTable']
  ];
  if(editor.isActive('table'))groups.push(['当前表格',tableCommands.map(([name,icon,cmd])=>({...command(name,icon,'',()=>run()[cmd]().run()),disabled:!editor.can()[cmd]()}))]);

  const rawQuery=activeSlash?(activeSlash.query||''):query;
  const term=rawQuery.trim().replace(/^\//,'').toLowerCase();
  const matches=item=>!term||item.name.includes(term)||item.alias?.includes(term)||({'公式':'数学公式','分割线':'分隔线','折叠块':'toggle 折叠'}[item.name]||'').includes(term);
  const all=[...basics,...groups.flatMap(([,items])=>items),...extra];
  const history=recent.map(name=>all.find(item=>item.name===name)).filter(Boolean);
  const sections=term?[['基础',basics.filter(item=>!groups.some(([,items])=>items.includes(item)))],...groups,['其他',extra]]:groups;
  const flatRows=sections.flatMap(([,items])=>items.filter(item=>matches(item)&&!item.disabled));

  useEffect(()=>{setSelectedIndex(0)},[activeSlash?.from,term]);
  useEffect(()=>{if(selectedIndex>=flatRows.length&&flatRows.length>0)setSelectedIndex(flatRows.length-1)},[flatRows.length,selectedIndex]);

  function choose(item){
    if(item.disabled)return;
    if(item.name==='表格')return insertTable();
    if(item.name==='分栏')return insertColumns(2);
    if(item.name==='文件')return setSide('文件');
    if(item.apply)return finish(item.name,item.apply);
    selectPanel(item.name);
  }

  useEffect(()=>{
    if(!slashKeyRef)return;
    if(!activeSlash||panel){
      slashKeyRef.current=null;
      return;
    }
    slashKeyRef.current=e=>{
      if(e.isComposing||e.keyCode===229)return false;
      const plain=!e.shiftKey&&!e.ctrlKey&&!e.metaKey&&!e.altKey;
      if(plain&&e.key==='Escape'){
        e.preventDefault();
        closeAll(true);
        return true;
      }
      if(!plain||!flatRows.length)return false;
      if(e.key==='ArrowDown'){
        e.preventDefault();
        setSide('');
        setSelectedIndex(i=>(i+1)%flatRows.length);
        return true;
      }
      if(e.key==='ArrowUp'){
        e.preventDefault();
        setSide('');
        setSelectedIndex(i=>(i-1+flatRows.length)%flatRows.length);
        return true;
      }
      if(e.key==='Enter'||e.key==='Tab'){
        e.preventDefault();
        choose(flatRows[selectedIndex]||flatRows[0]);
        return true;
      }
      return false;
    };
    return ()=>{slashKeyRef.current=null};
  },[activeSlash,panel,flatRows,selectedIndex]);

  const slashAnchorPos=lockedSlash?lockedSlash.anchor:activeSlash?.from;
  useLayoutEffect(()=>{
    if(!activeSlash||slashAnchorPos==null||!editor||editor.isDestroyed){
      setSlashPos(null);
      return;
    }
    const updatePosition=()=>{
      if(editor.isDestroyed)return;
      try{
        const pos=Math.min(Math.max(0,slashAnchorPos),editor.state.doc.content.size);
        const coords=editor.view.coordsAtPos(pos);
        const left=Math.min(Math.max(8,coords.left),Math.max(8,window.innerWidth-SLASH_WIDTH-8));
        const spaceBelow=window.innerHeight-coords.bottom-12;
        const spaceAbove=coords.top-12;
        const flipUp=spaceBelow<220&&spaceAbove>spaceBelow;
        if(flipUp){
          setSlashPos({left,bottom:Math.max(8,window.innerHeight-coords.top+6),maxHeight:Math.min(SLASH_MAX_HEIGHT,Math.max(160,spaceAbove))});
        }else{
          setSlashPos({left,top:coords.bottom+6,maxHeight:Math.min(SLASH_MAX_HEIGHT,Math.max(160,spaceBelow))});
        }
      }catch{
        setSlashPos(null);
      }
    };
    updatePosition();
    const scroller=editor.view.dom.closest('.rich-scroll');
    window.addEventListener('resize',updatePosition);
    scroller?.addEventListener('scroll',updatePosition,{passive:true});
    return ()=>{
      window.removeEventListener('resize',updatePosition);
      scroller?.removeEventListener('scroll',updatePosition);
    };
  },[slashAnchorPos,activeSlash?.to,editor]);

  useEffect(()=>{
    if(!activeSlash)return;
    const onPointerDown=e=>{
      if(slashMenuRef.current?.contains(e.target)||e.target.closest?.('.insert-flyout'))return;
      closeAll(false);
    };
    const onKeyDown=e=>{
      if(panel&&e.key==='Escape'){
        e.preventDefault();
        closeAll(true);
      }
    };
    document.addEventListener('pointerdown',onPointerDown,true);
    document.addEventListener('keydown',onKeyDown,true);
    return ()=>{
      document.removeEventListener('pointerdown',onPointerDown,true);
      document.removeEventListener('keydown',onKeyDown,true);
    };
  },[activeSlash,panel,closeAll]);

  useEffect(()=>{
    if(!activeSlash||panel||!slashMenuRef.current)return;
    slashMenuRef.current.querySelector('[data-active="true"]')?.scrollIntoView({block:'nearest'});
  },[selectedIndex,activeSlash?.from,term,panel]);

  function keys(e){
    if(e.nativeEvent.isComposing||panel||e.target.closest('.insert-flyout'))return;
    const items=[...e.currentTarget.querySelectorAll('button:not(:disabled)')],i=items.indexOf(document.activeElement);
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();items[(i+(e.key==='ArrowDown'?1:-1)+items.length)%items.length]?.focus()}
    if(e.key==='Enter'&&document.activeElement===search.current){e.preventDefault();items[0]?.click()}
  }

  function flyout(name){
    if(name==='表格')return <div className="insert-options"><small>{size[0]} 行 × {size[1]} 列</small><div className="table-picker">{Array.from({length:64},(_,i)=>{const r=Math.floor(i/8)+1,c=i%8+1;return <button type="button" key={i} title={r+' 行 '+c+' 列'} aria-label={r+' 行 '+c+' 列'} data-on={r<=size[0]&&c<=size[1]} onFocus={()=>setSize([r,c])} onMouseEnter={()=>setSize([r,c])} onClick={()=>insertTable(r,c)}/>})}</div></div>;
    if(name==='文件')return <><button type="button" className="action" onClick={()=>{clearSlash();fileInput.current.click()}}>本地文件</button><button type="button" className="action" onClick={()=>selectPanel('工作台文件')}>工作台文件</button></>;
    return [2,3].map(n=><button type="button" key={n} className="action" onClick={()=>insertColumns(n)}>{n} 栏</button>);
  }
  function renderContent(inlineMode){
    const highlightedItem=inlineMode?flatRows[selectedIndex]:null;
    const listStyle=inlineMode&&slashPos?{maxHeight:Math.max(120,slashPos.maxHeight-(panel?48:16))+'px'}:undefined;
    return <>
      {panel?<button type="button" className="insert-back" onClick={()=>selectPanel('')}><ChevronLeft size={14}/>{panel}</button>:
        !inlineMode&&<div className="insert-search"><input ref={search} aria-label="搜索插入内容" placeholder="搜索内容" value={query} onChange={e=>{setQuery(e.target.value);setSide('')}}/></div>}
      {!panel&&<div className="insert-items" style={listStyle} onScroll={e=>{
        if(!side)return;
        const row=e.currentTarget.querySelector('.insert-side-row[data-open="true"]');
        if(!row)return;
        const box=e.currentTarget.getBoundingClientRect(),r=row.getBoundingClientRect();
        if(r.bottom<=box.top+4||r.top>=box.bottom-4)setSide('');
      }}>
        {!term&&history.length>0&&<section className="insert-recent"><small>最近使用</small><div>{history.map(item=><button type="button" key={item.name} onClick={()=>choose(item)}>{item.name}</button>)}</div></section>}
        {!term&&<section><small>基础</small><div className="insert-basic">{basics.map(item=><button type="button" key={item.name} title={toolTitle(item.name)} aria-label={item.name} onClick={()=>choose(item)}>{isHeading(item.name)?'H'+item.name.slice(-1):<item.icon size={15}/>}</button>)}</div></section>}
        {sections.map(([label,items])=>{
          const result=items.filter(matches);
          return result.length>0&&<section key={label}><small>{label}</small>{result.map(item=>{
            const idx=inlineMode?flatRows.indexOf(item):-1;
            const isHighlighted=inlineMode&&highlightedItem===item;
            return item.side?
              <SideRow key={item.name} item={item} active={side===item.name} highlighted={isHighlighted} setActive={setSide} onHover={()=>{if(idx>=0)setSelectedIndex(idx)}} onSelect={choose}>{flyout(item.name)}</SideRow>:
              <button type="button" key={item.name} className="action" aria-label={item.name} disabled={item.disabled} data-active={isHighlighted||undefined}
                onPointerEnter={()=>{setSide('');if(idx>=0)setSelectedIndex(idx)}} onClick={()=>choose(item)}><item.icon size={16}/>{item.name}{item.alias&&<span className="insert-alias">/{term||item.alias}</span>}</button>;
          })}</section>;
        })}
        {term&&!all.some(matches)&&<p className="insert-empty">没有匹配的插入项</p>}
      </div>}
      {['表情','特殊符号'].includes(panel)&&<div className="symbol-picker">{(panel==='表情'?emoji:symbols).map(s=><button type="button" key={s} onClick={()=>finish(panel,()=>run().insertContent({type:'text',text:s}).run())}>{s}</button>)}</div>}
      {panel==='公式'&&<form className="insert-options" onSubmit={e=>{e.preventDefault();try{formulaML(latex);finish(panel,()=>run().insertContent({type:'formula',attrs:{latex}}).run())}catch{setError('请检查 LaTeX 公式的语法')}}}><label>LaTeX 公式<input autoFocus required maxLength={2000} value={latex} onChange={e=>setLatex(e.target.value)}/></label>{error&&<small role="alert">{error}</small>}<button className="insert-confirm">插入公式</button></form>}
      {showTemplates&&panel==='模板内容'&&[['meeting','会议纪要'],['brief','项目简报']].map(([key,label])=><button type="button" className="action" key={key} onClick={()=>insertTemplate(key,label)}>{label}</button>)}
      {panel==='工作台文件'&&<WorkspaceFiles ui={ui} workspace={workspace} onPick={file=>fileLink('文件',file)}/>}
    </>;
  }

  return <>
    <Popup open={toolbarOpen} onOpenChange={resetToolbar} onEscapeKeyDown={()=>editor.commands.focus()} className="word-popover rich-insert" trigger={<button disabled={!enabled} aria-label="插入" title={toolTitle("空行插入")} onMouseDown={e=>e.preventDefault()}><CirclePlus size={16}/>插入</button>}>
      <div onKeyDown={keys}>{renderContent(false)}</div>
    </Popup>
    {activeSlash&&slashPos&&createPortal(
      <div
        ref={slashMenuRef}
        className="popover word-popover rich-insert rich-slash-menu"
        data-state="open"
        role="listbox"
        aria-label="快速插入"
        style={{
          position:'fixed',
          left:slashPos.left+'px',
          ...(slashPos.top!=null?{top:slashPos.top+'px'}:{bottom:slashPos.bottom+'px'}),
        }}
        onMouseDown={e=>{if(!e.target.closest('input, textarea'))e.preventDefault()}}
      >
        {renderContent(true)}
      </div>,
      document.body,
    )}
    <input type="file" ref={fileInput} multiple={!!uploadAttachment} hidden onChange={async e=>{
      const files=Array.from(e.target.files);
      e.target.value='';
      if(!files.length)return;
      closeAll(false);
      if(uploadAttachment){
        insertFiles(editor,workspace,files,'attachments');
        remember('文件');
        return;
      }
      try{
        const file=files[0];
        const key=await upload(file,file.name);
        if(!editor.isDestroyed)fileLink('文件',{key,name:file.name,size:file.size});
      }catch(err){notify(err.message)}
    }}/>
  </>;
}
