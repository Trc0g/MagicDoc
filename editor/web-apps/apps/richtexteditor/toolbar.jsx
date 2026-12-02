import React, {useRef, useState} from 'react';
import {Menu, CirclePlus, Undo2, Redo2, Bold, Italic, Underline, Strikethrough, List, ListOrdered, AlignLeft, AlignCenter, AlignRight, AlignJustify, Link, Highlighter, Baseline, ChevronDown, Check, Table2, ImagePlus, Minus, Download, FileInput} from 'lucide-react';
import {Popup, Action, Tool} from '../../../../studio/src/ui';

function Dropdown({label, caption, icon: Icon, children, disabled}) {
  return <Popup className="word-popover rich-dropdown" trigger={<button disabled={disabled} aria-label={label} title={label} onMouseDown={e=>e.preventDefault()}>
    {Icon && <Icon size={16}/>} {caption} <ChevronDown size={12}/>
  </button>}>{children}</Popup>;
}
function Choice({label, checked, select, style}) {
  return <Action onClick={select}><span style={style}>{label}</span>{checked && <Check size={14}/>}</Action>;
}
const palette = ['#17181c','#73777f','#d14a40','#d4851a','#31834a','#2771da','#8051be'];
const backgrounds = ['#fff19d','#ffcfc8','#d9eacb','#c9e6ff','#ebdbfb'];
const alignments = [['left','左对齐',AlignLeft],['center','居中',AlignCenter],['right','右对齐',AlignRight],['justify','两端对齐',AlignJustify]];

