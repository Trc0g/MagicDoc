import React, {useEffect, useRef, useState} from 'react';
import {PaintRoller, Eraser, IndentIncrease, IndentDecrease, ListChecks, ListCollapse, Undo2, Redo2, Bold, Italic, Underline, Strikethrough, Superscript, Subscript, List, ListOrdered, AlignLeft, AlignCenter, AlignRight, AlignJustify, Link, Highlighter, Baseline, ChevronDown, Check} from 'lucide-react';
import {DocumentMenu} from './document-menu';
import {InsertMenu} from './insert-menu';
import {bulletStyles,numberStyles} from './blocks';

function ToolbarMenu({Popup, label, caption, icon: Icon, children, disabled, columns=1, field}) {
  const trigger=useRef(null),pointer=useRef(false),escape=useRef(false);
  const [open,setOpen]=useState(false);
  function navigate(event){
    const items=Array.from(event.currentTarget.querySelectorAll('button:not(:disabled)'));
    const current=items.indexOf(document.activeElement);
    const step={ArrowDown:columns,ArrowUp:-columns,...(columns>1?{ArrowLeft:-1,ArrowRight:1}:{})}[event.key];
    let next;
    if(event.key==='Home')next=0;
    else if(event.key==='End')next=items.length-1;
    else if(step!==undefined)next=current<0?(step>0?0:items.length-1):(current+step+items.length)%items.length;
    else return;
    event.preventDefault();items[next]?.focus();
  }
  const hasCaption=caption!==undefined&&caption!==null;
  return <Popup open={open} onOpenChange={setOpen} sideOffset={5} className="word-popover rich-dropdown"
    onKeyDown={navigate} onEscapeKeyDown={()=>{escape.current=true}}
    onCloseAutoFocus={e=>{e.preventDefault();if(escape.current){escape.current=false;trigger.current?.focus()}}}
    onOpenAutoFocus={e=>{
      e.preventDefault();const panel=e.currentTarget;
      const target=pointer.current?panel:(panel.querySelector('[data-selected=true]')||panel.querySelector('button:not(:disabled)'));
      target?.focus({preventScroll:true});
    }}
    trigger={<button ref={trigger} data-toolbar-field={field} onPointerDown={()=>{pointer.current=true}} onKeyDown={e=>{
      pointer.current=false;if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();setOpen(true)}
    }} disabled={disabled} aria-label={label} title={hasCaption?`${label}：${caption}`:label} onMouseDown={e=>e.preventDefault()}>
    {Icon && <Icon size={16}/>}{hasCaption && <span className="rich-menu-caption">{caption}</span>}<ChevronDown size={12}/>
  </button>}>{children}</Popup>;
}
function Choice({Action, label, checked, select, style}) {
  return <Action selected={checked} onClick={select}><span style={style}>{label}</span>{checked && <Check size={14}/>}</Action>;
}
function normalizeColor(value){
  if(!value)return '';
  const rgb=/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(value);
  return rgb?'#'+rgb.slice(1).map(n=>Number(n).toString(16).padStart(2,'0')).join(''):value.toLowerCase();
}
function ink(hex){
  const [r,g,b]=hex.slice(1).match(/../g).map(v=>parseInt(v,16));
  return r*.299+g*.587+b*.114>150?'#202124':'#fff';
}
const formatMarks=['bold','italic','underline','strike','sup','sub','highlight','textStyle','code'];
const palette = ['#17181c','#73777f','#d14a40','#d4851a','#31834a','#2771da','#8051be'];
palette.push('#ffffff','#eeeeee','#d8d8d8','#bdbdbd','#999999','#646464','#333333','#f6caca','#fbe0ba','#fff3b0','#cce7c7','#c9e8ef','#ccddfa','#dfd0f2','#a82025','#a34c0c','#8d7413','#21633c','#176581','#174a95','#633981');
const backgrounds = ['#fff19d','#ffcfc8','#d9eacb','#c9e6ff','#ebdbfb','#ffffff','#dddddd','#ffe17d','#ffaaa2','#b1dc96','#91c4ed','#c7aff1','#f4d2e8','#f0f2f5'];
const alignments = [['left','左对齐',AlignLeft],['center','居中',AlignCenter],['right','右对齐',AlignRight],['justify','两端对齐',AlignJustify]];

