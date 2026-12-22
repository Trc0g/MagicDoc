import {Slice} from '@tiptap/pm/model';
import {TextSelection} from '@tiptap/pm/state';

export const storedImage = /^\/studio\/api\/documents\/[a-f0-9]{32}\/images\/[a-f0-9]{32}$/;

function embeddedImages(node, result = []) {
  if (node.type === 'image' && node.attrs?.src?.startsWith('data:image/')) result.push(node.attrs);
  for (const child of node.content || []) embeddedImages(child, result);
  return result;
}

// Transform a detached template or clipboard slice before creating any steps.
// Other participants should receive the URL, never a partial upload or data URI.
export async function uploadEmbeddedImages(doc, upload) {
  const urls = new Map();
  for (const attrs of embeddedImages(doc)) {
    const src = attrs.src;
    if (!urls.has(src)) {
      const type = /^data:image\/(png|jpe?g|gif|bmp);base64,/i.exec(src)?.[1];
      if (!type) throw Error('请选择 PNG、JPEG、GIF 或 BMP 图片');
      const blob = await (await fetch(src)).blob();
      const result = await upload(new File([blob], 'image.' + type, {type: blob.type}));
      urls.set(src, result.href);
    }
    attrs.src = urls.get(src);
  }
}

export function imageInput(getEditor, upload, notify) {
  function insert(view, transfer, slice, point) {
    if (!view.editable || !transfer) return false;
    const files = Array.from(transfer.files).filter(file => file.type.startsWith('image/'));
    let json;
    slice.content.descendants(node => {
      if (node.type.name === 'image' && node.attrs.src?.startsWith('data:image/')) json ??= slice.toJSON();
    });
    if (!json && !files.length) return false;
    const editor = getEditor();
    let bookmark = (point ? TextSelection.near(view.state.doc.resolve(point.pos)) : view.state.selection).getBookmark();
    const track = ({transaction}) => { bookmark = bookmark.map(transaction.mapping); };
    editor.on('transaction', track);
    async function finish() {
      if (json) {
        await uploadEmbeddedImages(json, upload);
      } else {
        json = {content: []};
        for (const file of files) {
          const {href} = await upload(file);
          json.content.push({type:'image', attrs:{src:href, alt:file.name}});
        }
      }
      if (editor.isDestroyed || !view.editable) return;
      const tr = view.state.tr.setSelection(bookmark.resolve(view.state.doc));
      view.dispatch(tr.replaceSelection(Slice.fromJSON(view.state.schema, json)).scrollIntoView());
    }
    finish().catch(err => notify(err.message)).finally(() => editor.off('transaction', track));
    return true;
  }
  return {
    handlePaste: (view, event, slice) => insert(view, event.clipboardData, slice),
    handleDrop: (view, event, slice, moved) => !moved && insert(view, event.dataTransfer, slice,
      view.posAtCoords({left:event.clientX, top:event.clientY})),
  };
}
