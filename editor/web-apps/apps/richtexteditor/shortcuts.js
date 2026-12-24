import {duplicateBlock, moveBlockByStep, resolveBlockFromSelection} from './block-ops';

// Mod follows ProseMirror's platform convention. The built-in bindings stay in
// their extensions; only commands missing from those extensions run below.
const mac = /Mac|iPhone|iPad|iPod/.test(globalThis.navigator?.platform || '');
export const groups = {
  '常用操作': {
    '查找': 'Mod+F', '查找替换': mac ? 'Mod+Alt+F' : 'Mod+H', '链接': 'Mod+K',
    '保存': 'Mod+S', '撤销': 'Mod+Z', '重做': ['Mod+Shift+Z', 'Mod+Y'],
    '快捷键': 'Mod+/', '关闭面板': 'Esc',
    '查找下一项': 'Enter', '查找上一项': 'Shift+Enter',
  },
  '文字格式': {
    '加粗': 'Mod+B', '斜体': 'Mod+I', '下划线': 'Mod+U', '删除线': ['Mod+Shift+X', 'Mod+Shift+S'],
    '高亮': 'Mod+Shift+H', '上标': 'Mod+.', '下标': 'Mod+,', '增大字号': 'Mod+Shift+>',
    '减小字号': 'Mod+Shift+<', '清除格式': 'Mod+\\', '行内代码': 'Mod+E',
  },
  '段落排版': {
    '正文': 'Mod+Alt+0', '标题 1–6': 'Mod+Alt+1–6', '左对齐': 'Mod+Shift+L',
    '居中': 'Mod+Shift+E', '右对齐': 'Mod+Shift+R', '两端对齐': 'Mod+Shift+J',
    '增加缩进': 'Tab', '减少缩进': 'Shift+Tab', '段内换行': 'Shift+Enter',
  },
  '列表与内容': {
    '编号列表': 'Mod+Shift+7', '项目符号': 'Mod+Shift+8', '待办清单': 'Mod+Shift+9',
    '引用': 'Mod+Shift+B', '代码块': 'Mod+Alt+C', '空行插入': '/',
    '上移块': 'Mod+Shift+↑', '下移块': 'Mod+Shift+↓', '复制当前块': 'Mod+D',
    '下一单元格': 'Tab', '上一单元格': 'Shift+Tab', '代码块缩进': 'Tab',
  },
};
const bindings = Object.assign({}, ...Object.values(groups));
export function keyLabels(label) {
  const binding = bindings[label] || (/^标题 [1-6]$/.test(label) && 'Mod+Alt+' + label.at(-1));
  if (!binding) return [];
  const symbols = mac ? {Mod:'⌘', Shift:'⇧', Alt:'⌥'} : {Mod:'Ctrl'};
  return [binding].flat().map(chord => chord.split('+').map(key => symbols[key] || key).join(mac ? '' : '+'));
}
export function toolTitle(label) {
  return [label, ...keyLabels(label)].join('  ');
}
export function composing(e) {
  return e.isComposing || e.keyCode === 229 || e.key === 'Process';
}

const punctuation = {Period:'.', Comma:',', Slash:'/', Backslash:'\\', ArrowUp:'↑', ArrowDown:'↓'};
function chord(e) {
  if (composing(e)) return '';
  if (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') return bindings.保存;
  if (mac ? e.ctrlKey : e.metaKey) return '';
  let key = punctuation[e.code] || e.key;
  if (mac && e.altKey && e.code === 'KeyF') key = 'F';
  if (key.length === 1) key = key.toUpperCase();
  if (e.shiftKey && key === '.') key = '>';
  if (e.shiftKey && key === ',') key = '<';
  return [(mac ? e.metaKey : e.ctrlKey) && 'Mod', e.altKey && 'Alt', e.shiftKey && 'Shift', key].filter(Boolean).join('+');
}

export const fontSizes = [9,10,11,12,14,16,18,20,24,28,32,36,48];
export function fontSize(editor) {
  return parseFloat(editor.getAttributes('textStyle').fontSize) || Number(editor.state.doc.attrs.baseFontSize) || 11;
}
export function clearFormat(editor) {
  editor.chain().focus().unsetAllMarks().clearNodes()
    .resetAttributes('paragraph',['indent','firstLine','rightIndent','spaceBefore','spaceAfter','spacing','textAlign']).run();
}
export function indent(editor, step) {
  const item = editor.isActive('taskItem') ? 'taskItem' : 'listItem';
  if (editor.isActive(item)) return editor.commands[step > 0 ? 'sinkListItem' : 'liftListItem'](item);
  const {tr, selection, doc} = editor.state;
  doc.nodesBetween(selection.from, selection.to, (node,pos) => {
    if (!['paragraph','heading'].includes(node.type.name)) return;
    const value = Math.max(0, Math.min(12, (node.attrs.indent || 0) + step));
    if (value !== node.attrs.indent) tr.setNodeMarkup(pos, null, {...node.attrs, indent:value});
  });
  if (tr.docChanged) editor.view.dispatch(tr.scrollIntoView());
}

export function editShortcut(editor, e, actions) {
  if (!editor.isEditable || editor.view.composing || composing(e)) return false;
  const key = chord(e);
  switch (key) {
    case bindings.保存:
      actions.save();
      break;
    case bindings.链接:
      actions.link();
      break;
    case bindings.删除线[0]:
    case bindings.删除线[1]:
      editor.commands.toggleStrike();
      break;
    case bindings.清除格式:
      clearFormat(editor);
      break;
    case bindings.上标:
    case bindings.下标:
      editor.commands.toggleMark(key === bindings.上标 ? 'sup' : 'sub');
      break;
    case bindings.增大字号:
    case bindings.减小字号: {
      const current = fontSize(editor);
      const size = key === bindings.增大字号 ? fontSizes.find(n => n > current) : fontSizes.findLast(n => n < current);
      if (size) editor.commands.setFontSize(size + 'pt');
      break;
    }
    case bindings.增加缩进:
    case bindings.减少缩进: {
      const {parent} = editor.state.selection.$from;
      // Leave cell navigation and code indentation to their own keymaps.
      if (editor.isActive('table') || !['paragraph','heading','doc'].includes(parent.type.name)) return false;
      indent(editor, e.shiftKey ? -1 : 1);
      break;
    }
    case bindings.上移块:
    case bindings.下移块: {
      const block = resolveBlockFromSelection(editor.state);
      if (block) {
        const tr = moveBlockByStep(editor.state, block.pos, key === bindings.上移块 ? -1 : 1);
        if (tr) editor.view.dispatch(tr);
      }
      break;
    }
    case bindings.复制当前块: {
      const block = resolveBlockFromSelection(editor.state);
      if (block) {
        const tr = duplicateBlock(editor.state, block.pos);
        if (tr) editor.view.dispatch(tr);
      }
      break;
    }
    case bindings.空行插入: {
      const {parent} = editor.state.selection.$from;
      if (!actions?.insert || parent.type.spec.code || parent.content.size || e.key !== '/') return false;
      actions.insert();
      break;
    }
    default: return false;
  }
  return true;
}

export function panelShortcut(e) {
  const key = chord(e);
  if (key === bindings.查找) return 'find';
  if (key === bindings.查找替换) return 'replace';
  if (key === bindings.快捷键) return 'help';
}