export function RichToolbar({editor, enabled, onImport, onExport, insertOpen, setInsertOpen}) {
  const image = useRef(null), [linkOpen,setLinkOpen] = useState(false),[href,setHref] = useState(''),[error,setError] = useState('');
  const run = () => editor.chain().focus();
  const level = editor.getAttributes('heading').level || 0;
  const style = editor.getAttributes('textStyle');
  const currentAlign = alignments.find(([key])=>editor.isActive({textAlign:key})) || alignments[0];
  const disabled = !enabled;
  function toggle(label, icon, mark, command) {
    return <Tool label={label} icon={icon} disabled={disabled} active={editor.isActive(mark)} aria-pressed={editor.isActive(mark)} onClick={()=>run()[command]().run()}/>;
  }
  return <div className="rich-toolbar" role="toolbar" aria-label="正文格式">
    <Dropdown label="文档菜单" caption="菜单" icon={Menu}><Action onClick={onImport}><FileInput/>导入 Word 为新文档</Action><Action onClick={onExport}><Download/>导出 Word (.docx)</Action></Dropdown>
    <Popup open={insertOpen} onOpenChange={setInsertOpen} className="word-popover rich-dropdown" trigger={<button disabled={disabled} aria-label="插入" onMouseDown={e=>e.preventDefault()}><CirclePlus size={16}/>插入</button>}>
      <Action onClick={()=>run().insertTable({rows:3,cols:3,withHeaderRow:true}).run()}><Table2/>表格</Action>
      <Action onClick={()=>image.current.click()}><ImagePlus/>图片</Action>
      <Action onClick={()=>run().setHorizontalRule().run()}><Minus/>分隔线</Action>
      {editor.isActive('table') && <><Action onClick={()=>run().addRowAfter().run()}>在下方插入行</Action><Action onClick={()=>run().addColumnAfter().run()}>在右侧插入列</Action><Action onClick={()=>run().deleteTable().run()}>删除表格</Action></>}
    </Popup>
    <i/><Tool label="撤销" icon={Undo2} disabled={disabled || !editor.can().undo()} onClick={()=>run().undo().run()}/>
    <Tool label="重做" icon={Redo2} disabled={disabled || !editor.can().redo()} onClick={()=>run().redo().run()}/><i/>
    <Dropdown label="字体" caption={style.fontFamily || '默认'} disabled={disabled}>{['默认','宋体','黑体','微软雅黑','Arial','Times New Roman'].map(f=><Choice key={f} label={f} style={{fontFamily:f}} checked={(style.fontFamily || '默认')===f} select={()=>f==='默认'?run().unsetFontFamily().run():run().setFontFamily(f).run()}/>)}</Dropdown>
    <Dropdown label="段落样式" caption={level?'标题 '+level:'正文'} disabled={disabled}>{Array.from({length:7},(_,i)=><Choice key={i} label={i?'标题 '+i:'正文'} checked={level===i} style={i?{fontSize:22-i,fontWeight:600}:undefined} select={()=>i?run().setHeading({level:i}).run():run().setParagraph().run()}/>)}</Dropdown>
    <Dropdown label="字号" caption={parseFloat(style.fontSize) || 11} disabled={disabled}>{[9,10,11,12,14,16,18,20,24,28,32,36,48].map(n=><Choice key={n} label={n} checked={n===(parseFloat(style.fontSize)||11)} select={()=>run().setFontSize(n+'pt').run()}/>)}</Dropdown><i/>
    {toggle('加粗',Bold,'bold','toggleBold')}{toggle('斜体',Italic,'italic','toggleItalic')}{toggle('下划线',Underline,'underline','toggleUnderline')}{toggle('删除线',Strikethrough,'strike','toggleStrike')}
    {[[false,'文字颜色',Baseline,palette],[true,'高亮颜色',Highlighter,backgrounds]].map(([bg,label,Icon,colors])=><Dropdown key={label} label={label} icon={Icon} disabled={disabled}>
      <div className="rich-colors">{colors.map(c=><Action key={c} onClick={()=>bg?run().unsetBackgroundColor().setHighlight({color:c}).run():run().setColor(c).run()}><span title={c} aria-label={c} style={{background:c}}/></Action>)}</div>
      <Action onClick={()=>bg?run().unsetBackgroundColor().unsetHighlight().run():run().unsetColor().run()}>恢复默认</Action>
    </Dropdown>)}<i/>
    {toggle('项目符号',List,'bulletList','toggleBulletList')}{toggle('编号列表',ListOrdered,'orderedList','toggleOrderedList')}
    <Dropdown label="段落对齐" icon={currentAlign[2]} disabled={disabled}>{alignments.map(([key,label])=><Choice key={key} label={label} checked={key===currentAlign[0]} select={()=>run().setTextAlign(key).run()}/>)}</Dropdown>
    <Popup open={linkOpen} onOpenChange={open=>{setLinkOpen(open);setHref(editor.getAttributes('link').href || '');setError('')}} className="word-popover rich-dropdown" trigger={<button disabled={disabled} aria-label="链接" onMouseDown={e=>e.preventDefault()}><Link size={16}/></button>}>
      <form className="rich-link" onSubmit={e=>{e.preventDefault();const url=href.trim();if(!/^(https?:\/\/|mailto:)/i.test(url)){setError('请输入 http、https 或邮件链接');return}const cmd=run().extendMarkRange('link');if(editor.state.selection.empty && !editor.isActive('link'))cmd.insertContent({type:'text',text:url,marks:[{type:'link',attrs:{href:url}}]});else cmd.setLink({href:url});cmd.run();setLinkOpen(false)}}>
        <input aria-label="链接地址" placeholder="https://" value={href} onChange={e=>setHref(e.target.value)}/><button>确定</button>{error && <small>{error}</small>}
      </form>{editor.isActive('link')&&<Action onClick={()=>run().extendMarkRange('link').unsetLink().run()}>移除链接</Action>}
    </Popup>
    <input ref={image} type="file" hidden accept="image/png,image/jpeg,image/gif,image/bmp" onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(!file)return;const reader=new FileReader();reader.onload=()=>run().setImage({src:reader.result,alt:file.name}).run();reader.readAsDataURL(file)}}/>
  </div>;
}