export function RichToolbar({editor, notify, enabled, actions, insertOpen, setInsertOpen, ui, workspace}) {
  const {Popup, Action, Tool} = ui;
  const image = useRef(null), [linkOpen,setLinkOpen] = useState(false),[href,setHref] = useState(''),[error,setError] = useState('');
  const lastColor=useRef({'文字颜色':'#17181c','高亮颜色':'#fff19d'});
  const run = () => editor.chain().focus();
  const level = editor.getAttributes('heading').level || 0;
  const style = editor.getAttributes('textStyle');
  const currentAlign = alignments.find(([key])=>editor.isActive({textAlign:key})) || alignments[0];
  const currentSize = parseFloat(style.fontSize) || editor.state.doc.attrs.baseFontSize || 11;
  const disabled = !enabled;
  const [brush,setBrush]=useState(null);
  useEffect(()=>{
    if(!brush||!enabled)return;
    const dom=editor.view.dom;
    function apply(){
      const selection=dom.ownerDocument.getSelection();
      if(!selection?.rangeCount||selection.isCollapsed||!dom.contains(selection.anchorNode)||!dom.contains(selection.focusNode))return;
      const range=selection.getRangeAt(0);
      const from=editor.view.posAtDOM(range.startContainer,range.startOffset);
      const to=editor.view.posAtDOM(range.endContainer,range.endOffset);
      if(from===brush.from&&to===brush.to)return;
      const command=run().setTextSelection({from,to});
      for(const mark of formatMarks)command.unsetMark(mark);
      for(const mark of brush.marks)command.setMark(mark.type.name,mark.attrs);
      command.run();
      if(!brush.sticky)setBrush(null);
    }
    function keyboard(e){if(e.key==='Escape')setBrush(null);else if(e.shiftKey)apply()}
    dom.classList.add('format-brush');dom.addEventListener('mouseup',apply);dom.addEventListener('keyup',keyboard);
    return ()=>{dom.classList.remove('format-brush');dom.removeEventListener('mouseup',apply);dom.removeEventListener('keyup',keyboard)};
  },[editor,brush,enabled]);
  function captureBrush(sticky=false){
    const {selection,storedMarks}=editor.state;
    const marks=selection.empty?(storedMarks??selection.$from.marks()):(selection.$from.nodeAfter?.marks??[]);
    return {from:selection.from,to:selection.to,sticky,marks:marks.filter(mark=>formatMarks.includes(mark.type.name))};
  }
  function startBrush(e){
    if(e.detail>=2){
      setBrush(prev=>prev?{...prev,sticky:true}:captureBrush(true));
      return;
    }
    setBrush(brush?null:captureBrush(false));
  }
  function applyParagraph(change){
    run().command(({tr,state})=>{
      const {from,to}=tr.selection;
      state.doc.nodesBetween(from,to,(node,pos)=>{
        if(node.type.name==='paragraph'||node.type.name==='heading')tr.setNodeMarkup(pos,null,{...node.attrs,...change(node.attrs)});
      });
      return true;
    }).run();
  }
  const paragraph=editor.isActive('heading')?editor.getAttributes('heading'):editor.getAttributes('paragraph');
  function indent(step){
    const item=editor.isActive('taskItem')?'taskItem':'listItem';
    if(editor.isActive(item))return run()[step>0?'sinkListItem':'liftListItem'](item).run();
    applyParagraph(attrs=>({indent:Math.max(0,Math.min(12,(attrs.indent||0)+step))}));
  }
  function listChoices(ordered){
    const type=ordered?'orderedList':'bulletList',attr=ordered?'type':'marker',styles=ordered?numberStyles:bulletStyles;
    return <ToolbarMenu Popup={Popup} label={ordered?'编号样式':'项目符号样式'} disabled={disabled}>{styles.map(([value,label,symbol])=><Choice Action={Action} key={value} label={symbol+'　'+label}
      checked={editor.isActive(type)&&(editor.getAttributes(type)[attr]||styles[0][0])===value} select={()=>{
        const cmd=run();if(!editor.isActive(type))cmd[ordered?'toggleOrderedList':'toggleBulletList']();
        cmd.updateAttributes(type,{[attr]:value}).run();
      }}/>)}</ToolbarMenu>;
  }
  function toggle(label, icon, mark, command) {
    return <Tool label={label} icon={icon} disabled={disabled} active={editor.isActive(mark)} aria-pressed={editor.isActive(mark)} onClick={()=>run()[command]().run()}/>;
  }
  return <div className="rich-toolbar" role="toolbar" aria-label="正文格式">
    <DocumentMenu editor={editor} enabled={enabled} actions={actions}/>
    <InsertMenu notify={notify} editor={editor} enabled={enabled} open={insertOpen} setOpen={setInsertOpen} ui={ui} workspace={workspace} pickImage={()=>image.current.click()}
      openLink={()=>{setHref(editor.getAttributes('link').href||'');setError('');setLinkOpen(true)}}/>
    <i/><Tool label="撤销" icon={Undo2} disabled={disabled || !editor.can().undo()} onClick={()=>run().undo().run()}/>
    <Tool label="重做" icon={Redo2} disabled={disabled || !editor.can().redo()} onClick={()=>run().redo().run()}/>
    <Tool label="格式刷（双击连续使用）" icon={PaintRoller} active={!!brush} disabled={disabled} onClick={startBrush}/>
    <Tool label="清除格式" icon={Eraser} disabled={disabled} onClick={()=>run().unsetAllMarks().clearNodes().resetAttributes('paragraph',['indent','firstLine','rightIndent','spaceBefore','spaceAfter','spacing','textAlign']).run()}/><i/>
    <ToolbarMenu Popup={Popup} field="font" label="字体" caption={style.fontFamily || '默认'} disabled={disabled}>{['默认','宋体','黑体','微软雅黑','Arial','Times New Roman'].map(f=><Choice Action={Action} key={f} label={f} style={{fontFamily:f}} checked={(style.fontFamily || '默认')===f} select={()=>f==='默认'?run().unsetFontFamily().run():run().setFontFamily(f).run()}/>)}</ToolbarMenu>
    <ToolbarMenu Popup={Popup} field="heading" label="段落样式" caption={level?'标题 '+level:'正文'} disabled={disabled}>{Array.from({length:7},(_,i)=><Choice Action={Action} key={i} label={i?'标题 '+i:'正文'} checked={level===i} style={i?{fontSize:22-i,fontWeight:600}:undefined} select={()=>i?run().setHeading({level:i}).run():run().setParagraph().run()}/>)}</ToolbarMenu>
    <ToolbarMenu Popup={Popup} field="size" label="字号" caption={currentSize} disabled={disabled}>{[9,10,11,12,14,16,18,20,24,28,32,36,48].map(n=><Choice Action={Action} key={n} label={n} checked={n===currentSize} select={()=>run().setFontSize(n+'pt').run()}/>)}</ToolbarMenu><i/>
    {toggle('加粗',Bold,'bold','toggleBold')}{toggle('斜体',Italic,'italic','toggleItalic')}{toggle('下划线',Underline,'underline','toggleUnderline')}{toggle('删除线',Strikethrough,'strike','toggleStrike')}
    <Tool label="上标" icon={Superscript} disabled={disabled} active={editor.isActive('sup')} aria-pressed={editor.isActive('sup')} onClick={()=>run().toggleMark('sup').run()}/>
    <Tool label="下标" icon={Subscript} disabled={disabled} active={editor.isActive('sub')} aria-pressed={editor.isActive('sub')} onClick={()=>run().toggleMark('sub').run()}/>
    {[[false,'文字颜色',Baseline,palette],[true,'高亮颜色',Highlighter,backgrounds]].map(([bg,label,Icon,colors])=>{
      const current=bg?(editor.getAttributes('highlight').color||style.backgroundColor):style.color;
      const active=normalizeColor(current);
      const paint=color=>bg?run().unsetBackgroundColor().setHighlight({color}).run():run().setColor(color).run();
      return <div key={label} className="rich-paint">
        <button aria-label={'应用'+label} title={'应用'+label} disabled={disabled} onMouseDown={e=>e.preventDefault()} onClick={()=>paint(lastColor.current[label])}><Icon size={16}/><span style={{background:lastColor.current[label]}}/></button>
        <ToolbarMenu Popup={Popup} label={label} disabled={disabled} columns={7}><div className="rich-colors">{colors.map(c=><Action key={c} selected={active===c} onClick={()=>{lastColor.current[label]=c;paint(c)}}>
          <span title={c} aria-label={c} style={{background:c}}>{active===c&&<Check size={13} color={ink(c)}/>}</span></Action>)}</div>
          <Action onClick={()=>bg?run().unsetBackgroundColor().unsetHighlight().run():run().unsetColor().run()}>恢复默认</Action>
        </ToolbarMenu>
      </div>;
    })}<i/>
    {toggle('项目符号',List,'bulletList','toggleBulletList')}{listChoices(false)}{toggle('编号列表',ListOrdered,'orderedList','toggleOrderedList')}{listChoices(true)}{toggle('待办清单',ListChecks,'taskList','toggleTaskList')}
    <ToolbarMenu Popup={Popup} label="段落对齐" icon={currentAlign[2]} disabled={disabled}>{alignments.map(([key,label])=><Choice Action={Action} key={key} label={label} checked={key===currentAlign[0]} select={()=>run().setTextAlign(key).run()}/>)}</ToolbarMenu>
    <ToolbarMenu Popup={Popup} label="行距" icon={ListCollapse} disabled={disabled}>{[1,1.15,1.5,1.75,2,2.5,3].map(n=><Choice Action={Action} key={n} label={n+' 倍'} checked={Number(paragraph.spacing||1.75)===n} select={()=>applyParagraph(()=>({spacing:String(n)}))}/>)}</ToolbarMenu>
    <Tool label="减少缩进" icon={IndentDecrease} disabled={disabled} onClick={()=>indent(-1)}/><Tool label="增加缩进" icon={IndentIncrease} disabled={disabled} onClick={()=>indent(1)}/>
    <Popup open={linkOpen} onOpenChange={open=>{setLinkOpen(open);setHref(editor.getAttributes('link').href || '');setError('')}} className="word-popover rich-dropdown" trigger={<button disabled={disabled} aria-label="链接" onMouseDown={e=>e.preventDefault()}><Link size={16}/></button>}>
      <form className="rich-link" onSubmit={e=>{e.preventDefault();const url=href.trim();if(!/^(https?:\/\/|mailto:)/i.test(url)){setError('请输入 http、https 或邮件链接');return}const cmd=run().extendMarkRange('link');if(editor.state.selection.empty && !editor.isActive('link'))cmd.insertContent({type:'text',text:url,marks:[{type:'link',attrs:{href:url}}]});else cmd.setLink({href:url});cmd.run();setLinkOpen(false)}}>
        <input aria-label="链接地址" placeholder="https://" value={href} onChange={e=>setHref(e.target.value)}/><button>确定</button>{error && <small>{error}</small>}
      </form>{editor.isActive('link')&&<Action onClick={()=>run().extendMarkRange('link').unsetLink().run()}>移除链接</Action>}
    </Popup>
    <input ref={image} type="file" hidden accept="image/png,image/jpeg,image/gif,image/bmp" onChange={async e=>{
      const file=e.target.files?.[0];
      e.target.value='';
      if(!file)return;
      try{
        const {href}=await workspace.uploadImage(file);
        if(!editor.isDestroyed && editor.isEditable)run().setImage({src:href,alt:file.name}).run();
      }catch(err){notify(err.message)}
    }}/>
  </div>;
}
