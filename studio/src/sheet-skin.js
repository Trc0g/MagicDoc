import css from './sheet-skin.css?inline';

// The native controls already know how to handle range selection, undo, edit
// locks and collaborative changes. Move the live nodes, not copies of them.
const groups=[
 [[['undo','撤销'],['redo','重做']],[['copystyle','格式刷'],['clear','清除']]],
 [[['field-fontname','字体'],['field-fontsize','字号'],['borders','边框']],[['bold','加粗'],['italic','斜体'],['underline','下划线'],['strikeout','删除线'],['fontcolor','文字颜色'],['fillparag','填充颜色']]],
 [[['table-tpl','表格样式',1]],[['condformat','条件格式',1]]],
 [[['top','顶端对齐'],['middle','垂直居中'],['wrap','换行',1]],[['align-left','左对齐'],['align-center','居中'],['align-right','右对齐'],['merge','合并',1]]],
 [[['format','数字格式']],[['percents','百分比'],['comma','千位分隔符'],['digit-dec','减少小数位'],['digit-inc','增加小数位']]],
 [[['@filter','筛选',1],['@freeze','冻结',1],['formula','求和',1]],[['@sort','排序',1],['@data','数据',1],['@protect','保护',1]]],
 [[['@insert','插入',1],['@chart','图表',1]],[['@image','图片',1],['@pivot','透视表',1]]],
 [[['@xlsx','下载表格',1]],[['@pdf','导出 PDF',1]]],
 [[['print','打印',1]],[['save','保存',1]]],
];
const links={
 freeze:['view','slot-btn-freeze','#btn-freeze-panes'],sort:['data','slot-btn-custom-sort','#btn-custom-sort'],data:['data',null,'#btn-menu-table'],filter:['data','use:#btn-autofilter','#btn-autofilter'],protect:['protect',null,'#btn-lock'],
 insert:['ins',null,'#btn-inserttable'],chart:['ins','slot-btn-inschart','#btn-insertchart'],image:['ins','slot-btn-insimage','#btn-insertimage'],pivot:['ins','use:#btn-big-pivot-sum','#btn-big-pivot-sum'],
 xlsx:[null,null,'#btn-save'],pdf:[null,null,'#btn-print']
};
function paintGrid(api){
 const seen=new Map();
 function paint(){const ws=api.wb?.getWorksheet?.(),s=ws?.settings;if(!s)return;
  if(!seen.has(s)){const undo=[];seen.set(s,undo);
   const set=(obj,key,hex)=>{const old=obj?.[key];if(!old||typeof old!=='object')return;const col=Object.assign(Object.create(Object.getPrototypeOf(old)),old,{r:hex>>16,g:hex>>8&255,b:hex&255});obj[key]=col;undo.push(()=>obj[key]=old)};
   set(s,'activeCellBorderColor',0x2869ff);set(s.cells?.defaultState,'border',0xdfe3eb);
   (s.header?.style||[]).forEach((h,i)=>{set(h,'background',[0xf3f4f6,0xe7edfc,0xe8ebef][i]??0xf3f4f6);set(h,'border',i?0x85a7fd:0xdfe3eb);set(h,'color',0x323a46)});
  }
  ws.draw?.();ws._drawSelection?.();
 }
 paint();api.asc_registerCallback('asc_onActiveSheetChanged',paint);
 return ()=>{api.asc_unregisterCallback?.('asc_onActiveSheetChanged',paint);for(const list of seen.values())for(const undo of list)undo();api.wb?.getWorksheet?.()?.draw?.()};
}
export function sheetSkin(win){
 const doc=win.document,api=win.Asc.editor,home=doc.querySelector('#toolbar section[data-tab=home]');
 let cleanup=()=>{},enabled=false;
 function mode(on){if(on===enabled)return;enabled=on;if(!on){cleanup();return}
  const style=doc.createElement('style');style.textContent=css;doc.head.append(style);
  doc.documentElement.classList.add('yun-sheet');
  const bar=doc.createElement('div');bar.className='yun-groups';bar.setAttribute('aria-label','表格格式工具栏');home.prepend(bar);
  const restore=[];
  function jump(tab,slot){doc.querySelector(`#toolbar a[data-tab="${tab}"]`)?.click();if(slot)win.requestAnimationFrame(()=>{if(slot.startsWith('use:')){doc.querySelector(`section[data-tab="${tab}"] button use[href="${slot.slice(4)}"]`)?.closest('button:not(:disabled)')?.click();return}const el=doc.getElementById(slot);(el?.querySelector('button.dropdown-toggle:not(:disabled)')||el?.querySelector('button:not(:disabled)'))?.click()})}
  for(const pair of groups){const group=doc.createElement('div');group.className='yun-group';bar.append(group);
   for(const line of pair){const row=doc.createElement('div');row.className='yun-tool-row';group.append(row);
    for(const [key,label,show] of line){if(key.startsWith('@')){
      const id=key.slice(1),[tab,slot,icon]=links[id],btn=doc.createElement('button');btn.type='button';btn.className='yun-shortcut';btn.title=label;
      const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg'),use=doc.createElementNS(svg.namespaceURI,'use');svg.setAttribute('class','icon uni-scale');use.setAttribute('href',icon);svg.append(use);btn.append(svg,doc.createTextNode(label));btn.addEventListener('mousedown',e=>e.preventDefault());btn.onclick=()=>tab?jump(tab,slot):api.asc_DownloadAs(new win.Asc.asc_CDownloadOptions(win.Asc.c_oAscFileType[id.toUpperCase()]));row.append(btn);continue;
     }
     const el=doc.getElementById(key.startsWith('field-')?'slot-'+key:'slot-btn-'+key);if(!el)continue;
     const anchor=doc.createComment('studio:'+key);el.before(anchor);row.append(el);
     const btn=el.querySelector('button');const old=btn?.getAttribute('aria-label');
     if(btn)btn.setAttribute('aria-label',label);
     let caption;if(show&&btn){caption=doc.createElement('span');caption.className='yun-label';caption.textContent=label;btn.insertBefore(caption,btn.querySelector('.inner-box-caret'))}
     restore.push(()=>{caption?.remove();if(btn){if(old===null)btn.removeAttribute('aria-label');else btn.setAttribute('aria-label',old)}anchor.replaceWith(el)});
    }
   }
  }
  const unpaint=paintGrid(api);
  const resize=()=>win.requestAnimationFrame(()=>api.asc_Resize?.());
  const ob=new win.ResizeObserver(resize);ob.observe(doc.querySelector('#editor_sdk'));resize();
  cleanup=()=>{ob.disconnect();restore.reverse().forEach(f=>f());bar.remove();style.remove();doc.documentElement.classList.remove('yun-sheet');unpaint();win.dispatchEvent(new win.Event('resize'));resize()};
 }
 return {mode,dispose:()=>mode(false)};
}
