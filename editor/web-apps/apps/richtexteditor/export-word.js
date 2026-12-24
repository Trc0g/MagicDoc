import {Document, Packer, Paragraph, TextRun, ExternalHyperlink, ImageRun, Table, TableRow, TableCell, WidthType, LevelFormat, PageBreak, CheckBox, TableOfContents, ImportedXmlComponent} from 'docx';

import {storedImage} from './media';
import {mml2omml} from 'mathml2omml';
import {formulaML,bulletStyles} from './blocks';

function hex(value) {
  if (!value) return undefined;
  if (/^#[a-f0-9]{6}$/i.test(value)) return value.slice(1);
  const match = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(value);
  if (match) return match.slice(1).map(n => Number(n).toString(16).padStart(2, '0')).join('');
  const context = document.createElement('canvas').getContext('2d');
  context.fillStyle = value;
  return context.fillStyle.slice(1);
}

async function buildImageRun(attrs) {
  const {src, alt, width, height} = attrs || {};
  let data, type;
  if (storedImage.test(src)) {
    const response = await fetch(src);
    if (!response.ok) throw Error('原图读取失败，请检查文档权限后重试');
    type = /^image\/(png|jpeg|gif|bmp|webp|avif)$/.exec(response.headers.get('Content-Type'))?.[1];
    data = new Uint8Array(await response.arrayBuffer());
  } else {
    const match = /^data:image\/(png|jpe?g|gif|bmp|webp|avif);base64,(.+)$/i.exec(src);
    type = match?.[1]?.toLowerCase();
    if (type) data = Uint8Array.from(atob(match[2]), c => c.charCodeAt(0));
  }
  if (!type) throw Error('文档含有无法嵌入 Word 的图片，请使用 PNG、JPEG、GIF、BMP、WebP 或 AVIF');
  const image = new Image();
  const local = URL.createObjectURL(new Blob([data], {type: 'image/' + type}));
  try {
    image.src = local;
    await image.decode();
    if (type === 'webp' || type === 'avif') {
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      canvas.getContext('2d').drawImage(image, 0, 0);
      const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!png) throw Error('图片转换失败');
      data = new Uint8Array(await png.arrayBuffer());
      type = 'png';
    }
  } finally {
    URL.revokeObjectURL(local);
  }
  const targetW = width || image.naturalWidth;
  const targetH = height || (width && image.naturalWidth ? Math.round(image.naturalHeight * (width / image.naturalWidth)) : image.naturalHeight);
  const scale = Math.min(1, 600 / targetW);
  return new ImageRun({
    type: type.replace('jpeg', 'jpg'),
    data,
    transformation: {width: Math.round(targetW * scale), height: Math.round(targetH * scale)},
    altText: {name: alt || '图片', title: alt || '', description: alt || ''},
  });
}

