import React,{useRef,useState} from 'react';
import {CirclePlus,Search,ChevronLeft,ChevronRight,Table2,ImagePlus,Minus,Link,Quote,SquareCheck,Code2,CalendarDays,Sigma,ListTree,MessageSquareText,FileSymlink,Omega,Heading,List,ListOrdered,Rows3,Columns3,Merge,Split,Trash2} from 'lucide-react';
import {Popup} from '../../../../studio/src/ui';
import {formulaML} from './blocks';

const symbols=Array.from('©®™§°℃‰±×÷≈≠≤≥∞∑√πΩαβγ→←↑↓↔✓★');
export function InsertMenu({editor,enabled,open,setOpen,pickImage,openLink}){
  const [query,setQuery]=useState(''),[panel,setPanel]=useState(''),[size,setSize]=useState([3,3]);
  const [latex,setLatex]=useState(''),[error,setError]=useState(''),[date,setDate]=useState('');
  const search=useRef(null);
  const caret=useRef({getBoundingClientRect(){
    const pos=editor.view.coordsAtPos(editor.state.selection.from);
    return new DOMRect(pos.left,pos.top,1,pos.bottom-pos.top);
  }});
  function reset(value){setPanel('');setQuery('');setError('');setOpen(value)}
  const run=()=>editor.chain().focus();
  function perform(fn){if(!editor.isEditable)return;reset(false);fn()}
  function selectPanel(key){
    setPanel(key);setError('');
    if(key==='数学公式')setLatex(editor.getAttributes('formula').latex||'');
    if(key==='日期')setDate(new Date().toLocaleDateString('sv-SE'));
  }
  const groups=[
    ['常用',[
      ['表格',Table2],['图片',ImagePlus,pickImage],['链接',Link,openLink],['待办事项',SquareCheck,()=>run().toggleTaskList().run()],
      ['日期',CalendarDays],['特殊符号',Omega],
    ]],
    ['段落与列表',[
      ['标题',Heading],['项目符号列表',List,()=>run().toggleBulletList().run()],['编号列表',ListOrdered,()=>run().toggleOrderedList().run()],
      ['引用',Quote,()=>run().toggleBlockquote().run()],['高亮块',MessageSquareText,()=>run().toggleWrap('callout').run()],
      ['代码块',Code2,()=>run().toggleCodeBlock().run()],
    ]],
    ['文档元素',[
      ['数学公式',Sigma],['目录',ListTree,()=>run().insertContent({type:'contents'}).run()],
      ['分隔线',Minus,()=>run().setHorizontalRule().run()],['分页符',FileSymlink,()=>run().insertContent({type:'pageDivider'}).run()],
    ]],
  ];
  if(editor.isActive('table'))groups.push(['当前表格',[
    ['在下方插入行',Rows3,()=>run().addRowAfter().run()],['在右侧插入列',Columns3,()=>run().addColumnAfter().run()],
    ['合并单元格',Merge,()=>run().mergeCells().run(),!editor.can().mergeCells()],
    ['拆分单元格',Split,()=>run().splitCell().run(),!editor.can().splitCell()],
    ['删除行',Rows3,()=>run().deleteRow().run()],['删除列',Columns3,()=>run().deleteColumn().run()],['删除表格',Trash2,()=>run().deleteTable().run()],
  ]]);
  const visible=groups.map(([label,items])=>[label,items.filter(([name])=>name.includes(query.trim()))]).filter(([,items])=>items.length);
  const insertTable=(r,c)=>perform(()=>run().insertTable({rows:r,cols:c,withHeaderRow:true}).run());
  function keys(e){
    if(e.nativeEvent.isComposing||panel)return;
    const items=[...e.currentTarget.querySelectorAll('button:not(:disabled)')],i=items.indexOf(document.activeElement);
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();items[(i+(e.key==='ArrowDown'?1:-1)+items.length)%items.length]?.focus()}
    if(e.key==='Enter'&&document.activeElement===search.current){e.preventDefault();items[0]?.click()}
  }
  return <Popup open={!!open} anchorRef={open==='caret'?caret:undefined} onOpenChange={reset} className="word-popover rich-insert" trigger={<button disabled={!enabled} aria-label="插入" onMouseDown={e=>e.preventDefault()}><CirclePlus size={16}/>插入</button>}>
    <div onKeyDown={keys}>
    {panel?<button className="insert-back" onClick={()=>selectPanel('')}><ChevronLeft size={14}/>{panel}</button>:
    <label className="insert-search"><Search size={15}/><input ref={search} aria-label="搜索插入内容" placeholder="搜索插入内容" value={query} onChange={e=>setQuery(e.target.value)}/></label>}
    {!panel&&<div className="insert-items">{visible.map(([label,items])=><section key={label}><small>{label}</small>{items.map(([name,Icon,fn,disabled])=><button key={name} className="action" disabled={disabled} onClick={()=>fn?perform(fn):selectPanel(name)}><Icon size={16}/>{name}{!fn&&<ChevronRight className="insert-arrow" size={13}/>}</button>)}</section>)}{!visible.length&&<p>没有匹配的插入项</p>}</div>}
    {panel==='表格'&&<div className="insert-options"><small>{size[0]} 行 × {size[1]} 列</small><div className="table-picker">{Array.from({length:64},(_,i)=>{const r=(i>>3)+1,c=i%8+1;return <button key={i} aria-label={r+' 行 '+c+' 列'} data-on={r<=size[0]&&c<=size[1]} onFocus={()=>setSize([r,c])} onMouseEnter={()=>setSize([r,c])} onClick={()=>insertTable(r,c)}/>})}</div></div>}
    {panel==='标题'&&Array.from({length:6},(_,i)=><button key={i} className="action" onClick={()=>perform(()=>run().setHeading({level:i+1}).run())}>标题 {i+1}</button>)}
    {panel==='特殊符号'&&<div className="symbol-picker">{symbols.map(s=><button key={s} onClick={()=>perform(()=>run().insertContent({type:'text',text:s}).run())}>{s}</button>)}</div>}
    {panel==='日期'&&<form className="insert-options" onSubmit={e=>{e.preventDefault();perform(()=>run().insertContent({type:'text',text:date}).run())}}><input required type="date" aria-label="日期" value={date} onChange={e=>setDate(e.target.value)}/><button className="insert-confirm">插入日期</button></form>}
    {panel==='数学公式'&&<form className="insert-options" onSubmit={e=>{e.preventDefault();try{formulaML(latex);perform(()=>run().insertContent({type:'formula',attrs:{latex}}).run())}catch{setError('请检查 LaTeX 公式的语法')}}}><label>LaTeX 公式<input autoFocus required maxLength={2000} placeholder={'例如 x^2 + y^2 = z^2'} value={latex} onChange={e=>setLatex(e.target.value)}/></label>{error&&<small role="alert">{error}</small>}<button className="insert-confirm">插入公式</button></form>}
    </div>
  </Popup>;
}

