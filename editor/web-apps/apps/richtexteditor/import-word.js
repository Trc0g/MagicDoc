import mammoth from 'mammoth/mammoth.browser.min.js';
import {generateJSON} from '@tiptap/core';
import {strFromU8, strToU8, unzipSync, zipSync} from 'fflate';
import {extensions} from './schema';

const w = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const val = node => node?.getAttributeNS(w, 'val');
const child = (node, name) => Array.from(node?.children || []).find(el => el.namespaceURI === w && el.localName === name);

// Mammoth handles list nesting, table spans, relationships and embedded images.
// Map direct Word formatting that its default semantic HTML would discard.
function taggedStyles(parts) {
  const parser = new DOMParser();
  const path = 'word/document.xml';
  if (!parts[path]) throw Error('文件缺少 Word 正文');
  const xml = parser.parseFromString(strFromU8(parts[path]), 'application/xml');
  const table = [], indices = new Map(), styleMap = ['u => u', 'highlight => mark', 'p.Title => h1:fresh'];
  for (const kind of ['p', 'r']) {
    for (const node of xml.getElementsByTagNameNS(w, kind)) {
      const props = child(node, kind + 'Pr');
      if (!props) continue;
      const style = child(props, kind + 'Style');
      let tag, css = {};
      if (kind === 'p') {
        if (child(props, 'numPr')) continue;
        const align = val(child(props, 'jc'));
        if (!['center','end','right','both','left','start'].includes(align)) continue;
        css.textAlign = ({both:'justify',end:'right',start:'left'})[align] || align;
        const heading = /^(?:Heading|标题)\s*([1-6])$/i.exec(val(style) || '');
        tag = heading ? 'h' + heading[1] : 'p';
      } else {
        const fonts = child(props, 'rFonts');
        const font = fonts?.getAttributeNS(w,'eastAsia') || fonts?.getAttributeNS(w,'ascii');
        const size = Number(val(child(props,'sz'))) / 2;
        const color = val(child(props,'color')), shading = val(child(props,'highlight')) || child(props,'shd')?.getAttributeNS(w,'fill');
        if (font) css.fontFamily = font;
        if (size > 0 && size <= 1638) css.fontSize = size + 'pt';
        if (/^[0-9a-f]{6}$/i.test(color)) css.color = '#' + color;
        if (shading) css.backgroundColor = /^[0-9a-f]{6}$/i.test(shading) ? '#' + shading : shading;
        if (!Object.keys(css).length) continue;
        tag = 'span';
      }
      const key = JSON.stringify([tag, css]);
      let index = indices.get(key);
      if (index === undefined) {
        index = table.length;
        indices.set(key, index);
        table.push(css);
        styleMap.push(kind + '.MagicFormat' + index + ' => ' + tag + '.fmt' + index + (kind === 'p' ? ':fresh' : ''));
      }
      const id = 'MagicFormat' + index;
      const marker = style || xml.createElementNS(w, 'w:' + kind + 'Style');
      marker.setAttributeNS(w, 'w:val', id);
      if (!style) props.prepend(marker);
    }
  }
  parts[path] = strToU8(new XMLSerializer().serializeToString(xml));
  return {table, styleMap};
}

export async function readWord(file) {
  if (!/\.docx$/i.test(file.name)) throw Error('请选择 .docx 文件');
  if (file.size > 32 * 1024 * 1024) throw Error('Word 文件超过 32 MiB');
  try {
    let total = 0;
    const parts = unzipSync(new Uint8Array(await file.arrayBuffer()), {filter(entry) {
      total += entry.originalSize;
      if (total > 96 * 1024 * 1024) throw Error('解压后的文档过大');
      return true;
    }});
    const {table, styleMap} = taggedStyles(parts);
    const result = await mammoth.convertToHtml({arrayBuffer: zipSync(parts, {level: 0}).buffer},
      {styleMap, includeEmbeddedStyleMap: false, ignoreEmptyParagraphs: false});
    const template = document.createElement('template');
    template.innerHTML = result.value;
    for (const el of template.content.querySelectorAll('[class^=fmt]')) {
      Object.assign(el.style, table[Number(el.className.slice(3))]);
    }
    return generateJSON(template.innerHTML, extensions);
  } catch (error) {
    throw new Error('无法导入 Word 文档：' + error.message);
  }
}
