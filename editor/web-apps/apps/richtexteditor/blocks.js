import {Extension, Node, textblockTypeInputRule} from '@tiptap/core';
import {Plugin, PluginKey, TextSelection} from '@tiptap/pm/state';
import {Decoration, DecorationSet} from '@tiptap/pm/view';
import {refractor} from 'refractor';
import temml from 'temml';
import {BLOCK_ID_TYPES} from './block-ops';

export const CODE_LANGUAGES = [
  ['', '纯文本'],
  ['javascript', 'JavaScript'],
  ['typescript', 'TypeScript'],
  ['python', 'Python'],
  ['java', 'Java'],
  ['go', 'Go'],
  ['rust', 'Rust'],
  ['c', 'C'],
  ['cpp', 'C++'],
  ['sql', 'SQL'],
  ['bash', 'Bash / Shell'],
  ['json', 'JSON'],
  ['yaml', 'YAML'],
  ['markup', 'HTML / XML'],
  ['css', 'CSS'],
  ['markdown', 'Markdown'],
];

const codeHighlightKey = new PluginKey('richCodeHighlight');

function buildCodeDecorations(doc) {
  const decorations = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== 'codeBlock') return;
    const rawLang = (node.attrs.language || '').toLowerCase();
    const lang = rawLang === 'html' || rawLang === 'xml' ? 'markup' : rawLang === 'sh' || rawLang === 'shell' ? 'bash' : rawLang === 'js' ? 'javascript' : rawLang === 'ts' ? 'typescript' : rawLang === 'py' ? 'python' : rawLang;
    if (!lang || !refractor.registered(lang) || !node.textContent) return;
    let tree;
    try { tree = refractor.highlight(node.textContent, lang); } catch { return; }
    let offset = pos + 1;
    function walk(children, classes) {
      for (const child of children) {
        if (child.type === 'text') {
          const len = child.value.length;
          if (len > 0 && classes.length) {
            decorations.push(Decoration.inline(offset, offset + len, {class: classes.join(' ')}));
          }
          offset += len;
        } else if (child.type === 'element') {
          const next = [...classes, ...(child.properties?.className || [])];
          walk(child.children || [], next);
        }
      }
    }
    walk(tree.children || [], []);
  });
  return DecorationSet.create(doc, decorations);
}

