import React, {useEffect, useLayoutEffect, useState} from 'react';
import {ArrowLeftRight, Check, ChevronDown, Columns3, GripVertical, Plus, Table2} from 'lucide-react';
import {TableMap} from '@tiptap/pm/tables';

function selectedCell(editor) {
  const selection = editor.state.selection;
  if (selection.$anchorCell) return editor.view.nodeDOM(selection.$anchorCell.pos);
  const pos = selection.$from;
  for (let depth = pos.depth; depth > 0; depth--) {
    if (['cell', 'header_cell'].includes(pos.node(depth).type.spec.tableRole))
      return editor.view.nodeDOM(pos.before(depth));
  }
  return null;
}

function setWidths(editor, start, node, width) {
  const tr = editor.state.tr;
  const map = TableMap.get(node);
  for (const offset of new Set(map.map)) {
    const cell = node.nodeAt(offset);
    const colwidth = width ? Array(cell.attrs.colspan).fill(width) : null;
    tr.setNodeMarkup(start + offset, undefined, {...cell.attrs, colwidth});
  }
  editor.view.dispatch(tr);
  editor.view.focus();
}

export function TableTools({editor, canvas}) {
  const [hover, setHover] = useState(null);
  const [menu, setMenu] = useState(false);
  const [toolsFocused, setToolsFocused] = useState(false);
  const [box, setBox] = useState(null);
  const current = selectedCell(editor);
  const focused = editor.isFocused || toolsFocused;
  const cell = hover?.isConnected ? hover : (focused ? current : null);
  const table = cell?.closest('table');
  const active = !!current && current.closest('table') === table && focused;

  useLayoutEffect(() => {
    const area = canvas.current.parentElement;
    function move(event) {
      if (event.target.closest('.rich-table-tools')) return;
      setHover(event.target.closest('.tiptap td, .tiptap th'));
    }
    function leave() { setHover(null); }
    area.addEventListener('pointermove', move);
    area.addEventListener('pointerleave', leave);
    return () => {
      area.removeEventListener('pointermove', move);
      area.removeEventListener('pointerleave', leave);
    };
  }, [canvas]);
  useLayoutEffect(() => {
    setMenu(false);
    if (!table) return;
    const host = canvas.current.parentElement;
    function measure() {
      const bounds = table.getBoundingClientRect(), origin = host.getBoundingClientRect();
      setBox({left:bounds.left-origin.left, top:bounds.top-origin.top, width:bounds.width, height:bounds.height,
        rowTop:cell.parentElement.getBoundingClientRect().top-bounds.top,
        rows:Array.from(table.rows, row=>row.getBoundingClientRect().height),
        cols:Array.from(table.querySelectorAll(':scope > colgroup > col'), col=>col.getBoundingClientRect().width)});
    }
    const observer = new ResizeObserver(measure);
    for (const el of [host, table, ...table.rows, ...table.querySelectorAll(':scope > colgroup > col')]) observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, [table, cell, canvas, table?.rows.length, table?.querySelector('colgroup')?.childElementCount]);

  useEffect(() => {
    if (!menu) return;
    const dismiss = event => {
      if (!event.target.closest('.table-header-options')) setMenu(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [menu]);
  if (!table || !box || !editor.isEditable) return null;
  const start = editor.view.posAtDOM(table.tBodies[0], 0);
  const node = editor.state.doc.nodeAt(start - 1);
  if (node?.type.name !== 'table') return null;
  const map = TableMap.get(node);
  const header = offset => node.nodeAt(offset)?.type.name === 'tableHeader';
  const headerRow = map.map.slice(0,map.width).every(header);
  const headerCol = Array.from({length:map.height}, (_,i)=>map.map[i*map.width]).every(header);
  const fluid = !Array.from({length:node.firstChild.childCount}, (_,i)=>node.firstChild.child(i)).some(cell => cell.attrs.colwidth?.some(Boolean));
  function atCell() {
    return editor.chain().focus().setTextSelection(editor.view.posAtDOM(cell, 0) + 1);
  }
  function selectRange(first, last) {
    editor.chain().focus().setCellSelection({anchorCell:start+map.map[first],headCell:start+map.map[last]}).run();
  }
  const pos = {left:box.left,top:box.top,width:box.width,height:box.height};
  return <div className="rich-table-tools" style={pos} onFocus={()=>setToolsFocused(true)} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setToolsFocused(false)}}
    onMouseDown={e=>e.preventDefault()} onKeyDown={e=>{if(e.key==='Escape'){setMenu(false);editor.view.focus()}}}>
    <button className="table-grip" aria-label="选择整张表格" title="选择整张表格" onClick={()=>selectRange(0,map.map.length-1)}><Table2/><GripVertical size={10}/></button>
    <button className="table-add" style={{top:box.rowTop+8}} aria-label="在下方插入行" title="在下方插入行" onClick={()=>atCell().addRowAfter().run()}><Plus/></button>
    {active && <>
      <div className="table-column-rail">{box.cols.map((width,i)=><button key={i} style={{width}} aria-label={'选择第'+(i+1)+'列'} onClick={()=>selectRange(i,(map.height-1)*map.width+i)}/>)}</div>
      <div className="table-row-rail">{box.rows.map((height,i)=><button key={i} style={{height}} aria-label={'选择第'+(i+1)+'行'} onClick={()=>selectRange(i*map.width,(i+1)*map.width-1)}/>)}</div>
      <div role="toolbar" aria-label="表格工具" className="table-float">
        <button aria-pressed={fluid} onClick={()=>setWidths(editor,start,node,0)}><ArrowLeftRight/>自适应页宽</button>
        <div className="table-header-options">
          <button aria-expanded={menu} onClick={()=>setMenu(!menu)}><Table2/>标题行/列<ChevronDown size={11}/></button>
          {menu && <div className="table-header-menu">{[['标题行',headerRow,'toggleHeaderRow'],['标题列',headerCol,'toggleHeaderColumn']].map(([label,on,cmd])=><button key={cmd} aria-pressed={on} onClick={()=>{atCell()[cmd]().run();setMenu(false)}}>{label}{on&&<Check/>}</button>)}</div>}
        </div>
        <button onClick={()=>setWidths(editor,start,node,Math.max(25,Math.floor(table.clientWidth/map.width)))}><Columns3/>均分列宽</button>
      </div>
    </>}
  </div>;
}
