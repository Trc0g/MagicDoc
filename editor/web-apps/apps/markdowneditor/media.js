/* SPDX-License-Identifier: AGPL-3.0-only */
import {StateEffect, StateField} from '@codemirror/state';
import {Decoration, EditorView, WidgetType} from '@codemirror/view';

// A local decoration follows both typing and remote edits. Only the final
// Markdown link enters history and the shared document.
const addUpload = StateEffect.define(), removeUpload = StateEffect.define();
const positions = StateField.define({
  create: () => Decoration.none,
  update(set, tr) {
    set = set.map(tr.changes);
    for (const effect of tr.effects) {
      if (effect.is(addUpload)) set = set.update({add:[effect.value]});
      if (effect.is(removeUpload)) set = set.update({filter:(_, __, d) => d.spec.widget !== effect.value});
    }
    return set;
  },
  provide: field => EditorView.decorations.from(field),
});

class Pending extends WidgetType {
  controller = new AbortController();
  element = document.createElement('span');
  label = document.createElement('span');
  progress = document.createElement('progress');
  constructor() {
    super();
    this.element.className = 'mdx-upload';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.setAttribute('aria-label','取消上传');
    cancel.textContent = '×';
    cancel.onclick = () => this.controller.abort();
    this.progress.max = 100;
    this.progress.setAttribute('aria-label','上传进度');
    this.element.append(this.progress, this.label, cancel);
  }
  report(file, percent) {
    this.label.textContent = file.name + ' · ' + (percent === null ? '正在校验' : percent === 100 ? '正在处理' : percent + '%');
    if (percent === null) this.progress.removeAttribute('value');
    else this.progress.value = percent;
  }
  toDOM() { return this.element; }
}

function link(name, href, image) {
  const label = name.replace(/[\\[\]`*_~<>|&]/g, '\\$&');
  return (image ? '!' : '') + '[' + label + '](' + href + ')';
}

export function mediaInput(upload, notify) {
  const pending = new Set();
  let destroyed = false;
  function cancel() {
    for (const item of pending) item.controller.abort();
  }
  async function insert(view, files, kind, pos = view.state.selection.main.head) {
    if (!files.length || !upload || view.state.readOnly) return;
    const widget = new Pending();
    const {signal} = widget.controller;
    pending.add(widget);
    view.dispatch({effects:addUpload.of(Decoration.widget({widget,side:-1}).range(pos))});
    try {
      const links = [];
      for (const file of files) {
        signal.throwIfAborted();
        const image = kind ? kind === 'images' : file.type.startsWith('image/') || /\.(webp|avif)$/i.test(file.name);
        const onProgress = n => widget.report(file, n);
        onProgress(0);
        const item = await upload(file, image ? 'images' : 'attachments', {signal,onProgress});
        links.push(link(item.name, item.href, image));
      }
      if (signal.aborted || view.state.readOnly) return;
      const at = view.state.field(positions).iter();
      while (at.value && at.value.spec.widget !== widget) at.next();
      if (!at.value) return;
      const insert = links.join('\n\n');
      if (new Blob([view.state.doc.toString(), insert]).size > 2 * 1024 * 1024) throw Error('插入后 Markdown 文件将超过 2 MiB');
      const cursor = view.state.selection.main;
      const selection = cursor.empty && cursor.head === at.from ? {anchor:at.from + insert.length} : undefined;
      view.dispatch({changes:{from:at.from,insert},selection,effects:removeUpload.of(widget),userEvent:'input.upload'});
      pending.delete(widget);
    } catch (error) {
      if (!signal.aborted) notify(error.message);
    } finally {
      if (pending.delete(widget) && !destroyed) view.dispatch({effects:removeUpload.of(widget)});
    }
  }
  function receive(event, view) {
    const files = Array.from((event.dataTransfer || event.clipboardData)?.files || []);
    if (!files.length) return false;
    event.preventDefault();
    if (upload && !view.state.readOnly) {
      const pos = event.type === 'drop' ? view.posAtCoords({x:event.clientX,y:event.clientY}) : null;
      insert(view,files,undefined,pos ?? view.state.selection.main.head);
    }
    return true;
  }
  return {
    extension:[positions,EditorView.domEventHandlers({paste:receive,drop:receive})],
    insert, cancel, destroy() { destroyed = true; cancel(); }, active:() => pending.size > 0,
  };
}
