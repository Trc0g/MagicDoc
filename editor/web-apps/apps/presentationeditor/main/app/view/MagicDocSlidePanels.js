/* SPDX-License-Identifier: AGPL-3.0-only */
define([],function(){
    'use strict';
    // Six accent colors in OOXML order, followed by the background and foreground.
    const themes = [
        ['默认','4472C4 5DBEAC 0089FF 6C3BCF FB8C00 E53935','F2F2F2','222222'],
        ['橙色','F0A22E A5644E B58B80 C3986D A19574 C17529','F5F1EF','885F50'],
        ['暗黑','6089CD 37A4D0 5AADA8 EBAF42 D67B25 CA6042','1D2123','E7E7E7'],
        ['墨桃','BA55D3 8CB17C 2C7050 F3B9B9 DB7B7C D0C69B','151C19','E7E7E7'],
        ['紫罗兰','AD84C6 8784C7 5D739A 6997AF 84ACB6 6F8183','E6E3E6','4A5C7B'],
        ['新视点','F07F09 9F2936 1B587C 4E8542 604878 C19859','EBE8DF','164663']
    ];
    function mount(view,ctl,layoutName){
        let panel,anchor,body,title,frame,api,lastState;
        const root=document.documentElement;
        const props=()=>view.api?.getSelectedElements().find(item=>item.get_ObjectType()===Asc.c_oAscTypeSelectElement.Slide)?.get_ObjectValue();
        function el(tag,parent,text){const n=document.createElement(tag);if(text)n.textContent=text;parent.append(n);return n;}
        function section(text){
            const d=el('details',body);d.open=true;el('summary',d,text);return d;
        }
        function button(parent,text,fn,disabled){
            const b=el('button',parent,text);b.type='button';b.disabled=!!disabled;b.onclick=()=>{fn();schedule();};return b;
        }
        function select(parent,label,entries,value,fn,disabled){
            const s=el('select',parent);s.setAttribute('aria-label',label);s.disabled=!!disabled;
            for(const [val,name] of entries)s.add(new Option(name,val));
            s.value=value;if(s.selectedIndex<0){s.add(new Option('当前设置','current',false,true));}
            s.onchange=()=>{fn(s.value);schedule();};return s;
        }
        function row(parent,text){const r=el('label',parent);el('span',r,text);return r;}
        function color(parent,label,value,apply,locked){
            const c=el('input',row(parent,label));c.type='color';c.setAttribute('aria-label',label);c.value=value;c.disabled=locked;
            c.onchange=()=>apply(c.value.slice(1));return c;
        }
        function colorHex(c,fallback){
            return c?'#'+Common.Utils.ThemeColor.getHexColor(c.get_r(),c.get_g(),c.get_b()):fallback;
        }
        function setFill(type,colors){
            const p=new Asc.CAscSlideProps(),fill=new Asc.asc_CShapeFill();
            fill.put_type(type);
            if(type===Asc.c_oAscFill.FILL_TYPE_GRAD){
                const grad=new Asc.asc_CFillGrad();grad.put_grad_type(Asc.c_oAscFillGradType.GRAD_LINEAR);
                grad.put_linear_angle(0);grad.put_positions([0,100000]);grad.put_colors(colors.map(c=>Common.Utils.ThemeColor.getRgbColor(c)));fill.put_fill(grad);
            }else{
                const solid=new Asc.asc_CFillSolid();solid.put_color(Common.Utils.ThemeColor.getRgbColor(colors[0]));fill.put_fill(solid);
            }
            p.put_background(fill);view.api.SetSlideProps(p);
        }
        function format(pr){
            const types=Asc.c_oAscFill, layouts=PE.getCollection('SlideLayouts').models;
            const area=section('幻灯片版式'),entry=layouts.find(m=>m.get('data').idx===pr.get_LayoutIndex());
            if(entry){const img=el('img',area);img.src=entry.get('imageUrl');img.alt='当前版式预览';}
            select(area,'幻灯片版式',layouts.map(m=>[m.get('data').idx,layoutName(m)]),pr.get_LayoutIndex(),idx=>ctl.onChangeSlide(Number(idx)),pr.get_LockLayout());
            const bg=section('背景填充'), fill=pr.get_background(), fillType=fill?.get_type(), inner=fill?.get_fill(), locked=pr.get_LockBackground();
            const changeImage=()=>view.api.ChangeSlideImageFromFile(Asc.c_oAscFillBlipType.STRETCH);
            select(row(bg,'类型'),'背景类型',[[types.FILL_TYPE_SOLID,'纯色填充'],[types.FILL_TYPE_GRAD,'渐变填充'],[types.FILL_TYPE_BLIP,'图片填充']],
                fillType===types.FILL_TYPE_NOFILL?types.FILL_TYPE_SOLID:fillType,v=>{
                    const type=Number(v);if(type===types.FILL_TYPE_BLIP){changeImage();schedule(true);}
                    else setFill(type,type===types.FILL_TYPE_GRAD?['4472C4','FFFFFF']:['FFFFFF']);
                },locked);
            if(fillType===types.FILL_TYPE_BLIP)button(bg,'选择图片',changeImage,locked);
            else if(fillType===types.FILL_TYPE_GRAD){
                const stops=inner?.get_colors?.()||[],first=colorHex(stops[0],'#4472c4'),last=colorHex(stops[stops.length-1],'#ffffff');
                color(bg,'起始颜色',first,v=>setFill(fillType,[v,last.slice(1)]),locked);
                color(bg,'结束颜色',last,v=>setFill(fillType,[first.slice(1),v]),locked);
            }else color(bg,'颜色',colorHex(inner?.get_color?.(),'#ffffff'),v=>setFill(types.FILL_TYPE_SOLID,[v]),locked);
            button(bg,'应用于全部',()=>{const p=new Asc.CAscSlideProps();p.put_ApplyBackgroundToAll(true);view.api.SetSlideProps(p);},locked);
            const tr=section('过渡效果'), t=Asc.c_oAscSlideTransitionTypes, opt=Asc.c_oAscSlideTransitionParams;
            const effects=[[t.None,0,'无'],[t.Push,opt.Param_Right,'从右侧滑入'],[t.Push,opt.Param_Bottom,'从底部滑入'],[t.Push,opt.Param_Left,'从左侧滑入'],[t.Push,opt.Param_Top,'从上部滑入'],[t.SlideFade,opt.Param_Right,'从右侧滑入+淡出'],
                [t.SlideFade,opt.Param_Bottom,'从底部滑入+淡出'],[t.SlideFade,opt.Param_Left,'从左侧滑入+淡出'],[t.SlideFade,opt.Param_Top,'从上部滑入+淡出'],
                [t.Zoom,opt.Zoom_In,'前后缩放'],[t.Flip,opt.Param_Right,'向右翻转'],[t.Flip,opt.Param_Left,'向左翻转'],
                [t.Flip,opt.Param_Top,'向上翻转'],[t.Flip,opt.Param_Bottom,'向下翻转'],[t.Zoom,opt.Zoom_AndRotate,'平面旋转'],
                [t.Cube,opt.Param_Left,'向左翻转立方体'],[t.Cube,opt.Param_Right,'向右翻转立方体'],
                [t.Cube,opt.Param_Top,'向上翻转立方体'],[t.Cube,opt.Param_Bottom,'向下翻转立方体'],[t.Fade,opt.Fade_Smoothly,'淡出']];
            const transition=pr.get_transition(),type=transition?.get_TransitionType()||0,param=transition?.get_TransitionOption()||0;
            select(tr,'过渡效果',effects.map(([a,b,n])=>[a+','+b,n]),type+','+(type?param:0),value=>{
                const [a,b]=value.split(',').map(Number),change=new Asc.CAscSlideTransition();
                change.put_TransitionType(a);change.put_TransitionOption(b);const p=new Asc.CAscSlideProps();p.put_transition(change);view.api.SetSlideProps(p);
            },pr.get_LockTransition());
            button(tr,'应用于全部',()=>view.api.SlideTransitionApplyToAll(),pr.get_LockTransition());
            const size=section('幻灯片尺寸'), page=ctl.currentPageSize, ratio=page.width/page.height;
            select(size,'幻灯片尺寸',[[1,'全屏显示（16:9）'],[0,'标准（4:3）'],['advanced','自定义尺寸']],Math.abs(ratio-16/9)<.005?1:Math.abs(ratio-4/3)<.005?0:'advanced',
                v=>ctl.onSlideSize(null,{value:v==='advanced'?v:Number(v)}),view.btnSlideSize.isDisabled());
        }
        function theme(){
            const grid=el('div',section('主题配色'));grid.className='md-theme-cards';
            const current=view.api.getCurrentTheme()?.themeElements.clrScheme;
            for(const [name,accents,bg,fg] of themes){
                const b=button(grid,name,()=>{
                    if(view.btnColorSchemas.isDisabled())return;
                    const scheme=view.api.getCurrentTheme().themeElements.clrScheme.createDuplicate();
                    scheme.name=name;
                    function assign(index,hex){const n=parseInt(hex,16);scheme.colors[index]=AscFormat.CreateUniColorRGB(n>>16,(n>>8)&255,n&255);}
                    accents.split(' ').forEach((hex,i)=>assign(i,hex));assign(8,fg);assign(12,bg);
                    view.api.WordControl.m_oLogicDocument.changeColorScheme(scheme);
                    view.api.WordControl.m_oDrawingDocument.CheckGuiControlColors();schedule(true);
                },!current||view.btnColorSchemas.isDisabled());
                b.setAttribute('aria-pressed',String(current?.name===name));b.style.background='#'+bg;b.style.color='#'+fg;
                const strip=el('span',b);for(const hex of accents.split(' '))el('i',strip).style.background='#'+hex;
            }
        }
        function render(force){
            if(!body)return;
            const pr=props(),f=pr?.get_background(),t=pr?.get_transition(),layout=pr?.get_LayoutIndex();
            const fingerprint=JSON.stringify([title,view.api.getCurrentPage(),layout,f?.get_type(),f?.get_fill()?.get_color?.()?.get_hex?.(),
                f?.get_fill()?.get_colors?.()?.map(c=>c.get_hex()),t?.get_TransitionType(),t?.get_TransitionOption(),ctl.currentPageSize,
                pr?.get_LockBackground(),pr?.get_LockLayout(),pr?.get_LockTransition(),view.api.getCurrentTheme()?.themeElements.clrScheme.name,view.btnColorSchemas.isDisabled()]);
            if(!force&&lastState===fingerprint)return;lastState=fingerprint;
            const collapsed=new Set([...body.querySelectorAll('details:not([open])>summary')].map(n=>n.textContent));
            body.replaceChildren();if(title==='主题')theme();else if(pr)format(pr);
            for(const d of body.querySelectorAll('details'))if(collapsed.has(d.firstChild.textContent))d.open=false;
        }
        function schedule(force){cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>render(force===true));}
        function close(focus){
            if(!panel)return;panel.remove();panel=body=null;root.classList.remove('md-slide-panel-open');anchor.setAttribute('aria-expanded','false');
            if(focus)anchor.focus();view.api.Resize();cancelAnimationFrame(frame);
        }
        const escape=e=>{if(e.key==='Escape'&&panel&&!Common.Utils.ModalWindow.isVisible()){e.preventDefault();close(true);}};
        function open(name,b){
            if(panel&&anchor===b){close(true);return;}close();anchor=b;title=name;
            api=view.api;if(!api)return;
            panel=el('aside',document.body);panel.className='md-slide-properties';panel.setAttribute('aria-label',name);panel.setAttribute('oo_editor_input','true');
            const head=el('header',panel,name);const dismiss=button(head,'×',()=>close(true));dismiss.setAttribute('aria-label','关闭工具面板');
            body=el('div',panel);root.classList.add('md-slide-panel-open');anchor.setAttribute('aria-expanded','true');view.api.Resize();render(true);dismiss.focus();
        }
        let subscribed;
        const ready=()=>{api=view.api;if(api&&subscribed!==api){subscribed=api;api.asc_registerCallback('asc_onFocusObject',schedule);}};
        Common.NotificationCenter.on('app:ready',ready);if(view.api)ready();
        document.addEventListener('keydown',escape);
        return {open,close,destroy(){close();api?.asc_unregisterCallback('asc_onFocusObject',schedule);Common.NotificationCenter.off('app:ready',ready);document.removeEventListener('keydown',escape);}};
    }
    return {mount};
});
