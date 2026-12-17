import {Extension, Node} from '@tiptap/core';
import temml from 'temml';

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
