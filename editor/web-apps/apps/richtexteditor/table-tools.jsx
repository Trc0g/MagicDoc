import React, {useEffect, useLayoutEffect, useState} from 'react';
import {ArrowLeftRight, Check, ChevronDown, Columns3, GripVertical, Merge, Minus, Plus, Rows3, Split, Table2, Trash2} from 'lucide-react';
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
  const [openMenu, setOpenMenu] = useState(null);
  const [toolsFocused, setToolsFocused] = useState(false);
  const [box, setBox] = useState(null);
  const current = selectedCell(editor);
  const focused = editor.isFocused || toolsFocused || !!openMenu;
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

  useEffect(() => { setOpenMenu(null); }, [table]);

  useLayoutEffect(() => {
    if (!table) return;
    const host = canvas.current.parentElement;
    function measure() {
      const bounds = table.getBoundingClientRect(), origin = host.getBoundingClientRect();
      const rowRect = cell.parentElement.getBoundingClientRect();
      setBox({
        left: bounds.left - origin.left,
        top: bounds.top - origin.top,
        width: bounds.width,
        height: bounds.height,
        rowTop: rowRect.top - bounds.top,
        rowHeight: rowRect.height,
        rows: Array.from(table.rows, row => row.getBoundingClientRect().height),
        cols: Array.from(table.querySelectorAll(':scope > colgroup > col'), col => col.getBoundingClientRect().width),
      });
    }
    const observer = new ResizeObserver(measure);
    for (const el of [host, table, ...table.rows, ...table.querySelectorAll(':scope > colgroup > col')]) observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, [table, cell, canvas, table?.rows.length, table?.querySelector('colgroup')?.childElementCount]);

  useEffect(() => {
    if (!openMenu) return;
    const dismiss = event => {
      if (!event.target.closest('.table-menu-host')) setOpenMenu(null);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [openMenu]);

  if (!table || !box || !editor.isEditable) return null;
  const start = editor.view.posAtDOM(table.tBodies[0], 0);
  const node = editor.state.doc.nodeAt(start - 1);
  if (node?.type.name !== 'table') return null;
  const map = TableMap.get(node);
  const header = offset => node.nodeAt(offset)?.type.name === 'tableHeader';
  const headerRow = map.map.slice(0, map.width).every(header);
  const headerCol = Array.from({length: map.height}, (_, i) => map.map[i * map.width]).every(header);
  const fluid = !Array.from({length: node.firstChild.childCount}, (_, i) => node.firstChild.child(i)).some(c => c.attrs.colwidth?.some(Boolean));
  const canDeleteRow = map.height > 1 && editor.can().deleteRow();
  const canDeleteCol = map.width > 1 && editor.can().deleteColumn();
  const canMerge = editor.can().mergeCells();
  const canSplit = editor.can().splitCell();

  function atCell(target = cell) {
    return editor.chain().focus().setTextSelection(editor.view.posAtDOM(target, 0) + 1);
  }
  function selectRange(first, last) {
    editor.chain().focus().setCellSelection({anchorCell: start + map.map[first], headCell: start + map.map[last]}).run();
  }
  function runTable(cmd, {useSelection = false, clearHover = false} = {}) {
    const chain = useSelection && editor.state.selection.$anchorCell ? editor.chain().focus() : atCell();
    chain[cmd]().run();
    setOpenMenu(null);
    if (clearHover) setHover(null);
  }
  function toggleMenu(next) {
    setOpenMenu(prev => (prev?.type === next.type && prev?.index === next.index ? null : next));
  }

  const rowOffsets = [];
  let accY = 0;
  for (const h of box.rows) { rowOffsets.push(accY); accY += h; }
  const colOffsets = [];
  let accX = 0;
  for (const w of box.cols) { colOffsets.push(accX); accX += w; }

  const pos = {left: box.left, top: box.top, width: box.width, height: box.height};
  const rowOpsTop = box.rowTop + Math.max(0, Math.round((box.rowHeight - 24) / 2));

  return (
    <div
      className="rich-table-tools"
      style={pos}
      onFocus={() => setToolsFocused(true)}
      onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setToolsFocused(false); }}
      onMouseDown={e => e.preventDefault()}
      onKeyDown={e => { if (e.key === 'Escape') { setOpenMenu(null); editor.view.focus(); } }}
    >
      <div className="table-grip-wrap table-menu-host">
        <button
          className="table-grip"
          aria-label="表格操作"
          title="选择整张表格"
          aria-expanded={openMenu?.type === 'table'}
          onClick={() => {
            selectRange(0, map.map.length - 1);
            toggleMenu({type: 'table'});
          }}
        >
          <Table2 />
          <GripVertical size={10} />
        </button>
        {openMenu?.type === 'table' && (
          <div className="table-popover-menu table-grip-menu">
            <button onClick={() => { setWidths(editor, start, node, 0); setOpenMenu(null); }}>
              <ArrowLeftRight />自适应页宽
            </button>
            <button onClick={() => { setWidths(editor, start, node, Math.max(25, Math.floor(table.clientWidth / map.width))); setOpenMenu(null); }}>
              <Columns3 />均分列宽
            </button>
            <hr className="table-menu-sep" />
            <button className="is-danger" onClick={() => runTable('deleteTable', {clearHover: true})}>
              <Trash2 />删除表格
            </button>
          </div>
        )}
      </div>

      <div className="table-row-ops" style={{top: rowOpsTop}}>
        <button
          className="table-row-op"
          aria-label="在下方插入行"
          title="在下方插入行"
          onClick={() => runTable('addRowAfter')}
        >
          <Plus />
        </button>
        <button
          className="table-row-op table-row-del"
          aria-label="删除当前行"
          title={map.height > 1 ? '删除当前行' : '至少保留一行'}
          disabled={map.height <= 1}
          onClick={() => runTable('deleteRow', {clearHover: true})}
        >
          <Minus />
        </button>
      </div>

      {active && (
        <>
          <div className="table-column-rail table-menu-host">
            {box.cols.map((width, i) => (
              <button
                key={i}
                style={{width}}
                aria-label={'第 ' + (i + 1) + ' 列操作'}
                title={'第 ' + (i + 1) + ' 列操作'}
                aria-expanded={openMenu?.type === 'col' && openMenu.index === i}
                onClick={() => {
                  selectRange(i, (map.height - 1) * map.width + i);
                  toggleMenu({type: 'col', index: i});
                }}
              />
            ))}
            {openMenu?.type === 'col' && (
              <div className="table-popover-menu table-col-menu" style={{left: colOffsets[openMenu.index] ?? 0}}>
                <button onClick={() => runTable('addColumnBefore', {useSelection: true})}><Plus />在左侧插入列</button>
                <button onClick={() => runTable('addColumnAfter', {useSelection: true})}><Plus />在右侧插入列</button>
                <hr className="table-menu-sep" />
                <button className="is-danger" disabled={!canDeleteCol} onClick={() => runTable('deleteColumn', {useSelection: true, clearHover: true})}>
                  <Trash2 />删除当前列
                </button>
              </div>
            )}
          </div>

          <div className="table-row-rail table-menu-host">
            {box.rows.map((height, i) => (
              <button
                key={i}
                style={{height}}
                aria-label={'第 ' + (i + 1) + ' 行操作'}
                title={'第 ' + (i + 1) + ' 行操作'}
                aria-expanded={openMenu?.type === 'row' && openMenu.index === i}
                onClick={() => {
                  selectRange(i * map.width, (i + 1) * map.width - 1);
                  toggleMenu({type: 'row', index: i});
                }}
              />
            ))}
            {openMenu?.type === 'row' && (
              <div className="table-popover-menu table-row-menu" style={{top: rowOffsets[openMenu.index] ?? 0}}>
                <button onClick={() => runTable('addRowBefore', {useSelection: true})}><Plus />在上方插入行</button>
                <button onClick={() => runTable('addRowAfter', {useSelection: true})}><Plus />在下方插入行</button>
                <hr className="table-menu-sep" />
                <button className="is-danger" disabled={!canDeleteRow} onClick={() => runTable('deleteRow', {useSelection: true, clearHover: true})}>
                  <Trash2 />删除当前行
                </button>
              </div>
            )}
          </div>

          <div role="toolbar" aria-label="表格工具" className="table-float">
            <button aria-pressed={fluid} onClick={() => setWidths(editor, start, node, 0)}>
              <ArrowLeftRight />自适应页宽
            </button>
            <div className="table-header-options table-menu-host">
              <button
                aria-expanded={openMenu?.type === 'header'}
                onClick={() => toggleMenu({type: 'header'})}
              >
                <Table2 />标题行/列<ChevronDown size={11} />
              </button>
              {openMenu?.type === 'header' && (
                <div className="table-header-menu">
                  {[['标题行', headerRow, 'toggleHeaderRow'], ['标题列', headerCol, 'toggleHeaderColumn']].map(([label, on, cmd]) => (
                    <button key={cmd} aria-pressed={on} onClick={() => runTable(cmd)}>
                      {label}{on && <Check />}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button onClick={() => setWidths(editor, start, node, Math.max(25, Math.floor(table.clientWidth / map.width)))}>
              <Columns3 />均分列宽
            </button>
            <div className="table-header-options table-menu-host">
              <button
                aria-expanded={openMenu?.type === 'structure'}
                onClick={() => toggleMenu({type: 'structure'})}
              >
                <Rows3 />行/列<ChevronDown size={11} />
              </button>
              {openMenu?.type === 'structure' && (
                <div className="table-popover-menu table-struct-menu">
                  <button onClick={() => runTable('addRowBefore', {useSelection: true})}><Plus />在上方插入行</button>
                  <button onClick={() => runTable('addRowAfter', {useSelection: true})}><Plus />在下方插入行</button>
                  <button className="is-danger" disabled={!canDeleteRow} onClick={() => runTable('deleteRow', {useSelection: true, clearHover: true})}>
                    <Trash2 />删除当前行
                  </button>
                  <hr className="table-menu-sep" />
                  <button onClick={() => runTable('addColumnBefore', {useSelection: true})}><Plus />在左侧插入列</button>
                  <button onClick={() => runTable('addColumnAfter', {useSelection: true})}><Plus />在右侧插入列</button>
                  <button className="is-danger" disabled={!canDeleteCol} onClick={() => runTable('deleteColumn', {useSelection: true, clearHover: true})}>
                    <Trash2 />删除当前列
                  </button>
                  {(canMerge || canSplit) && (
                    <>
                      <hr className="table-menu-sep" />
                      {canMerge && <button onClick={() => runTable('mergeCells', {useSelection: true})}><Merge />合并单元格</button>}
                      {canSplit && <button onClick={() => runTable('splitCell', {useSelection: true})}><Split />拆分单元格</button>}
                    </>
                  )}
                </div>
              )}
            </div>
            <button
              className="table-float-danger"
              aria-label="删除表格"
              title="删除表格"
              onClick={() => runTable('deleteTable', {clearHover: true})}
            >
              <Trash2 />
            </button>
          </div>
        </>
      )}
    </div>
  );
}