export const EnhancedCodeBlock = Node.create({
  name: 'codeBlock',
  content: 'text*',
  marks: '',
  group: 'block',
  code: true,
  defining: true,
  addAttributes() {
    return {
      language: {
        default: null,
        parseHTML: el => el.firstElementChild?.getAttribute('class')?.match(/language-([^\s]+)/)?.[1] || el.getAttribute('data-language') || null,
        renderHTML: attrs => (attrs.language ? {'data-language': attrs.language} : {}),
      },
    };
  },
  parseHTML() { return [{tag: 'pre', preserveWhitespace: 'full'}]; },
  renderHTML({node, HTMLAttributes}) {
    return ['pre', HTMLAttributes, ['code', node.attrs.language ? {class: 'language-' + node.attrs.language} : {}, 0]];
  },
  addCommands() {
    return {
      setCodeBlock: attrs => ({commands}) => commands.setNode(this.name, attrs),
      toggleCodeBlock: attrs => ({commands}) => commands.toggleNode(this.name, 'paragraph', attrs),
    };
  },
  addKeyboardShortcuts() {
    return {
      'Mod-Alt-c': () => this.editor.commands.toggleCodeBlock(),
      Backspace: () => {
        const {empty, $anchor} = this.editor.state.selection;
        if (!empty || $anchor.parent.type.name !== this.name || $anchor.parentOffset !== 0) return false;
        return this.editor.commands.clearNodes();
      },
      Tab: () => {
        if (!this.editor.isActive(this.name)) return false;
        return this.editor.commands.insertContent('  ');
      },
      Enter: () => {
        const {state} = this.editor;
        const {$from, empty} = state.selection;
        if (!empty || $from.parent.type.name !== this.name) return false;
        const textBefore = $from.parent.textBetween(0, $from.parentOffset, '\n', '\n');
        const currentLine = textBefore.split('\n').pop() || '';
        const indent = currentLine.match(/^[ \t]+/)?.[0] || '';
        if (!indent) return false;
        return this.editor.commands.insertContent('\n' + indent);
      },
    };
  },
  addInputRules() {
    return [textblockTypeInputRule({find: /^```([a-z0-9+#-]*)\s$/i, type: this.type, getAttributes: match => ({language: match[1]?.toLowerCase() || null})})];
  },
  addNodeView() {
    return ({node, editor, getPos}) => {
      let currentNode = node;
      const dom = document.createElement('div');
      dom.className = 'rich-code-block';

      const header = document.createElement('div');
      header.className = 'rich-code-header';
      header.contentEditable = 'false';

      const langLabel = val => CODE_LANGUAGES.find(([v]) => v === (val || ''))?.[1] || (val || '纯文本');
      const langBtn = document.createElement('button');
      langBtn.type = 'button';
      langBtn.className = 'rich-code-lang';
      langBtn.setAttribute('aria-label', '代码语言');
      langBtn.setAttribute('aria-haspopup', 'listbox');
      langBtn.setAttribute('aria-expanded', 'false');
      const langText = document.createElement('span');
      langText.textContent = langLabel(currentNode.attrs.language);
      langBtn.append(langText);
      langBtn.disabled = !editor.isEditable;

      let langMenu = null;
      function onScroll(e) {
        if (langMenu && langMenu.contains(e.target)) return;
        closeLangMenu();
      }
      function closeLangMenu() {
        if (!langMenu) return;
        langMenu.remove();
        langMenu = null;
        langBtn.setAttribute('aria-expanded', 'false');
        document.removeEventListener('pointerdown', onOutside, true);
        window.removeEventListener('keydown', onKey, true);
        window.removeEventListener('scroll', onScroll, true);
        window.removeEventListener('resize', closeLangMenu);
      }
      function onOutside(e) {
        if (langMenu && !langMenu.contains(e.target) && !langBtn.contains(e.target)) closeLangMenu();
      }
      function onKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeLangMenu(); langBtn.focus(); }
      }
      langBtn.addEventListener('click', e => {
        e.stopPropagation();
        if (!editor.isEditable) return;
        if (langMenu) { closeLangMenu(); return; }
        const cur = currentNode.attrs.language || '';
        langMenu = document.createElement('div');
        langMenu.className = 'rich-code-lang-menu';
        langMenu.setAttribute('role', 'listbox');
        langMenu.setAttribute('aria-label', '代码语言');
        for (const [val, label] of CODE_LANGUAGES) {
          const item = document.createElement('button');
          item.type = 'button';
          item.className = 'rich-code-lang-option';
          item.setAttribute('role', 'option');
          item.setAttribute('aria-selected', String(cur === val));
          item.textContent = label;
          item.addEventListener('click', ev => {
            ev.stopPropagation();
            closeLangMenu();
            if (!editor.isEditable || typeof getPos !== 'function') return;
            const pos = getPos();
            if (typeof pos !== 'number') return;
            editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, {...currentNode.attrs, language: val || null}));
          });
          langMenu.append(item);
        }
        document.body.append(langMenu);
        const r = langBtn.getBoundingClientRect();
        const mh = langMenu.offsetHeight, mw = langMenu.offsetWidth;
        const top = r.bottom + 4 + mh > innerHeight - 8 ? Math.max(8, r.top - mh - 4) : r.bottom + 4;
        const left = Math.max(8, Math.min(r.left, innerWidth - mw - 8));
        langMenu.style.top = top + 'px';
        langMenu.style.left = left + 'px';
        langBtn.setAttribute('aria-expanded', 'true');
        document.addEventListener('pointerdown', onOutside, true);
        window.addEventListener('keydown', onKey, true);
        window.addEventListener('scroll', onScroll, true);
        window.addEventListener('resize', closeLangMenu);
      });

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'rich-code-copy';
      copyBtn.textContent = '复制';
      let resetTimer = 0;
      copyBtn.addEventListener('click', () => {
        const text = currentNode.textContent || '';
        const done = () => {
          copyBtn.textContent = '已复制';
          copyBtn.dataset.copied = 'true';
          clearTimeout(resetTimer);
          resetTimer = setTimeout(() => { copyBtn.textContent = '复制'; delete copyBtn.dataset.copied; }, 1500);
        };
        if (navigator.clipboard?.writeText) {
          navigator.clipboard.writeText(text).then(done).catch(() => {});
        } else {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.append(ta);
          ta.select();
          try { document.execCommand('copy'); done(); } catch {}
          ta.remove();
        }
      });

      const wrapBtn = document.createElement('button');
      wrapBtn.type = 'button';
      wrapBtn.className = 'rich-code-wrap';
      wrapBtn.textContent = '换行';
      wrapBtn.setAttribute('aria-pressed', 'false');
      wrapBtn.addEventListener('click', () => {
        const next = dom.dataset.wrap !== 'true';
        dom.dataset.wrap = next ? 'true' : 'false';
        wrapBtn.setAttribute('aria-pressed', String(next));
      });

      const tools = document.createElement('div');
      tools.className = 'rich-code-tools';
      tools.append(wrapBtn, copyBtn);
      header.append(langBtn, tools);

      const body = document.createElement('div');
      body.className = 'rich-code-body';
      const gutter = document.createElement('div');
      gutter.className = 'rich-code-gutter';
      gutter.contentEditable = 'false';
      gutter.setAttribute('aria-hidden', 'true');
      let lastLines = 0;
      function syncGutter(text) {
        const count = Math.max(1, (text || '').split('\n').length);
        if (count === lastLines) return;
        lastLines = count;
        gutter.textContent = Array.from({length: count}, (_, i) => i + 1).join('\n');
      }
      syncGutter(currentNode.textContent);

      const pre = document.createElement('pre');
      const code = document.createElement('code');
      pre.append(code);
      body.append(gutter, pre);
      dom.append(header, body);

      return {
        dom,
        contentDOM: code,
        update(updatedNode) {
          if (updatedNode.type !== currentNode.type) return false;
          currentNode = updatedNode;
          langText.textContent = langLabel(updatedNode.attrs.language);
          langBtn.disabled = !editor.isEditable;
          syncGutter(updatedNode.textContent);
          return true;
        },
        stopEvent(e) { return header.contains(e.target) || gutter.contains(e.target); },
        ignoreMutation(m) { return header.contains(m.target) || gutter.contains(m.target); },
        destroy() { clearTimeout(resetTimer); closeLangMenu(); },
      };
    };
  },
  addProseMirrorPlugins() {
    return [
      ...(this.parent?.() || []),
      new Plugin({
        key: codeHighlightKey,
        state: {
          init: (_, {doc}) => buildCodeDecorations(doc),
          apply: (tr, old) => (tr.docChanged ? buildCodeDecorations(tr.doc) : old),
        },
        props: {
          decorations(state) { return codeHighlightKey.getState(state); },
        },
      }),
    ];
  },
});

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return '';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
  return (n / (1024 * 1024)).toFixed(1) + ' MB';
}

function safeHref(url) {
  if (!url) return '';
  try {
    const parsed = new URL(url, location.origin);
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.href : '';
  } catch { return ''; }
}

const ATTACHMENT_PATH_RE = /^\/studio\/api\/documents\/[a-f0-9]{32}\/attachments\/[a-f0-9]{32}$/;

function isAttachmentCard(attrs) {
  if (attrs?.mode === 'attachment') return true;
  if (!attrs?.href) return false;
  try {
    const parsed = new URL(attrs.href, location.origin);
    return parsed.origin === location.origin && ATTACHMENT_PATH_RE.test(parsed.pathname);
  } catch {
    return false;
  }
}

function makeDownloadIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'rich-file-action-icon');
  svg.setAttribute('width', '13');
  svg.setAttribute('height', '13');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4');
  const poly = document.createElementNS(ns, 'polyline');
  poly.setAttribute('points', '7 10 12 15 17 10');
  const line = document.createElementNS(ns, 'line');
  line.setAttribute('x1', '12'); line.setAttribute('y1', '15');
  line.setAttribute('x2', '12'); line.setAttribute('y2', '3');
  svg.append(p, poly, line);
  return svg;
}

export const FileCard = Node.create({
  name: 'fileCard',
  group: 'block',
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      name: {default: '未命名文件', parseHTML: el => el.dataset.name || el.textContent?.trim() || '未命名文件'},
      href: {default: '', parseHTML: el => el.dataset.href || el.querySelector('a')?.getAttribute('href') || ''},
      ext: {default: '', parseHTML: el => el.dataset.ext || ''},
      size: {default: 0, parseHTML: el => Number(el.dataset.size) || 0},
      mode: {default: '', parseHTML: el => el.dataset.mode || ''},
    };
  },
  parseHTML() { return [{tag: 'div[data-file-card]'}]; },
  renderHTML({node}) {
    const {name, href, ext, size, mode} = node.attrs;
    const attachment = isAttachmentCard(node.attrs);
    const linkAttrs = attachment
      ? {href: safeHref(href) || '#', download: name}
      : {href: safeHref(href) || '#', target: '_blank', rel: 'noopener noreferrer'};
    return ['div', {'data-file-card': '', 'data-name': name, 'data-href': href, 'data-ext': ext, 'data-size': String(size || 0), ...(mode ? {'data-mode': mode} : {}), class: 'rich-file-card'},
      ['a', linkAttrs, name]];
  },
  addNodeView() {
    return ({node, editor, getPos}) => {
      const dom = document.createElement('div');
      dom.className = 'rich-file-card';
      dom.contentEditable = 'false';

      const fileName = node.attrs.name || '未命名文件';
      const ext = (node.attrs.ext || fileName.match(/\.([^.]+)$/)?.[1] || '').toLowerCase();
      const url = safeHref(node.attrs.href);
      const attachment = isAttachmentCard(node.attrs);
      const sizeText = formatBytes(node.attrs.size);
      if (attachment) dom.dataset.mode = 'attachment';

      const badge = document.createElement('span');
      badge.className = 'rich-file-badge';
      const glyph = editor.options.mountFileGlyph?.(badge, ext);
      const kindLabel = glyph?.label || (ext ? ext.toUpperCase() + ' 文件' : '附件文件');

      const info = document.createElement('div');
      info.className = 'rich-file-info';
      const title = document.createElement('span');
      title.className = 'rich-file-name';
      title.textContent = fileName;
      title.title = fileName;
      const meta = document.createElement('span');
      meta.className = 'rich-file-meta';
      meta.textContent = [kindLabel, sizeText].filter(Boolean).join(' · ');
      info.append(title, meta);

      const actions = document.createElement('div');
      actions.className = 'rich-file-actions';

      const actionLink = document.createElement('a');
      actionLink.className = 'rich-file-open';
      const actionLabel = document.createElement('span');
      if (attachment) {
        actionLabel.textContent = '下载';
        actionLink.append(makeDownloadIcon(), actionLabel);
      } else {
        actionLabel.textContent = '打开';
        actionLink.append(actionLabel);
      }

      let busy = false;
      async function triggerDownload(e) {
        if (e) e.preventDefault();
        if (!url || busy) return;
        if (editor.options.canDownload?.() === false) {
          editor.options.onFileError?.('文档所有者已限制下载');
          return;
        }
        if (typeof editor.options.downloadAttachment === 'function') {
          busy = true;
          actionLink.dataset.busy = 'true';
          actionLabel.textContent = '下载中…';
          try {
            await editor.options.downloadAttachment(url, fileName);
          } catch (err) {
            editor.options.onFileError?.(err?.message || '无法下载附件');
          } finally {
            busy = false;
            delete actionLink.dataset.busy;
            actionLabel.textContent = '下载';
          }
          return;
        }
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        a.click();
      }

      if (url) {
        actionLink.href = url;
        if (attachment) {
          actionLink.download = fileName;
          if (editor.options.canDownload?.() === false) {
            actionLink.setAttribute('aria-disabled', 'true');
            actionLink.title = '文档所有者已限制下载';
          }
          actionLink.addEventListener('click', triggerDownload);
        } else {
          actionLink.target = '_blank';
          actionLink.rel = 'noopener noreferrer';
        }
      } else {
        actionLink.setAttribute('aria-disabled', 'true');
      }
      actions.append(actionLink);

      if (editor.isEditable) {
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'rich-file-delete';
        del.setAttribute('aria-label', '移除文件卡片');
        del.title = '移除';
        del.textContent = '×';
        del.addEventListener('click', e => {
          e.stopPropagation();
          if (typeof getPos !== 'function') return;
          const pos = getPos();
          if (typeof pos === 'number') editor.chain().focus().deleteRange({from: pos, to: pos + node.nodeSize}).run();
        });
        actions.append(del);
      }

      if (glyph) dom.append(badge);
      dom.append(info, actions);
      dom.addEventListener('click', e => {
        if (e.target.closest('a,button') || !url) return;
        if (attachment) {
          triggerDownload();
        } else {
          window.open(url, '_blank', 'noopener,noreferrer');
        }
      });

      return {dom, destroy: glyph?.destroy, stopEvent: () => true, ignoreMutation: () => true};
    };
  },
});

export const bulletStyles = [['disc','实心圆点','•'],['circle','空心圆点','○'],['square','方块','▪']];
export const numberStyles = [['1','数字','1.'],['a','小写字母','a.'],['A','大写字母','A.'],['i','小写罗马数字','i.'],['I','大写罗马数字','I.']];

// Word stores paragraph distances in twentieths of a point.
function paragraphDistance(attribute, property) {
  return {default:null,parseHTML:el=>{
    const value=el.style.getPropertyValue(property);
    return /^-?[\d.]+pt$/.test(value)?Math.round(parseFloat(value)*20):null;
  },renderHTML:attrs=>attrs[attribute]==null?{}:{style:property+':'+attrs[attribute]/20+'pt'}};
}

export const ParagraphLayout = Extension.create({
  name:'paragraphLayout',
  addGlobalAttributes(){
    return [
      {types:['doc'],attributes:{paperMargin:{default:null},orientation:{default:null},baseFontSize:{default:null},paragraphGap:{default:null}}},
      {types:['paragraph','heading'],attributes:{
        mdKind:{default:null,renderHTML:a=>a.mdKind?{'data-md-kind':a.mdKind}:{}},
        indent:{default:0,parseHTML:el=>Math.max(0,parseFloat(el.style.marginLeft)/2||0),
          renderHTML:a=>a.indent?{style:'margin-left:'+a.indent*2+'em'}:{}},
        firstLine:paragraphDistance('firstLine','text-indent'),
        rightIndent:paragraphDistance('rightIndent','margin-right'),
        spaceBefore:paragraphDistance('spaceBefore','margin-top'),
        spaceAfter:paragraphDistance('spaceAfter','margin-bottom'),
        spacing:{default:null,parseHTML:el=>/^\d+(\.\d+)?$/.test(el.style.lineHeight)?el.style.lineHeight:null,
          renderHTML:a=>a.spacing?{style:'line-height:'+a.spacing}:{}},
      }},
      {types:['bulletList'],attributes:{marker:{default:null,parseHTML:el=>el.style.listStyleType||null,
        renderHTML:a=>a.marker?{style:'list-style-type:'+a.marker}:{}}}},
    ];
  }
});

export function formulaML(source) {
  return temml.renderToString(source, {throwOnError:true,trust:false,xml:true,maxExpand:500});
}
export const Formula = Node.create({
  name:'formula',group:'inline',inline:true,atom:true,selectable:true,
  addAttributes(){return {display:{default:false,renderHTML:()=>({})},latex:{default:'',parseHTML:el=>el.dataset.latex,renderHTML:a=>({'data-latex':a.latex})}}},
  parseHTML(){return [{tag:'span[data-latex]'}]},
  renderHTML({node,HTMLAttributes}){
    const dom=document.createElement('span');
    dom.className=node.attrs.display?'rich-equation rich-display-equation':'rich-equation';dom.dataset.latex=HTMLAttributes['data-latex'];dom.title=node.attrs.latex;
    try {dom.innerHTML=formulaML(node.attrs.latex)} catch {dom.textContent=node.attrs.latex}
    return dom;
  }
});
export const Callout = Node.create({
  name:'callout',group:'block',content:'block+',defining:true,
  addAttributes(){return {kind:{default:'NOTE',parseHTML:el=>el.dataset.callout||'NOTE'}}},
  parseHTML(){return [{tag:'div[data-callout]'}]},
  renderHTML({node}){return ['div',{'data-callout':node.attrs.kind,'class':'rich-callout'},0]}
});
export const PageDivider = Node.create({
  name:'pageDivider',group:'block',atom:true,
  parseHTML(){return [{tag:'div[data-page-break]'}]},
  renderHTML(){return ['div',{'data-page-break':'','class':'rich-page-break','aria-label':'分页符'},'分页符']}
});
export const Contents = Node.create({
  name:'contents',group:'block',atom:true,
  parseHTML(){return [{tag:'div[data-contents]'}]},renderHTML(){return ['div',{'data-contents':''},'目录']},
  addNodeView(){return ({editor})=>{
    const dom=document.createElement('div');dom.className='rich-contents';dom.contentEditable='false';
    function refresh(){
      dom.replaceChildren();
      const title=document.createElement('strong');title.textContent='目录';dom.append(title);
      editor.state.doc.descendants((node,pos)=>{
        if(node.type.name!=='heading'||!node.textContent)return;
        const button=document.createElement('button');button.type='button';button.textContent=node.textContent;
        button.style.paddingInlineStart=(node.attrs.level-1)*14+'px';
        button.onclick=()=>editor.chain().focus().setTextSelection(pos+1).scrollIntoView().run();
        dom.append(button);
      });
      if(dom.children.length===1)dom.append('设置标题后将在这里显示');
    }
    refresh();editor.on('update',refresh);
    return {dom,stopEvent:()=>true,ignoreMutation:()=>true,destroy:()=>editor.off('update',refresh)};
  }}
});


function parseColumnWidths(raw, count) {
  if (!raw) return null;
  const parts = String(raw).split(',').map(v => Number(v.trim()));
  if (parts.length < 2 || parts.length > 3) return null;
  if (count && parts.length !== count) return null;
  if (parts.some(n => !Number.isFinite(n) || n < 10 || n > 90)) return null;
  return parts;
}

export const LayoutColumns = Node.create({
  name: 'layoutColumns',
  group: 'block',
  content: 'layoutColumn{2,3}',
  isolating: true,
  addAttributes() {
    return {
      widths: {
        default: null,
        parseHTML: el => parseColumnWidths(el.getAttribute('data-widths')),
        renderHTML: attrs => {
          if (!Array.isArray(attrs.widths) || attrs.widths.length < 2) return {};
          return {
            'data-widths': attrs.widths.join(','),
            style: 'grid-template-columns:' + attrs.widths.map(w => `minmax(0, ${w}fr)`).join(' '),
          };
        },
      },
    };
  },
  parseHTML() { return [{tag: 'div[data-layout-columns]'}]; },
  renderHTML({HTMLAttributes}) { return ['div', {'data-layout-columns': '', ...HTMLAttributes}, 0]; },
  addNodeView() {
    return ({node, editor, getPos}) => {
      let currentNode = node;
      let dragging = false;
      let destroyed = false;
      let activeDragCleanup = null;

      const dom = document.createElement('div');
      dom.className = 'rich-columns-wrap';

      const grid = document.createElement('div');
      grid.className = 'rich-columns-grid';
      grid.setAttribute('data-layout-columns', '');

      const gutters = document.createElement('div');
      gutters.className = 'rich-columns-gutters';
      gutters.contentEditable = 'false';

      dom.append(grid, gutters);

      function normalizedWidths(n) {
        const count = n.childCount;
        const w = n.attrs.widths;
        if (Array.isArray(w) && w.length === count && w.every(v => Number.isFinite(v) && v >= 10)) {
          return [...w];
        }
        return Array.from({length: count}, () => Math.round((1000 / count)) / 10);
      }

      function applyGridWidths(widths) {
        if (widths) {
          grid.style.gridTemplateColumns = widths.map(w => `minmax(0, ${w}fr)`).join(' ');
        } else {
          grid.style.removeProperty('grid-template-columns');
        }
      }

      function positionGutters() {
        if (destroyed) return;
        const cols = Array.from(grid.children);
        const count = Math.max(0, cols.length - 1);
        while (gutters.children.length > count) gutters.lastElementChild.remove();
        while (gutters.children.length < count) {
          const i = gutters.children.length;
          const handle = document.createElement('div');
          handle.className = 'rich-column-divider';
          handle.setAttribute('role', 'separator');
          handle.setAttribute('aria-orientation', 'vertical');
          handle.setAttribute('aria-label', '拖动调整分栏宽度，双击均分');
          handle.title = '拖动调整分栏宽度，双击均分';

          handle.addEventListener('dblclick', e => {
            e.preventDefault();
            e.stopPropagation();
            if (!editor.isEditable || typeof getPos !== 'function') return;
            const pos = getPos();
            if (typeof pos === 'number') {
              editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, {...currentNode.attrs, widths: null}));
            }
          });

          handle.addEventListener('pointerdown', e => {
            if (!editor.isEditable || e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            handle.setPointerCapture(e.pointerId);
            dragging = true;
            dom.dataset.resizing = 'true';
            handle.dataset.dragging = 'true';

            const startX = e.clientX;
            const base = normalizedWidths(currentNode);
            const gridRect = grid.getBoundingClientRect();
            const gapPx = parseFloat(getComputedStyle(grid).columnGap) || 16;
            const usableWidth = Math.max(120, gridRect.width - gapPx * (base.length - 1));
            const pairSum = base[i] + base[i + 1];
            const minPct = 15;
            let live = [...base];

            function onMove(ev) {
              const deltaPct = ((ev.clientX - startX) / usableWidth) * 100;
              const leftPct = Math.max(minPct, Math.min(pairSum - minPct, base[i] + deltaPct));
              const rightPct = pairSum - leftPct;
              live = [...base];
              live[i] = Math.round(leftPct * 10) / 10;
              live[i + 1] = Math.round(rightPct * 10) / 10;
              applyGridWidths(live);
              positionGutters();
            }

            function finish(commit) {
              if (activeDragCleanup === abortDrag) activeDragCleanup = null;
              dragging = false;
              delete dom.dataset.resizing;
              delete handle.dataset.dragging;
              handle.removeEventListener('pointermove', onMove);
              handle.removeEventListener('pointerup', onUp);
              handle.removeEventListener('pointercancel', onCancel);
              window.removeEventListener('keydown', onEsc, true);
              if (commit && !destroyed && typeof getPos === 'function') {
                const pos = getPos();
                if (typeof pos === 'number') {
                  editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, {...currentNode.attrs, widths: live}));
                }
              } else if (!destroyed) {
                applyGridWidths(currentNode.attrs.widths);
                positionGutters();
              }
            }

            function abortDrag() { finish(false); }
            function onUp() { finish(true); }
            function onCancel() { finish(false); }
            function onEsc(ev) {
              if (ev.key === 'Escape') {
                ev.preventDefault();
                finish(false);
              }
            }

            activeDragCleanup = abortDrag;
            handle.addEventListener('pointermove', onMove);
            handle.addEventListener('pointerup', onUp);
            handle.addEventListener('pointercancel', onCancel);
            window.addEventListener('keydown', onEsc, true);
          });

          gutters.append(handle);
        }

        const wrapRect = dom.getBoundingClientRect();
        if (!wrapRect.width) return;
        for (let i = 0; i < count; i++) {
          const leftRect = cols[i].getBoundingClientRect();
          const rightRect = cols[i + 1].getBoundingClientRect();
          const mid = (leftRect.right + rightRect.left) / 2 - wrapRect.left;
          const handle = gutters.children[i];
          handle.style.left = Math.round(mid) + 'px';
          handle.hidden = !editor.isEditable;
        }
      }

      function sync(n) {
        if (n.attrs.blockId) dom.dataset.blockId = n.attrs.blockId;
        else delete dom.dataset.blockId;
        if (!dragging) {
          applyGridWidths(Array.isArray(n.attrs.widths) && n.attrs.widths.length === n.childCount ? n.attrs.widths : null);
        }
        gutters.hidden = !editor.isEditable;
        requestAnimationFrame(positionGutters);
      }

      const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => positionGutters()) : null;
      observer?.observe(dom);
      observer?.observe(grid);
      sync(currentNode);

      return {
        dom,
        contentDOM: grid,
        update(updatedNode) {
          if (updatedNode.type !== currentNode.type) return false;
          currentNode = updatedNode;
          sync(updatedNode);
          return true;
        },
        stopEvent(e) { return gutters.contains(e.target); },
        ignoreMutation(m) { return gutters.contains(m.target) || m.target === dom; },
        destroy() { destroyed = true; activeDragCleanup?.(); observer?.disconnect(); },
      };
    };
  },
});

export const LayoutColumn = Node.create({
  name: 'layoutColumn',
  content: 'block+',
  isolating: true,
  parseHTML() { return [{tag: 'div[data-layout-column]'}]; },
  renderHTML() { return ['div', {'data-layout-column': ''}, 0]; },
});

function makeToggleChevron() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const poly = document.createElementNS(ns, 'polyline');
  poly.setAttribute('points', '9 6 15 12 9 18');
  svg.append(poly);
  return svg;
}

export const Toggle = Node.create({
  name: 'toggle',
  group: 'block',
  content: 'toggleSummary toggleBody',
  defining: true,
  addAttributes() {
    return {
      open: {
        default: true,
        parseHTML: el => {
          if (el.tagName === 'DETAILS') return el.hasAttribute('open');
          return el.getAttribute('data-open') !== 'false';
        },
        renderHTML: attrs => ({'data-open': String(attrs.open !== false)}),
      },
    };
  },
  parseHTML() {
    return [{tag: 'div[data-toggle]'}, {tag: 'details[data-toggle]'}, {tag: 'details'}];
  },
  renderHTML({HTMLAttributes}) {
    return ['div', {'data-toggle': '', class: 'rich-toggle', ...HTMLAttributes}, 0];
  },
  addCommands() {
    return {
      insertToggle: () => ({state, dispatch}) => {
        const {toggle, toggleSummary, toggleBody, paragraph} = state.schema.nodes;
        if (!toggle || !toggleSummary || !toggleBody || !paragraph) return false;
        const {$from} = state.selection;
        const node = toggle.create({open: true}, [
          toggleSummary.create(),
          toggleBody.create(null, [paragraph.create()]),
        ]);
        const tr = state.tr;
        let insertPos;
        if ($from.parent.type.name === 'paragraph' && $from.parent.content.size === 0 && $from.depth >= 1) {
          insertPos = $from.before();
          tr.replaceWith(insertPos, $from.after(), node);
        } else {
          insertPos = $from.depth >= 1 ? $from.after(1) : state.selection.to;
          tr.insert(insertPos, node);
        }
        tr.setSelection(TextSelection.create(tr.doc, insertPos + 2));
        dispatch?.(tr.scrollIntoView());
        return true;
      },
    };
  },
  addNodeView() {
    return ({node, editor, getPos}) => {
      let currentNode = node;
      let localOpen = node.attrs.open !== false;

      const dom = document.createElement('div');
      dom.className = 'rich-toggle';
      dom.setAttribute('data-toggle', '');

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'rich-toggle-btn';
      btn.contentEditable = 'false';
      btn.setAttribute('aria-label', '展开或折叠');
      btn.append(makeToggleChevron());

      const inner = document.createElement('div');
      inner.className = 'rich-toggle-inner';
      dom.append(btn, inner);

      function renderOpen(isOpen) {
        dom.dataset.open = String(isOpen);
        btn.setAttribute('aria-expanded', String(isOpen));
      }

      function sync(n) {
        if (n.attrs.blockId) dom.dataset.blockId = n.attrs.blockId;
        else delete dom.dataset.blockId;
        renderOpen(localOpen);
      }

      btn.addEventListener('mousedown', e => e.preventDefault());
      btn.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();
        if (!editor.isEditable) {
          localOpen = !localOpen;
          renderOpen(localOpen);
          return;
        }
        if (typeof getPos !== 'function') return;
        const pos = getPos();
        if (typeof pos !== 'number') return;
        const nextOpen = !localOpen;
        localOpen = nextOpen;
        editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, {...currentNode.attrs, open: nextOpen}));
      });

      // Local-only expand for #block-* deep-links so reading a link never dirties or saves the document.
      dom.addEventListener('magicdoc:expand-toggle', () => {
        if (!localOpen) {
          localOpen = true;
          renderOpen(true);
        }
      });

      sync(currentNode);

      return {
        dom,
        contentDOM: inner,
        update(updatedNode) {
          if (updatedNode.type !== currentNode.type) return false;
          const attrChanged = updatedNode.attrs.open !== currentNode.attrs.open;
          currentNode = updatedNode;
          if (attrChanged) localOpen = updatedNode.attrs.open !== false;
          sync(updatedNode);
          return true;
        },
        stopEvent(e) { return btn.contains(e.target); },
        ignoreMutation(m) { return btn.contains(m.target) || m.target === dom; },
      };
    };
  },
});

export const ToggleSummary = Node.create({
  name: 'toggleSummary',
  content: 'inline*',
  defining: true,
  isolating: true,
  parseHTML() {
    return [{tag: 'div[data-toggle-summary]'}, {tag: 'summary[data-toggle-summary]'}, {tag: 'summary'}];
  },
  renderHTML() {
    return ['div', {'data-toggle-summary': '', class: 'rich-toggle-summary'}, 0];
  },
  addKeyboardShortcuts() {
    return {
      Enter: () => {
        const {state} = this.editor;
        const {$from, empty} = state.selection;
        if (!empty || $from.parent.type.name !== this.name || $from.depth < 2) return false;
        const toggleDepth = $from.depth - 1;
        const toggleNode = $from.node(toggleDepth);
        if (toggleNode.type.name !== 'toggle') return false;
        const togglePos = $from.before(toggleDepth);
        const summaryEnd = $from.end();
        const bodyStart = togglePos + 1 + toggleNode.firstChild.nodeSize;
        const firstBodyBlock = toggleNode.lastChild?.firstChild;
        const tr = state.tr;

        // Ensure toggle is expanded when pressing Enter in summary.
        if (toggleNode.attrs.open === false) {
          tr.setNodeMarkup(togglePos, undefined, {...toggleNode.attrs, open: true});
        }

        // Split trailing text from summary into a new paragraph at top of toggleBody, or focus empty first paragraph.
        if ($from.pos < summaryEnd) {
          const tail = $from.parent.content.cut($from.parentOffset);
          tr.delete($from.pos, summaryEnd);
          const mappedBodyStart = tr.mapping.map(bodyStart, 1);
          const p = state.schema.nodes.paragraph.create(null, tail);
          tr.insert(mappedBodyStart + 1, p);
          tr.setSelection(TextSelection.create(tr.doc, mappedBodyStart + 2));
        } else if (firstBodyBlock?.type.name === 'paragraph' && firstBodyBlock.content.size === 0) {
          tr.setSelection(TextSelection.create(tr.doc, bodyStart + 2));
        } else {
          const p = state.schema.nodes.paragraph.create();
          tr.insert(bodyStart + 1, p);
          tr.setSelection(TextSelection.create(tr.doc, bodyStart + 2));
        }

        this.editor.view.dispatch(tr.scrollIntoView());
        return true;
      },
      Backspace: () => {
        const {state} = this.editor;
        const {$from, empty} = state.selection;
        if (!empty || $from.parent.type.name !== this.name || $from.parentOffset !== 0 || $from.depth < 2) return false;
        const toggleDepth = $from.depth - 1;
        const toggleNode = $from.node(toggleDepth);
        if (toggleNode.type.name !== 'toggle') return false;
        const togglePos = $from.before(toggleDepth);
        const toggleEnd = togglePos + toggleNode.nodeSize;
        const summary = toggleNode.firstChild;
        const body = toggleNode.lastChild;
        const preservedId = toggleNode.attrs.blockId ? {blockId: toggleNode.attrs.blockId} : null;
        const blocks = [state.schema.nodes.paragraph.create(preservedId, summary.content)];
        body.forEach(child => {
          if (body.childCount === 1 && child.type.name === 'paragraph' && child.content.size === 0) return;
          blocks.push(child);
        });
        const tr = state.tr.replaceWith(togglePos, toggleEnd, blocks);
        tr.setSelection(TextSelection.create(tr.doc, togglePos + 1));
        this.editor.view.dispatch(tr.scrollIntoView());
        return true;
      },
    };
  },
});

export const ToggleBody = Node.create({
  name: 'toggleBody',
  content: 'block+',
  defining: true,
  isolating: true,
  parseHTML() { return [{tag: 'div[data-toggle-body]'}]; },
  renderHTML() { return ['div', {'data-toggle-body': '', class: 'rich-toggle-body'}, 0]; },
  addKeyboardShortcuts() {
    return {
      Backspace: () => {
        const {state} = this.editor;
        const {$from, empty} = state.selection;
        if (!empty || $from.parentOffset !== 0 || $from.depth < 3) return false;
        if ($from.node($from.depth - 1).type.name !== this.name) return false;
        if ($from.index($from.depth - 1) !== 0 || $from.parent.type.name !== 'paragraph' || $from.parent.content.size !== 0) {
          return false;
        }
        const toggleDepth = $from.depth - 2;
        const toggleNode = $from.node(toggleDepth);
        if (toggleNode.type.name !== 'toggle') return false;
        const summaryEndPos = $from.before(toggleDepth) + 1 + toggleNode.firstChild.nodeSize - 1;
        this.editor.view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, summaryEndPos)).scrollIntoView());
        return true;
      },
      Enter: () => {
        const {state} = this.editor;
        const {$from, empty} = state.selection;
        if (!empty || $from.depth < 3) return false;
        const bodyDepth = $from.depth - 1;
        const bodyNode = $from.node(bodyDepth);
        if (bodyNode.type.name !== this.name) return false;
        if (bodyNode.childCount < 2 || $from.index(bodyDepth) !== bodyNode.childCount - 1) return false;
        if ($from.parent.type.name !== 'paragraph' || $from.parent.content.size !== 0) return false;
        const toggleDepth = bodyDepth - 1;
        if ($from.node(toggleDepth).type.name !== 'toggle') return false;
        const emptyParaStart = $from.before();
        const emptyParaEnd = $from.after();
        const toggleEnd = $from.after(toggleDepth);
        const tr = state.tr;
        tr.delete(emptyParaStart, emptyParaEnd);
        const insertAfter = tr.mapping.map(toggleEnd, 1);
        tr.insert(insertAfter, state.schema.nodes.paragraph.create());
        tr.setSelection(TextSelection.create(tr.doc, insertAfter + 1));
        this.editor.view.dispatch(tr.scrollIntoView());
        return true;
      },
    };
  },
});

export const blockMetaKey = new PluginKey('richBlockMeta');

export function setBlockVisualState(editor, patch) {
  if (!editor || editor.isDestroyed) return;
  editor.view.dispatch(editor.state.tr.setMeta(blockMetaKey, patch).setMeta('addToHistory', false));
}

function buildBlockDecorations(doc, state) {
  const decos = [];
  const entries = [
    [state.selectedPos, 'rich-block-selected'],
    [state.draggingPos, 'rich-block-dragging'],
    [state.flashPos, 'rich-block-flash'],
  ];
  for (const [pos, cls] of entries) {
    if (pos == null || pos < 0 || pos >= doc.content.size) continue;
    const node = doc.nodeAt(pos);
    if (!node || node.isText) continue;
    decos.push(Decoration.node(pos, pos + node.nodeSize, {class: cls}));
  }
  return decos.length ? DecorationSet.create(doc, decos) : DecorationSet.empty;
}

function fragmentHasBlockId(fragment) {
  let found = false;
  fragment.descendants(node => {
    if (found) return false;
    if (node.attrs?.blockId) {
      found = true;
      return false;
    }
    return !node.isTextblock;
  });
  return found;
}

// Fast O(1) check whether a ProseMirror step can introduce or duplicate a blockId.
// Plain text typing, backspace inside a block, and mark edits return false immediately.
function stepMayAffectBlockIds(step) {
  if (!step) return false;
  if ('mark' in step && !('slice' in step)) return false; // AddMarkStep / RemoveMarkStep
  if ('attr' in step) return step.attr === 'blockId'; // AttrStep
  const slice = step.slice;
  if (!slice) return true;
  if (slice.openStart > 0 || slice.openEnd > 0) return true; // Block split or structural join
  const content = slice.content;
  if (!content || content.childCount === 0) return false; // Pure deletion
  for (let i = 0; i < content.childCount; i++) {
    if (!content.child(i).isInline) return true; // Inserted block node(s)
  }
  return false;
}

export const BlockMeta = Extension.create({
  name: 'blockMeta',
  addGlobalAttributes() {
    return [
      {
        types: BLOCK_ID_TYPES,
        attributes: {
          blockId: {
            default: null,
            parseHTML: el => el.getAttribute('data-block-id') || null,
            renderHTML: attrs => (attrs.blockId ? {'data-block-id': attrs.blockId} : {}),
          },
        },
      },
    ];
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: blockMetaKey,
        state: {
          init: (_, {doc}) => ({
            selectedPos: null,
            draggingPos: null,
            flashPos: null,
            hasBlockIds: fragmentHasBlockId(doc.content),
          }),
          apply(tr, prev) {
            let next = prev;
            if (tr.docChanged) {
              const mapOne = pos => {
                if (pos == null) return null;
                const res = tr.mapping.mapResult(pos, 1);
                return res.deleted ? null : res.pos;
              };
              const s = mapOne(prev.selectedPos);
              const d = mapOne(prev.draggingPos);
              const f = mapOne(prev.flashPos);
              let hasBlockIds = prev.hasBlockIds;
              if (!hasBlockIds && tr.steps.some(stepMayAffectBlockIds)) {
                hasBlockIds = tr.steps.some(step =>
                  (step.attr === 'blockId' && !!step.value) ||
                  (step.slice?.content && fragmentHasBlockId(step.slice.content)),
                );
              }
              if (s !== prev.selectedPos || d !== prev.draggingPos || f !== prev.flashPos || hasBlockIds !== prev.hasBlockIds) {
                next = {selectedPos: s, draggingPos: d, flashPos: f, hasBlockIds};
              }
            }
            const meta = tr.getMeta(blockMetaKey);
            if (meta) {
              next = {...next, ...meta};
            }
            return next;
          },
        },
        props: {
          decorations(state) {
            const visual = blockMetaKey.getState(state);
            return visual ? buildBlockDecorations(state.doc, visual) : DecorationSet.empty;
          },
        },
        appendTransaction(transactions, _oldState, newState) {
          const pluginState = blockMetaKey.getState(newState);
          if (!pluginState?.hasBlockIds) return null;
          let mayDuplicate = false;
          for (const tr of transactions) {
            if (!tr.docChanged || tr.getMeta('remoteSync')) continue;
            if (tr.steps.some(stepMayAffectBlockIds)) {
              mayDuplicate = true;
              break;
            }
          }
          if (!mayDuplicate) return null;
          const seen = new Set();
          let tr = null;
          newState.doc.descendants((node, pos) => {
            const id = node.attrs?.blockId;
            if (id) {
              if (seen.has(id)) {
                if (!tr) tr = newState.tr;
                tr.setNodeMarkup(pos, undefined, {...node.attrs, blockId: null});
              } else {
                seen.add(id);
              }
            }
            // Skip descending into inline/text children of textblocks.
            return !node.isTextblock;
          });
          return tr;
        },
      }),
    ];
  },
});
