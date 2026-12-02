import React,{useRef} from 'react';
import * as Menu from '@radix-ui/react-dropdown-menu';
import {Menu as MenuIcon,ChevronDown,ChevronRight,Check} from 'lucide-react';

function Branch({label,children,disabled}){
  return <Menu.Sub><Menu.SubTrigger className="document-menu-row" disabled={disabled}>{label}<ChevronRight size={13}/></Menu.SubTrigger>
    <Menu.Portal><Menu.SubContent className="document-command-menu" sideOffset={3} collisionPadding={8}>{children}</Menu.SubContent></Menu.Portal></Menu.Sub>;
}
function Item({children,action,disabled,selected}){
  return <Menu.Item className="document-menu-row" onSelect={action} disabled={disabled}>{children}{selected&&<Check className="command-check" size={14}/>}</Menu.Item>;
}
function Choices({label,choices,value,change}){
  return <Branch label={label}>{choices.map(([key,name])=><Item key={key} selected={value===key} action={()=>change(key)}>{name}</Item>)}</Branch>;
}
export const margins=[['narrow','窄'],['normal','标准'],['wide','宽']];
export const marginMm={narrow:13,normal:25.4,wide:32};
export const paperWidths=[['standard','标准'],['wide','宽版'],['full','适应窗口']];
export const backgrounds=[['#ffffff','白色'],['#f9f6ef','米白'],['#eff5ef','浅绿']];

export function DocumentMenu({editor,enabled,indent,applyParagraph,onImport,onExport,actions}){
  const trigger=useRef(null),escape=useRef(false);
  const run=()=>editor.chain().focus();
  const doc=editor.state.doc.attrs, para=editor.getAttributes(editor.isActive('heading')?'heading':'paragraph');
  function setDefault(key,value){
    if(editor.isEditable)editor.view.dispatch(editor.state.tr.setDocAttribute(key,value));
  }
  const v=actions.view;
  return <Menu.Root modal={false}><Menu.Trigger ref={trigger} className="document-menu-trigger" aria-label="文档菜单"><MenuIcon size={16}/>菜单<ChevronDown size={12}/></Menu.Trigger>
    <Menu.Portal><Menu.Content className="document-command-menu" align="start" sideOffset={6} collisionPadding={8} onEscapeKeyDown={()=>{escape.current=true}}
      onCloseAutoFocus={e=>{e.preventDefault();if(escape.current){escape.current=false;trigger.current?.focus()}}}>
      <Branch label="格式" disabled={!enabled}>
        <Branch label="文本">{[['bold','加粗','toggleBold'],['italic','斜体','toggleItalic'],['underline','下划线','toggleUnderline'],['strike','删除线','toggleStrike']].map(([mark,label,cmd])=><Item key={mark} selected={editor.isActive(mark)} action={()=>run()[cmd]().run()}>{label}</Item>)}
        {[['sup','上标'],['sub','下标']].map(([mark,label])=><Item key={mark} selected={editor.isActive(mark)} action={()=>run().toggleMark(mark).run()}>{label}</Item>)}
        <Menu.Separator/><Item action={()=>run().unsetAllMarks().run()}>清除文字格式</Item></Branch>
        <Choices label="水平对齐" choices={alignments} value={para.textAlign||'left'} change={a=>run().setTextAlign(a).run()}/>
        <Branch label="缩进"><Item action={()=>indent(1)}>增加缩进</Item><Item action={()=>indent(-1)}>减少缩进</Item></Branch>
        <Choices label="行距" choices={[1,1.15,1.5,1.75,2,2.5,3].map(n=>[n,n+' 倍'])} value={Number(para.spacing||1.75)} change={n=>applyParagraph(()=>({spacing:String(n)}))}/>
        <Choices label="全局字号" choices={[9,10,11,12,14,16,18].map(n=>[n,n+' 磅'])} value={doc.baseFontSize||11} change={n=>setDefault('baseFontSize',n)}/>
        <Choices label="段落间距" choices={[[0,'无间距'],[4,'紧凑'],[6,'标准'],[12,'宽松']]} value={doc.paragraphGap??6} change={n=>setDefault('paragraphGap',n)}/>
      </Branch>
      <Branch label="布局">
        <Branch label="页边距" disabled={!editor.isEditable}>{margins.map(([k,label])=><Item key={k} selected={(doc.paperMargin||'normal')===k} action={()=>setDefault('paperMargin',k)}>{label}</Item>)}</Branch>
        <Branch label="纸张方向" disabled={!editor.isEditable}>{[['portrait','纵向'],['landscape','横向']].map(([k,label])=><Item key={k} selected={(doc.orientation||'portrait')===k} action={()=>setDefault('orientation',k)}>{label}</Item>)}</Branch>
        <Choices label="页面宽度" choices={paperWidths} value={v.width} change={width=>actions.changeView({width})}/>
      </Branch>
      <Branch label="视图">
        <Item selected={v.title} action={()=>actions.changeView({title:!v.title})}>标题</Item>
        <Item selected={v.outline} action={()=>actions.changeView({outline:!v.outline})}>大纲</Item>
        <Menu.Separator/><Choices label="文档背景" choices={backgrounds} value={v.background} change={background=>actions.changeView({background})}/>
        <Item selected={!editor.isEditable} action={()=>actions.changeMode(editor.isEditable)}>阅读模式</Item>
      </Branch>
      <Branch label="工具">
        <Item action={actions.find}>查找正文</Item><Item action={actions.count}>字数统计</Item>
        <Menu.Separator/><Item action={()=>run().undo().run()} disabled={!enabled||!editor.can().undo()}>撤销</Item><Item action={()=>run().redo().run()} disabled={!enabled||!editor.can().redo()}>重做</Item>
      </Branch>
      <Menu.Separator/>
      <Branch label="文件"><Item action={onImport}>导入 Word 为新文档</Item><Item action={onExport}>导出 Word (.docx)</Item>
        <Item action={actions.copy}>保存为副本</Item><Item action={()=>window.print()}>打印</Item></Branch>
    </Menu.Content></Menu.Portal></Menu.Root>;
}
const alignments=[['left','左对齐'],['center','居中'],['right','右对齐'],['justify','两端对齐']];
