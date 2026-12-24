import React, {useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {File, Image, LoaderCircle, RotateCw, X} from 'lucide-react';
import {Plugin, PluginKey} from '@tiptap/pm/state';
import {Decoration, DecorationSet} from '@tiptap/pm/view';

const key = new PluginKey('pendingMedia');

function UploadCard({file, image, percent, error, cancel, retry, index, count}) {
  const [preview, setPreview] = useState('');
  const [large, setLarge] = useState(false);
  useEffect(() => {
    setLarge(false);
    setPreview('');
    if (!image || !file || !/^image\/(png|jpeg|gif|bmp|webp|avif)$/i.test(file.type)) return;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file, image]);
  const status = error || (percent === null ? '正在校验' : percent === 100 ? '正在处理' : '上传中 ' + percent + '%');
  const Icon = image ? Image : File;
  return <span className="rich-upload-content" data-large={large}>
    {preview && <img className="rich-upload-preview" src={preview} alt="" draggable={false}
      onLoad={({currentTarget: img}) => setLarge(img.naturalWidth >= 280 && img.naturalHeight >= 120)}
      onError={() => setPreview('')}/>}
    <span className="rich-upload-card" data-error={!!error}>
      {!preview && <Icon size={22}/>}
      <span className="rich-upload-info">
        <span className="rich-upload-name" title={file?.name}>{file?.name || '图片'}</span>
        <span className="rich-upload-status" role={error ? 'alert' : 'status'}>
          {!error && <LoaderCircle size={13} aria-hidden="true"/>}
          {count > 1 && (index + '/' + count + ' · ')}{status}
        </span>
      </span>
      {error && <button type="button" onClick={retry} aria-label="重试上传"><RotateCw size={14}/>重试</button>}
      <button type="button" onClick={cancel} title="取消上传" aria-label="取消上传"><X size={16}/></button>
      {!error && <span className="rich-upload-track" role="progressbar" aria-label="上传进度"
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
        <span style={{width: (percent ?? 0) + '%'}}/>
      </span>}
    </span>
  </span>;
}

// Widgets move with local and rebased remote steps. Their DOM, blobs and
// progress never enter the document, undo history or collaboration payload.
function widgets(state) {
  return key.getState(state)?.find() || [];
}

export const hasUploads = state => !!state && widgets(state).length > 0;

export const uploadPlaceholders = new Plugin({
  key,
  state: {
    init: () => DecorationSet.empty,
    apply(tr, previous) {
      const action = tr.getMeta(key);
      let set = previous.map(tr.mapping, tr.doc);
      if (action?.remove) set = set.remove(set.find(undefined, undefined, spec => spec.job === action.remove));
      if (action?.add) set = set.add(tr.doc, [action.add]);
      return set;
    },
  },
  props: {decorations: state => key.getState(state)},
  view() {
    let jobs = new Set();
    return {
      update(view) {
        const current = new Set(widgets(view.state).map(w => w.spec.job));
        for (const job of jobs) if (!current.has(job)) job.dispose();
        jobs = current;
      },
      destroy() { for (const job of jobs) job.dispose(); },
    };
  },
});

export function insertUpload(editor, workspace, {pos, count, prepare}) {
  if (editor.isDestroyed || !editor.isEditable) return;
  if (pos == null && !editor.isFocused) editor.view.focus();
  const {selection} = editor.state;
  const anchor = pos ?? (['fileCard', 'imageBlock'].includes(selection.node?.type.name) ? selection.to : selection.from);
  const controller = new AbortController();
  const {signal} = controller;
  const dom = document.createElement('span');
  dom.className = 'rich-upload';
  dom.contentEditable = 'false';
  dom.onmousedown = event => event.preventDefault();
  const root = createRoot(dom);
  const job = {dispose() {
    controller.abort();
    queueMicrotask(() => root.unmount());
  }};
  const widget = Decoration.widget(anchor, dom, {job, side:-1, stopEvent:() => true, ignoreSelection:true});
  editor.view.dispatch(editor.state.tr.setMeta(key, {add:widget}).setMeta('addToHistory', false));
  function cancel() {
    if (signal.aborted || editor.isDestroyed) return;
    editor.view.dispatch(editor.state.tr.setMeta(key, {remove:job}).setMeta('addToHistory', false));
  }

  // One pasted slice can contain several files and surrounding formatted text.
  // Keep its order, and reuse completed uploads when retrying the same slice.
  const completed = [];
  let busy = false;
  async function run() {
    if (busy || signal.aborted) return;
    busy = true;
    let index = 0, file, image = true;
    function render(percent, error) {
      if (!signal.aborted) root.render(<UploadCard {...{file, image, percent, error, cancel, index, count}} retry={run}/>);
    }
    try {
      render(0);
      const slice = await prepare(async (next, isImage) => {
        signal.throwIfAborted();
        file = next;
        image = isImage;
        const i = index++;
        if (completed[i]) return completed[i];
        render(0);
        const upload = image ? workspace.uploadImage : workspace.uploadAttachment;
        completed[i] = await upload(file, {signal, onProgress:render});
        return completed[i];
      });
      if (editor.isDestroyed || signal.aborted) return;
      const current = widgets(editor.state).find(w => w.spec.job === job);
      if (!current || !editor.isEditable) return cancel();
      const tr = editor.state.tr;
      const from = current.from;
      // Do not replace text typed or selected while the request was pending.
      if (pos == null && selection.eq(tr.selection) && tr.selection.from === from &&
          (selection.empty || selection.content().eq(tr.selection.content()))) {
        tr.replaceSelection(slice);
      } else {
        tr.replaceRange(from, from, slice);
      }
      if (!tr.docChanged) throw Error('无法在此处插入文件');
      editor.view.dispatch(tr.setMeta(key, {remove:job}).setMeta('uploadComplete', true));
    } catch (error) {
      if (!signal.aborted) render(0, error.message || '文件上传失败');
    } finally {
      busy = false;
    }
  }
  run();
}
