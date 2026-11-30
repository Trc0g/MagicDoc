import {sheetSkin} from './sheet-skin';
// Adapter for the pinned Euro-Office desktop editors. Keep their document,
// collaboration session, input element, native dialogs and save pipeline alive.
const compactCSS=`
#app-title,#toolbar,#left-menu,#right-menu,#statusbar,#viewport-hbox-layout>.layout-resizer{display:none!important}
#viewport{top:0!important;bottom:0!important;height:100%!important;border:0!important}
#viewport-vbox-layout>.middle{top:0!important;bottom:0!important;height:100%!important}
#editor-container{left:0!important;width:100%!important}
#viewport-hbox-layout{top:0!important}
#viewport,#viewport-vbox-layout,#viewport-vbox-layout>.middle{background:#f3f4f6!important}
.yun-title-hint{position:fixed;z-index:2;pointer-events:none;font:600 30px/1.25 "PingFang SC","Microsoft YaHei",sans-serif;color:#cdd0d5;white-space:nowrap}
`;
export function connect(frame,onState){
 let previous, dispose=()=>{},timer,attempts=0;
 const search=()=>{
  try{
   const host=frame.contentWindow, child=host?.document.querySelector('iframe[name="frameEditor"]')?.contentWindow;
   const api=child?.editor || child?.Asc?.editor, file=host?.config?.document;
   const nativeMobile=host?.config?.type==='mobile';
   if(!child || !file || !child.document.querySelector('canvas') || (!nativeMobile && file.fileType==='docx'&&!api?.WordControl?.m_oLogicDocument))return retry();
   const sheet=!nativeMobile&&file.fileType==='xlsx';
   if(sheet&&(!api?.wb?.getWorksheet?.()||!child.document.querySelector('#toolbar section[data-tab=home] #slot-btn-bold button')))return retry();
   const sheetUI=sheet?sheetSkin(child):null;
   const custom=sheet||(!nativeMobile&&file.fileType==='docx'&&typeof api?.put_TextPrBold==='function');
   previous=child.document.createElement('style');previous.id='yunpage-compact';child.document.head.appendChild(previous);
   let enabled=false,oldRulers,callbacks=[],hintTimer=0,hint=null;
   const change=(key,val)=>onState({[key]:val});
   const reg=(name,fn)=>{api.asc_registerCallback(name,fn);callbacks.push([name,fn])};
   const resize=()=>{child.dispatchEvent(new child.Event('resize'));child.requestAnimationFrame(()=>api?.Resize?.())};
   const mode=(v)=>{
     if(!custom||v===enabled)return;enabled=v;if(sheet){sheetUI.mode(v);return}previous.textContent=v?compactCSS:'';
     if(v){oldRulers=api.asc_GetViewRulers?.();api.asc_SetViewRulers?.(false)}
     else if(oldRulers!==undefined)api.asc_SetViewRulers?.(oldRulers);
     resize();
   };
   const focus=()=>{child.focus();api?.asc_enableKeyEvents?.(true);child.document.querySelector('#area_id')?.focus({preventScroll:true})};
   if(sheet)mode(true);
   if(custom&&!sheet){
    for(const [event,key] of Object.entries({asc_onBold:'bold',asc_onItalic:'italic',asc_onUnderline:'underline',asc_onStrikeout:'strike',asc_onCanUndo:'undo',asc_onCanRedo:'redo',asc_onFontSize:'size',asc_onParaStyleName:'style'}))reg(event,v=>change(key,v));
    reg('asc_onFontFamily',v=>change('font',v?.get_Name?.()||''));
    const props=api.get_TextProps?.()?.get_TextPr?.();
    if(props)onState({bold:props.get_Bold?.(),italic:props.get_Italic?.(),underline:props.get_Underline?.(),size:props.get_FontSize?.(),font:props.get_FontFamily?.()?.get_Name?.()});
    mode(true);
    const model=api.WordControl.m_oLogicDocument;
    // A visual hint only: never write prompt text into the saved document.
    if(model.Content?.length===1&&model.Content[0]?.IsEmpty?.()){
      hint=child.document.createElement('span');hint.className='yun-title-hint';hint.textContent='请输入标题';hint.setAttribute('aria-hidden','true');child.document.body.appendChild(hint);
      const place=()=>{if(model.Content?.length!==1||!model.Content[0]?.IsEmpty?.()){hint.remove();clearInterval(hintTimer);return}
        const r=child.document.querySelector('#id_target_cursor')?.getBoundingClientRect();
        hint.hidden=!enabled||!r||r.top<0||!r.height;if(!hint.hidden){hint.style.left=(r.left+3)+'px';hint.style.top=(r.top-2)+'px'}};
      place();hintTimer=setInterval(place,160);
    }
   }
   const modified=()=>change('dirty',host.document.title.startsWith('*'));const watcher=new MutationObserver(modified);
   const titleNode=host.document.querySelector('title');if(titleNode)watcher.observe(titleNode,{subtree:true,characterData:true,childList:true});
   const bridge={mode,focus,run(method,...args){if(typeof api?.[method]!=='function')throw Error('当前编辑器不支持此操作');api[method](...args);focus()},color(hex){const c=new child.Asc.asc_CColor();const n=parseInt(hex.slice(1),16);c.put_r(n>>16);c.put_g(n>>8&255);c.put_b(n&255);api.put_TextColor(c);focus()},
    exportAs(type){api.asc_DownloadAs(new child.Asc.asc_CDownloadOptions(child.Asc.c_oAscFileType[type]))},native:()=>mode(false)};
   onState({ready:true,failed:false,custom,sheet,bridge,undo:api?.asc_getCanUndo?.()||false,redo:api?.asc_getCanRedo?.()||false,dirty:host.document.title.startsWith('*')});
   dispose=()=>{sheetUI?.dispose();clearInterval(hintTimer);hint?.remove();watcher.disconnect();for(const [n,f] of callbacks)api.asc_unregisterCallback?.(n,f);previous?.remove()};
  }catch(e){retry()}
 };
 function retry(){if(++attempts<320)timer=setTimeout(search,180);else onState({failed:true})}
 search();return ()=>{clearTimeout(timer);dispose()};
}
