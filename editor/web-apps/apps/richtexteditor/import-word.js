import omml2mathml from 'omml2mathml';
import {MathMLToLaTeX} from 'mathml-to-latex';
import mammoth from 'mammoth/mammoth.browser.min.js';
import {generateJSON} from '@tiptap/core';
import {strFromU8, strToU8, unzipSync, zipSync} from 'fflate';
import {extensions} from './schema';

const w = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const val = node => node?.getAttributeNS(w, 'val');
const child = (node, name) => Array.from(node?.children || []).find(el => el.namespaceURI === w && el.localName === name);

// Preserve structural elements before Mammoth flattens them into ordinary text.
function prepareElements(xml,parts) {
  const math='http://schemas.openxmlformats.org/officeDocument/2006/math';
  function marker(kind,style,text){
    const node=xml.createElementNS(w,'w:'+kind),prop=xml.createElementNS(w,'w:'+kind+'Pr');
    const name=xml.createElementNS(w,'w:'+kind+'Style');name.setAttributeNS(w,'w:val',style);
    prop.append(name);node.append(prop);
    const run=kind==='r'?node:xml.createElementNS(w,'w:r'),value=xml.createElementNS(w,'w:t');
    value.textContent=text;run.append(value);if(run!==node)node.append(run);
    return node;
  }
  for(const equation of Array.from(xml.getElementsByTagNameNS(math,'oMath'))){
    try {
      const mml=new XMLSerializer().serializeToString(omml2mathml(equation));
      equation.replaceWith(marker('r','NativeEquation',MathMLToLaTeX.convert(mml)));
    } catch {
      // An unsupported equation should not prevent importing the surrounding document.
      equation.replaceWith(marker('r','DefaultParagraphFont',equation.textContent));
    }
  }
  for(const block of Array.from(xml.getElementsByTagNameNS(math,'oMathPara'))){
    const runs=Array.from(block.children).filter(node=>node.namespaceURI===w);
    if(block.parentNode.localName==='p')block.replaceWith(...runs);
    else {const p=xml.createElementNS(w,'w:p');p.append(...runs);block.replaceWith(p)}
  }
  for(const control of Array.from(xml.getElementsByTagNameNS(w,'sdt'))){
    const gallery=child(child(child(control,'sdtPr'),'docPartObj'),'docPartGallery');
    if(val(gallery)==='Table of Contents')control.replaceWith(marker('p','NativeContents','目录'));
  }
  const numbering=parts['word/numbering.xml'];
  if(numbering){
    const document=new DOMParser().parseFromString(strFromU8(numbering),'application/xml');
    const levels=new Map(),instances=new Map();
    for(const list of document.getElementsByTagNameNS(w,'abstractNum')){
      const id=list.getAttributeNS(w,'abstractNumId');
      for(const level of list.getElementsByTagNameNS(w,'lvl')){
        const fmt=val(child(level,'numFmt')),symbol=val(child(level,'lvlText'));
        const ordered={upperLetter:'A',lowerLetter:'a',upperRoman:'I',lowerRoman:'i'}[fmt];
        const bullet=fmt==='bullet'?({'▪':'square','○':'circle'})[symbol]:null;
        if(ordered||bullet)levels.set(id+'/'+level.getAttributeNS(w,'ilvl'),ordered||bullet);
      }
    }
    for(const num of document.getElementsByTagNameNS(w,'num'))instances.set(num.getAttributeNS(w,'numId'),val(child(num,'abstractNumId')));
    for(const props of xml.getElementsByTagNameNS(w,'numPr')){
      const key=instances.get(val(child(props,'numId')))+'/'+(val(child(props,'ilvl'))||'0');
      if(levels.has(key))props.parentNode.parentNode.append(marker('r','NativeListMarker',levels.get(key)));
    }
  }
  for(const br of Array.from(xml.getElementsByTagNameNS(w,'br'))){
    if(br.getAttributeNS(w,'type')!=='page')continue;
    const p=br.parentNode.parentNode;
    if(p.localName==='p'&&p.getElementsByTagNameNS(w,'r').length===1&&br.parentNode.children.length===1)
      p.replaceWith(marker('p','NativePageBreak','分页符'));
  }
}

