import {Document, Packer, Paragraph, TextRun, ExternalHyperlink, ImageRun, Table, TableRow, TableCell, WidthType, LevelFormat} from 'docx';

function hex(value) {
  if (!value) return undefined;
  if (/^#[a-f0-9]{6}$/i.test(value)) return value.slice(1);
  const match = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(value);
  if (match) return match.slice(1).map(n => Number(n).toString(16).padStart(2, '0')).join('');
  const context = document.createElement('canvas').getContext('2d');
  context.fillStyle = value;
  return context.fillStyle.slice(1);
}

async function inline(node) {
  if (node.type === 'hardBreak') return new TextRun({break: 1});
  if (node.type === 'image') {
    const {src, alt, width, height} = node.attrs;
    const match = /^data:image\/(png|jpe?g|gif|bmp);base64,(.+)$/i.exec(src);
    if (!match) throw Error('文档含有无法嵌入 Word 的图片，请使用 PNG、JPEG、GIF 或 BMP');
    const image = new Image();
    image.src = src;
    await image.decode();
    const scale = Math.min(1, 600 / (width || image.naturalWidth));
    return new ImageRun({type: match[1].replace('jpeg','jpg'), data: Uint8Array.from(atob(match[2]), c => c.charCodeAt(0)),
      transformation: {width: Math.round((width || image.naturalWidth) * scale), height: Math.round((height || image.naturalHeight) * scale)},
      altText: {name: alt || '图片', title: alt || '', description: alt || ''}});
  }
  const marks = Object.fromEntries((node.marks || []).map(m => [m.type, m.attrs || {}]));
  const style = marks.textStyle || {};
  const shading = hex(style.backgroundColor || marks.highlight?.color || (marks.highlight && '#ffff00'));
  const run = new TextRun({text: node.text || '', bold: !!marks.bold, italics: !!marks.italic,
    underline: marks.underline || marks.link ? {} : undefined, strike: !!marks.strike, superScript: !!marks.sup, subScript: !!marks.sub,
    color: hex(style.color) || (marks.link ? '2767D9' : undefined),
    font: marks.code ? 'Consolas' : style.fontFamily?.replace(/["']/g,''),
    size: style.fontSize ? Math.round(parseFloat(style.fontSize) * (style.fontSize.endsWith('px') ? 1.5 : 2)) : undefined,
    shading: shading ? {fill: shading} : undefined});
  return marks.link ? new ExternalHyperlink({link: marks.link.href, children: [run]}) : run;
}

export async function wordBlob(name, doc) {
  const numbering = [];
  async function blocks(nodes, depth = 0) {
    const output = [];
    for (const node of nodes || []) {
      const attrs = node.attrs || {};
      if (node.type === 'table') {
        const rows = [];
        for (const row of node.content) {
          const cells = [];
          for (const cell of row.content) {
            cells.push(new TableCell({children: await blocks(cell.content), columnSpan: cell.attrs?.colspan, rowSpan: cell.attrs?.rowspan,
              shading: cell.type === 'tableHeader' ? {fill: 'F2F3F5'} : undefined}));
          }
          rows.push(new TableRow({children: cells}));
        }
        output.push(new Table({rows, width: {size: 100, type: WidthType.PERCENTAGE}}));
      } else if (['orderedList','bulletList'].includes(node.type)) {
        const reference = 'list' + numbering.length, ordered = node.type === 'orderedList';
        const level = Math.min(depth, 8);
        numbering.push({reference, levels: Array.from({length: level + 1}, (_, i) => ({
          level: i, format: ordered ? LevelFormat.DECIMAL : LevelFormat.BULLET,
          text: ordered ? '%' + (i + 1) + '.' : '•', start: attrs.start || 1,
          style: {paragraph: {indent: {left: 720 * (i + 1), hanging: 360}}}
        }))});
        for (const item of node.content) {
          const [first, ...rest] = item.content;
          output.push(new Paragraph({numbering: {reference, level}, children: await Promise.all((first.content || []).map(inline))}));
          output.push(...await blocks(rest, depth + 1));
        }
      } else if (node.type === 'blockquote') {
        output.push(...await blocks(node.content, depth));
      } else if (node.type === 'horizontalRule') {
        output.push(new Paragraph({thematicBreak: true}));
      } else {
        output.push(new Paragraph({heading: node.type === 'heading' ? 'Heading' + attrs.level : undefined,
          alignment: attrs.textAlign === 'justify' ? 'both' : attrs.textAlign || undefined,
          children: await Promise.all((node.content || []).map(inline))}));
      }
    }
    return output;
  }
  const children = await blocks(doc.content);
  const file = new Document({title: name, numbering: {config: numbering}, sections: [{children}]});
  return Packer.toBlob(file);
}