async function inline(node) {
  if (node.type === 'formula') return ImportedXmlComponent.fromXmlString(mml2omml(formulaML(node.attrs.latex))).root[0];
  if (node.type === 'mention') return new TextRun({text: '@' + (node.attrs?.label || '用户'), color: '2767D9'});
  if (node.type === 'hardBreak') return new TextRun({break: 1});
  if (node.type === 'image') return buildImageRun(node.attrs);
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
  async function blocks(nodes, depth = 0, style) {
    const output = [];
    for (const node of nodes || []) {
      const attrs = node.attrs || {};
      if (node.type === 'contents') {
        output.push(new TableOfContents('目录',{hyperlink:true,headingStyleRange:'1-6'}));
      } else if (node.type === 'pageDivider') {
        output.push(new Paragraph({children:[new PageBreak()]}));
      } else if (node.type === 'taskList') {
        for (const item of node.content) {
          const [first,...rest]=item.content;
          output.push(new Paragraph({children:[new CheckBox({checked:!!item.attrs.checked}),new TextRun(' '),...await Promise.all((first.content||[]).map(inline))]}));
          output.push(...await blocks(rest, depth+1));
        }
      } else if (node.type === 'codeBlock') {
        const lines=(node.content||[]).map(n=>n.text||'').join('').split('\n');
        output.push(new Paragraph({style:'MagicCode',children:lines.map((text,i)=>new TextRun({text,break:i?1:undefined,font:'Consolas'}))}));
      } else if (node.type === 'fileCard') {
        const label = attrs.name || '附件文件';
        let target = '';
        if (attrs.href) {
          try {
            const parsed = new URL(attrs.href, typeof location !== 'undefined' ? location.origin : undefined);
            if (['http:', 'https:'].includes(parsed.protocol)) target = parsed.href;
          } catch {}
        }
        const link = target ? new ExternalHyperlink({link: target, children: [new TextRun({text: '📎 ' + label, style: 'Hyperlink'})]}) : new TextRun('📎 ' + label);
        output.push(new Paragraph({children: [link]}));
      } else if (node.type === 'imageBlock') {
        const alignment = ['left', 'center', 'right'].includes(attrs.align) ? attrs.align : 'center';
        if (attrs.src) {
          output.push(new Paragraph({alignment, children: [await buildImageRun(attrs)]}));
        }
        if (attrs.caption) {
          output.push(new Paragraph({alignment, children: [new TextRun({text: attrs.caption, italics: true, color: '666C76', size: 18})]}));
        }
      } else if (node.type === 'toggle') {
        const summary = node.content?.find(c => c.type === 'toggleSummary');
        const body = node.content?.find(c => c.type === 'toggleBody');
        const marker = attrs.open === false ? '▸ ' : '▾ ';
        output.push(new Paragraph({
          style: 'MagicToggle',
          children: [new TextRun({text: marker, bold: true}), ...await Promise.all((summary?.content || []).map(inline))],
        }));
        if (body?.content?.length) {
          output.push(...await blocks(body.content, depth));
        }
      } else if (node.type === 'layoutColumns') {
        const cells=[];
        const widths = Array.isArray(attrs.widths) && attrs.widths.length === node.content.length ? attrs.widths : null;
        for(let i = 0; i < node.content.length; i++){
          const column = node.content[i];
          const pct = widths ? Number(widths[i]) || (100 / node.content.length) : 100 / node.content.length;
          cells.push(new TableCell({children:await blocks(column.content),width:{size:pct,type:WidthType.PERCENTAGE}}));
        }
        const none={style:'nil',size:0,color:'FFFFFF'};
        output.push(new Table({style:'MagicLayoutColumns',rows:[new TableRow({children:cells})],width:{size:100,type:WidthType.PERCENTAGE},
          borders:{top:none,bottom:none,left:none,right:none,insideHorizontal:none,insideVertical:none}}));
      } else if (node.type === 'table') {
        const rows = [];
        for (const row of node.content) {
          const cells = [];
          for (const cell of row.content) {
            cells.push(new TableCell({children: await blocks(cell.content), columnSpan: cell.attrs?.colspan, rowSpan: cell.attrs?.rowspan,
              shading: cell.type === 'tableHeader' ? {fill: 'F5F6F7'} : undefined}));
          }
          rows.push(new TableRow({children: cells, tableHeader: !rows.length && row.content.every(cell => cell.type === 'tableHeader')}));
        }
        const border = {style:'single',size:4,color:'E0E1E3'};
        const columns = node.content[0].content.flatMap(cell => cell.attrs?.colwidth || Array(cell.attrs?.colspan || 1).fill(0));
        const fixed = columns.every(width => width > 0);
        output.push(new Table({rows, columnWidths:fixed ? columns.map(width => width * 15) : undefined,
          width:fixed ? {size:columns.reduce((a,b)=>a+b,0)*15,type:WidthType.DXA} : {size:100,type:WidthType.PERCENTAGE},
          borders:{top:border,bottom:border,left:border,right:border,insideHorizontal:border,insideVertical:border}}));
      } else if (['orderedList','bulletList'].includes(node.type)) {
        const reference = 'list' + numbering.length, ordered = node.type === 'orderedList';
        const level = Math.min(depth, 8);
        numbering.push({reference, levels: Array.from({length: level + 1}, (_, i) => ({
          level: i, format: ordered ? ({a:LevelFormat.LOWER_LETTER,A:LevelFormat.UPPER_LETTER,i:LevelFormat.LOWER_ROMAN,I:LevelFormat.UPPER_ROMAN}[attrs.type]||LevelFormat.DECIMAL) : LevelFormat.BULLET,
          text: ordered ? '%' + (i + 1) + '.' : (bulletStyles.find(([key])=>key===attrs.marker)?.[2]||'•'), start: attrs.start || 1,
          style: {paragraph: {indent: {left: 720 * (i + 1), hanging: 360}}}
        }))});
        for (const item of node.content) {
          const [first, ...rest] = item.content;
          output.push(new Paragraph({numbering: {reference, level}, children: await Promise.all((first.content || []).map(inline))}));
          output.push(...await blocks(rest, depth + 1));
        }
      } else if (node.type === 'blockquote' || node.type === 'callout') {
        output.push(...await blocks(node.content, depth, node.type==='callout'?'MagicCallout':'MagicQuote'));
      } else if (node.type === 'horizontalRule') {
        output.push(new Paragraph({thematicBreak: true}));
      } else {
        output.push(new Paragraph({style,
          indent: attrs.indent||attrs.rightIndent!=null||attrs.firstLine!=null?{
            left:attrs.indent?Math.round(attrs.indent*440):undefined,right:attrs.rightIndent??undefined,
            firstLine:attrs.firstLine>=0?attrs.firstLine??undefined:undefined,hanging:attrs.firstLine<0?-attrs.firstLine:undefined}:undefined,
          spacing: attrs.spacing||attrs.spaceBefore!=null||attrs.spaceAfter!=null?{
            before:attrs.spaceBefore??undefined,after:attrs.spaceAfter??undefined,
            line:attrs.spacing?Math.round(Number(attrs.spacing)*240):undefined,lineRule:attrs.spacing?'auto':undefined}:undefined,
          heading: node.type === 'heading' ? 'Heading' + attrs.level : undefined,
          alignment: attrs.textAlign === 'justify' ? 'both' : attrs.textAlign || undefined,
          children: await Promise.all((node.content || []).map(inline))}));
      }
    }
    return output;
  }
  const children = await blocks(doc.content);
  const layout=doc.attrs||{},margin={normal:1440,narrow:737,wide:1814}[layout.paperMargin];
  const page={size:{orientation:layout.orientation==='landscape'?'landscape':'portrait'},
    margin:margin?{top:margin,bottom:margin,left:margin,right:margin}:undefined};
  const file = new Document({title: name, numbering: {config: numbering}, features:{updateFields:true},
    externalStyles:'<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="table" w:styleId="MagicLayoutColumns"><w:name w:val="Magic Layout Columns"/></w:style></w:styles>',
    styles:{default:{document:{run:layout.baseFontSize?{size:layout.baseFontSize*2}:undefined,
      paragraph:layout.paragraphGap!=null?{spacing:{after:layout.paragraphGap*20}}:undefined}},paragraphStyles:[
      {id:'MagicCode',name:'Code Block',basedOn:'Normal',run:{font:'Consolas'},paragraph:{shading:{fill:'F4F5F7'}}},
      {id:'MagicQuote',name:'Block Quote',basedOn:'Normal',paragraph:{indent:{left:440},border:{left:{style:'single',size:15,color:'D3D8E1',space:8}}}},
      {id:'MagicCallout',name:'Callout',basedOn:'Normal',paragraph:{shading:{fill:'FFF5D9'},indent:{left:220}}},
      {id:'MagicToggle',name:'Toggle',basedOn:'Normal',run:{bold:true},paragraph:{spacing:{before:120,after:60}}},
    ]}, sections: [{children,properties:{page}}]});
  return Packer.toBlob(file);
}