// Mammoth handles list nesting, table spans, relationships and embedded images.
// Map direct Word formatting that its default semantic HTML would discard.
function taggedStyles(parts) {
  const parser = new DOMParser();
  const path = 'word/document.xml';
  if (!parts[path]) throw Error('文件缺少 Word 正文');
  const xml = parser.parseFromString(strFromU8(parts[path]), 'application/xml');
  prepareElements(xml,parts);
  const stylesPart=parts['word/styles.xml'];
  const styles=stylesPart?parser.parseFromString(strFromU8(stylesPart),'application/xml'):null;
  const paragraphStyles=new Map(Array.from(styles?.getElementsByTagNameNS(w,'style')||[])
    .filter(style=>style.getAttributeNS(w,'type')==='paragraph')
    .map(style=>[style.getAttributeNS(w,'styleId'),style]));
  const defaultStyle=Array.from(paragraphStyles.values()).find(style=>style.getAttributeNS(w,'default')==='1');
  function paragraphSpacing(style, direct, field) {
    if(direct?.hasAttributeNS(w,field))return direct.getAttributeNS(w,field);
    const seen=new Set();
    for(let current=style;current&&!seen.has(current);current=paragraphStyles.get(val(child(current,'basedOn')))){
      seen.add(current);
      const spacing=child(child(current,'pPr'),'spacing');
      if(spacing?.hasAttributeNS(w,field))return spacing.getAttributeNS(w,field);
    }
    return null;
  }
  const table = [], indices = new Map(), styleMap = ["table[style-name='Magic Layout Columns'] => table.native-columns:fresh",'r.NativeListMarker => span.native-list-marker:fresh','r.NativeEquation => span.native-equation:fresh','p.NativeContents => div.native-contents:fresh','p.NativePageBreak => div.native-break:fresh','u => u', 'highlight => mark', 'p.Title => h1:fresh','p.MagicCode => pre:fresh','p.MagicQuote => blockquote > p:fresh','p.MagicCallout => div.callout > p:fresh'];
  for (const kind of ['p', 'r']) {
    for (const node of xml.getElementsByTagNameNS(w, kind)) {
      let props = child(node, kind + 'Pr');
      if (!props && kind==='p' && defaultStyle) {
        props=xml.createElementNS(w,'w:pPr');node.prepend(props);
      }
      if (!props) continue;
      const style = child(props, kind + 'Style');
      let tag, css = {};
      if (kind === 'p') {
        if (child(props, 'numPr')) continue;
        const styleId=val(style);
        // Leave semantic list and custom block styles under Mammoth's control.
        const standard=!styleId||/^(Normal|Title|Subtitle|Caption|Heading\s*[1-6]|标题\s*[1-6])$/i.test(styleId);
        const definition=standard?(paragraphStyles.get(styleId)||defaultStyle):null;
        const align = val(child(props, 'jc'));
        const indents=child(props,'ind');
        const indent=indents?.getAttributeNS(w,'left');
        const spacing=child(props,'spacing');
        for(const [property,node,key] of [['marginRight',indents,'right'],['textIndent',indents,'firstLine']]){
          if(node?.hasAttributeNS(w,key))css[property]=Number(node.getAttributeNS(w,key))/20+'pt';
        }
        if(indents?.hasAttributeNS(w,'hanging'))css.textIndent=-Number(indents.getAttributeNS(w,'hanging'))/20+'pt';
        if(indent>0)css.marginLeft=(Number(indent)/220)+'em';
        for(const [field,property] of [['before','marginTop'],['after','marginBottom']]){
          const value=paragraphSpacing(definition,spacing,field);
          if(value!=null)css[property]=Number(value)/20+'pt';
        }
        const line=paragraphSpacing(definition,spacing,'line'),rule=paragraphSpacing(definition,spacing,'lineRule');
        if(line>0&&(!rule||rule==='auto'))css.lineHeight=String(Number(line)/240);
        if(['center','end','right','both','left','start'].includes(align)) css.textAlign = ({both:'justify',end:'right',start:'left'})[align] || align;
        if (!Object.keys(css).length || ['MagicCode','MagicQuote','MagicCallout'].includes(val(style))) continue;
        const heading = /^(?:Heading|标题)\s*([1-6])$/i.exec(val(style) || '');
        tag = heading ? 'h' + heading[1] : styleId==='Title'?'h1':'p';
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
  const layout={};
  const section=child(child(xml.documentElement,'body'),'sectPr');
  const page=child(section,'pgSz'),margin=child(section,'pgMar');
  if(page?.getAttributeNS(w,'orient')==='landscape')layout.orientation='landscape';
  if(margin){
    const sides=['left','right','top','bottom'].map(side=>Number(margin.getAttributeNS(w,side)));
    const preset={737:'narrow',1440:'normal',1814:'wide'}[sides[0]];
    if(preset&&sides.every(value=>value===sides[0]))layout.paperMargin=preset;
  }
  if(styles){
    const defaults=child(styles.documentElement,'docDefaults');
    const size=Number(val(child(child(child(defaults,'rPrDefault'),'rPr'),'sz')))/2;
    if([9,10,11,12,14,16,18].includes(size))layout.baseFontSize=size;
    const spacing=child(child(child(defaults,'pPrDefault'),'pPr'),'spacing');
    if(spacing?.hasAttributeNS(w,'after')){
      const gap=Number(spacing.getAttributeNS(w,'after'))/20;
      if([0,4,6,12].includes(gap))layout.paragraphGap=gap;
    }
  }
  return {table,styleMap,layout};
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
    const {table, styleMap,layout} = taggedStyles(parts);
    const result = await mammoth.convertToHtml({arrayBuffer: zipSync(parts, {level: 0}).buffer},
      {styleMap, includeEmbeddedStyleMap: false, ignoreEmptyParagraphs: false});
    const template = document.createElement('template');
    template.innerHTML = result.value;
    for (const el of template.content.querySelectorAll('[class^=fmt]')) {
      Object.assign(el.style, table[Number(el.className.slice(3))]);
    }
    for(const el of template.content.querySelectorAll('.native-list-marker')){
      const list=el.closest('ol,ul');
      if(list?.tagName==='OL')list.setAttribute('type',el.textContent);
      if(list?.tagName==='UL')list.style.listStyleType=el.textContent;
      el.remove();
    }
    for(const el of template.content.querySelectorAll('.native-equation'))el.dataset.latex=el.textContent;
    for(const el of template.content.querySelectorAll('.native-contents'))el.setAttribute('data-contents','');
    for(const el of template.content.querySelectorAll('.native-break'))el.setAttribute('data-page-break','');
    for(const el of template.content.querySelectorAll('div.callout'))el.setAttribute('data-callout','');
    for(const input of template.content.querySelectorAll('p > input[type=checkbox]:first-child')){
      const paragraph=input.parentElement,item=document.createElement('li'),list=document.createElement('ul');
      list.dataset.type='taskList';item.dataset.type='taskItem';item.dataset.checked=String(input.checked);
      const previous=paragraph.previousElementSibling;
      input.remove();paragraph.replaceWith(list);list.append(item);item.append(paragraph);
      if(previous?.matches('ul[data-type=taskList]')){previous.append(item);list.remove()}
    }
    for(const table of template.content.querySelectorAll('table.native-columns')){
      if(table.rows.length!==1||![2,3].includes(table.rows[0].cells.length))continue;
      const group=document.createElement('div');group.dataset.layoutColumns='';
      for(const cell of table.rows[0].cells){
        const column=document.createElement('div');column.dataset.layoutColumn='';
        column.append(...Array.from(cell.childNodes));group.append(column);
      }
      table.replaceWith(group);
    }
    return {...generateJSON(template.innerHTML, extensions),attrs:layout};
  } catch (error) {
    throw new Error('无法导入 Word 文档：' + error.message);
  }
}
