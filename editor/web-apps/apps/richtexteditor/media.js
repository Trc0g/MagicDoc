import {Slice} from '@tiptap/pm/model';
import {insertUpload} from './upload-placeholder';

export const storedImage = /^\/studio\/api\/documents\/[a-f0-9]{32}\/images\/[a-f0-9]{32}$/;

function embeddedImages(node, result = []) {
  if ((node.type === 'image' || node.type === 'imageBlock') && node.attrs?.src?.startsWith('data:image/')) result.push(node.attrs);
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
      const type = /^data:image\/(png|jpe?g|gif|bmp|webp|avif);base64,/i.exec(src)?.[1];
      if (!type) throw Error('请选择 PNG、JPEG、GIF、BMP、WebP 或 AVIF 图片');
      const blob = await (await fetch(src)).blob();
      const result = await upload(new File([blob], 'image.' + type, {type: blob.type}));
      urls.set(src, result.href);
    }
    attrs.src = urls.get(src);
  }
}

export function insertFiles(editor, workspace, files, kind, pos) {
  if (!files.length) return;
  insertUpload(editor, workspace, {
    pos, count:files.length,
    async prepare(upload) {
      const content = [];
      for (const file of files) {
        const image = kind ? kind === 'images' : file.type.startsWith('image/') || /\.(webp|avif)$/i.test(file.name);
        const {href, name, ext, size} = await upload(file, image);
        if (image) content.push({type:'imageBlock', attrs:{src:href, alt:file.name, align:'center'}});
        else content.push({type:'fileCard', attrs:{href, name, ext, size, mode:'attachment'}});
      }
      if (content.length) content.push({type:'paragraph'});
      return Slice.fromJSON(editor.schema, {content});
    },
  });
}

export function mediaInput(getEditor, workspace) {
  function insert(view, transfer, slice, point) {
    if (!view.editable || !transfer) return false;
    const files = Array.from(transfer.files);
    let embedded = false;
    slice.content.descendants(node => {
      if ((node.type.name === 'image' || node.type.name === 'imageBlock') && node.attrs.src?.startsWith('data:image/')) embedded = true;
    });
    if (!embedded && !files.length) return false;
    const editor = getEditor();
    if (embedded) {
      insertUpload(editor, workspace, {
        pos:point?.pos,
        async prepare(upload) {
          const json = slice.toJSON();
          await uploadEmbeddedImages(json, file => upload(file, true));
          return Slice.fromJSON(view.state.schema, json);
        },
      });
    } else {
      insertFiles(editor, workspace, files, null, point?.pos);
    }
    return true;
  }
  return {
    handlePaste: (view, event, slice) => insert(view, event.clipboardData, slice),
    handleDrop: (view, event, slice, moved) => !moved && insert(view, event.dataTransfer, slice,
      view.posAtCoords({left:event.clientX, top:event.clientY})),
  };
}
