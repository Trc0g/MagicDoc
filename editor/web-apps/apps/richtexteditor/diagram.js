import {Extension} from '@tiptap/core';
import {Plugin} from '@tiptap/pm/state';
import {Decoration, DecorationSet} from '@tiptap/pm/view';
import library from 'mermaid/dist/mermaid.min.js?url';

// Diagram syntax and the generated SVG stay in an opaque sandbox. Only source
// strings go in and a bounded preview height comes back. The editable code
// block remains in the ProseMirror document and participates in collaboration.
function preview(source) {
  const frame = document.createElement('iframe');
  frame.className = 'rich-diagram';
  frame.title = 'Mermaid 图表预览';
  frame.loading = 'lazy';
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.referrerPolicy = 'no-referrer';
  const nonce = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('');
  const url = new URL(library, location.href).href;
  frame.srcdoc = `<!doctype html><html><head>
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <style>body{margin:0;text-align:center;font:14px system-ui;color:#686e79}svg{max-width:100%;height:auto}</style>
    </head><body>正在绘制图表…<script nonce="${nonce}" src="${url}"></script>
    <script nonce="${nonce}">
      addEventListener('message',async event=>{
        if(event.source!==parent || typeof event.data!=='string')return;
        try{
          mermaid.initialize({startOnLoad:false,securityLevel:'strict',maxTextSize:30000,maxEdges:300,flowchart:{htmlLabels:false}});
          const result=await mermaid.render('preview',event.data);
          document.body.innerHTML=result.svg;
        }catch{document.body.textContent='无法绘制图表，请检查下方 Mermaid 源码'}
        new ResizeObserver(()=>parent.postMessage({height:document.body.offsetHeight},'*')).observe(document.body);
      },{once:true});
    </script></body></html>`;
  frame.onload = () => frame.contentWindow?.postMessage(source, '*');
  const resize = event => {
    if (event.source === frame.contentWindow && Number.isFinite(event.data?.height)) {
      frame.style.height = Math.min(1200, Math.max(32,event.data.height + 8)) + 'px';
    }
  };
  window.addEventListener('message', resize);
  frame.release = () => window.removeEventListener('message', resize);
  return frame;
}

function diagrams(doc) {
  const result = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== 'codeBlock' || node.attrs.language !== 'mermaid') return;
    const source = node.textContent;
    if (source.length > 30000 || !source.trim() || result.length >= 12) return;
    result.push(Decoration.widget(pos, () => preview(source), {
      key:'diagram:'+source, side:-1, destroy:frame => frame.release?.(),
    }));
  });
  return DecorationSet.create(doc, result);
}

export const Diagrams = Extension.create({
  name:'diagrams',
  addProseMirrorPlugins() {
    return [new Plugin({
      state:{
        init:(_,state)=>diagrams(state.doc),
        apply:(tr,previous)=>tr.docChanged ? diagrams(tr.doc) : previous,
      },
      props:{decorations(state){return this.getState(state)}},
    })];
  },
});
