import {Extension, Node, textblockTypeInputRule} from '@tiptap/core';
import {Plugin, PluginKey} from '@tiptap/pm/state';
import {Decoration, DecorationSet} from '@tiptap/pm/view';
import {refractor} from 'refractor';
import temml from 'temml';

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


export const LayoutColumns=Node.create({
  name:'layoutColumns',group:'block',content:'layoutColumn{2,3}',isolating:true,
  parseHTML(){return [{tag:'div[data-layout-columns]'}]},
  renderHTML(){return ['div',{'data-layout-columns':''},0]}
});
export const LayoutColumn=Node.create({
  name:'layoutColumn',content:'block+',isolating:true,
  parseHTML(){return [{tag:'div[data-layout-column]'}]},
  renderHTML(){return ['div',{'data-layout-column':''},0]}
});
