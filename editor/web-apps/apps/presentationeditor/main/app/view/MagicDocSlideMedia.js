/* SPDX-License-Identifier: AGPL-3.0-only */
define([],function(){
    'use strict';
    const endpoint='/studio/api/slide-media/';
    function preview(file){
        // A preview is also the SDK's persistent identifier for the media part.
        const c=document.createElement('canvas');c.width=320;c.height=180;
        const ctx=c.getContext('2d');ctx.fillStyle='#26354a';ctx.fillRect(0,0,320,180);
        ctx.fillStyle='#fff';ctx.beginPath();ctx.moveTo(150,56);ctx.lineTo(150,100);ctx.lineTo(184,78);ctx.fill();
        ctx.font='16px system-ui, sans-serif';ctx.textAlign='center';ctx.fillText(file.name,160,140,288);
        return new Promise(resolve=>c.toBlob(resolve,'image/png'));
    }
    function uploadPoster(api,file){
        return new Promise((resolve,reject)=>AscCommon.UploadImageFiles([file],api.documentId,api.documentUserId,
            api.CoAuthoringApi.get_jwt(),api.documentShardKey,api.documentWopiSrc,api.documentUserSessionId,
            (error,urls)=>error===Asc.c_oAscError.ID.No&&urls?.length?resolve(urls[0]):reject(new Error('媒体预览上传失败'))));
    }
    function headers(api){return {Authorization:'Bearer '+api.CoAuthoringApi.get_jwt()};}
    function warn(text){Common.UI.warning({msg:text});}
    function choose(api,allowed){
        const input=document.createElement('input');input.type='file';input.accept='.mp4,.mp3';
        input.onchange=async()=>{
            const file=input.files[0];if(!file||!allowed())return;
            const ext=file.name.toLowerCase().split('.').pop();
            if(!['mp3','mp4'].includes(ext)||file.size>100*1024*1024){warn('请选择不超过 100 MiB 的 MP4 视频或 MP3 音频。');return;}
            const page=api.getCurrentPage();
            api.sync_StartAction(Asc.c_oAscAsyncActionType.BlockInteraction,Asc.c_oAscAsyncAction.UploadImage);
            try{
                const poster=await preview(file),url=await uploadPoster(api,new File([poster],'preview.png',{type:'image/png'}));
                const local=AscCommon.g_oDocumentUrls.getImageLocal(url),stem=local?.split('/').pop()?.replace(/\.png$/i,'');
                if(!/^[0-9a-f]{32}$/.test(stem))throw Error('无法关联媒体预览');
                const response=await fetch(endpoint+stem+'.'+ext,{method:'POST',headers:headers(api),body:file});
                if(!response.ok){const err=await response.json().catch(()=>({}));throw Error(err.error||'媒体上传失败');}
                const stored=await response.json();
                AscCommon.g_oDocumentUrls.addImageUrl(stored.preview,url);
                if(!allowed()||api.getCurrentPage()!==page)throw Error('当前幻灯片已更改，请重新插入媒体。');
                api.ImageLoader.LoadImagesWithCallback([url],()=>{
                    if(!allowed()||api.getCurrentPage()!==page)return;
                    const image={src:url,Image:{width:320,height:180}};
                    image[ext==='mp4'?'videoUrl':'audioUrl']=stored.name;
                    api.WordControl.m_oLogicDocument.addImages([image]);
                });
            }catch(e){warn(e.message);}finally{api.sync_EndAction(Asc.c_oAscAsyncActionType.BlockInteraction,Asc.c_oAscAsyncAction.UploadImage);}
        };
        input.click();
    }
    function playback(view){
        let dialog,request;
        function close(){request?.abort();request=null;if(dialog){const media=dialog.querySelector('audio,video');media.pause();URL.revokeObjectURL(media.src);dialog.remove();dialog=null;}}
        async function play(name){
            close();const api=view.api,controller=new AbortController();request=controller;
            try{
                const response=await fetch(endpoint+encodeURIComponent(name),{headers:headers(api),signal:controller.signal});
                if(!response.ok)throw Error('无法加载当前媒体');
                const blob=await response.blob();if(controller.signal.aborted)return;
                dialog=document.createElement('dialog');dialog.className='md-media-player';dialog.setAttribute('aria-label','媒体播放');
                const media=document.createElement(name.toLowerCase().endsWith('.mp4')?'video':'audio');
                media.controls=true;media.src=URL.createObjectURL(blob);const dismiss=document.createElement('button');
                dismiss.textContent='关闭';dismiss.onclick=close;dialog.append(media,dismiss);document.body.append(dialog);
                dialog.oncancel=e=>{e.preventDefault();close();};dialog.showModal();media.play().catch(()=>{});
            }catch(e){if(!controller.signal.aborted)warn(e.message);}
        }
        function hit(e){
            if(dialog||typeof view.api?.getCurrentPage!=='function')return;
            const w=view.api.WordControl, demo=w.DemonstrationManager;
            if(!demo?.Mode || !demo.Canvas || !demo.Transition?.Rect)return;
            const canvas=demo.Canvas, rect=canvas.getBoundingClientRect(),stage=demo.Transition.Rect,doc=w.m_oLogicDocument;
            if(!rect.width||!stage.w||!stage.h)return;
            const x=((e.clientX-rect.left)*canvas.width/rect.width-stage.x)*doc.GetWidthMM()/stage.w;
            const y=((e.clientY-rect.top)*canvas.height/rect.height-stage.y)*doc.GetHeightMM()/stage.h;
            const list=doc.GetSlide(demo.SlideNum)?.cSld?.spTree||[];
            const shape=[...list].reverse().find(s=>s.getMediaFileName?.()&&s.hitInInnerArea?.(x,y));
            if(shape){e.preventDefault();e.stopImmediatePropagation();if(e.type==='pointerdown')play(shape.getMediaFileName());}
        }
        function edit(e){
            if(!e.target.closest('#editor_sdk')||!view.api)return;
            const shape=view.api.WordControl.m_oLogicDocument.GetCurrentSlide()?.graphicObjects?.selectedObjects?.[0];
            const name=shape?.getMediaFileName?.();if(name){e.preventDefault();e.stopPropagation();play(name);}
        }
        for(const type of ['pointerdown','mousedown','mouseup','click'])window.addEventListener(type,hit,true);
        window.addEventListener('dblclick',edit,true);
        return ()=>{close();for(const type of ['pointerdown','mousedown','mouseup','click'])window.removeEventListener(type,hit,true);window.removeEventListener('dblclick',edit,true);};
    }
    return {choose,playback};
});
