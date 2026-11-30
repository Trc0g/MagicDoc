/* SPDX-License-Identifier: AGPL-3.0-only */
define([],function(){
    'use strict';
    function el(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text)n.textContent=text;return n;}
    function table(panel,insert,custom){
        const size=10,caption=el('div','md-grid-caption','选择行列'),grid=el('div','md-grid-cells');
        panel.classList.add('md-table-picker');panel.setAttribute('aria-label','插入表格');
        caption.setAttribute('aria-live','polite');panel.append(caption,grid);
        function paint(i){
            const r=Math.floor(i/size),c=i%size;
            caption.textContent=(r+1)+' × '+(c+1);
            for(let k=0;k<grid.children.length;k++)grid.children[k].classList.toggle('marked',Math.floor(k/size)<=r&&k%size<=c);
        }
        for(let i=0;i<size*size;i++){
            const b=el('button'),r=Math.floor(i/size),c=i%size;
            b.type='button';b.tabIndex=i?-1:0;b.setAttribute('role','menuitem');b.setAttribute('aria-label',(r+1)+' 行 '+(c+1)+' 列');
            b.onpointerenter=b.onfocus=()=>paint(i);b.onclick=()=>insert(c+1,r+1);
            b.onkeydown=e=>{
                const last=size*size-1,next={ArrowLeft:c?i-1:undefined,ArrowRight:c<size-1?i+1:i,ArrowDown:r<size-1?i+size:i,ArrowUp:r?i-size:i,Home:0,End:last}[e.key];
                if(next!==undefined){e.preventDefault();e.stopPropagation();grid.children[next].focus();}
            };
            grid.append(b);
        }
        const b=el('button','md-grid-custom','自定义行列…');b.type='button';b.setAttribute('role','menuitem');b.onclick=custom;panel.append(b);
    }
    function shapes(panel,collection,insert){
        panel.classList.add('md-shape-picker');panel.setAttribute('aria-label','插入形状');
        const types=g=>g.get('groupStore').models;
        const priority=g=>types(g).some(s=>s.get('data').shapeType==='line')?0:types(g).some(s=>s.get('data').shapeType==='round1Rect')?1:2;
        for(const group of [...collection.models].sort((a,b)=>priority(a)-priority(b))){
            const grid=el('div','md-shape-cells');
            panel.append(el('div','md-shape-title',priority(group)===0?'线条':group.get('groupName')),grid);
            for(const rec of types(group)){
                const id=rec.get('data').shapeType,b=el('button'),name=rec.get('tip');
                const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),use=document.createElementNS(svg.namespaceURI,'use');
                svg.setAttribute('aria-hidden','true');svg.setAttribute('class','icon uni-scale');use.setAttribute('href','#svg-icon-'+id);svg.append(use);
                b.type='button';b.setAttribute('role','menuitem');b.setAttribute('aria-label',name);b.title=name;b.dataset.shape=id;b.append(svg);
                b.onclick=()=>insert(id);grid.append(b);
            }
        }
    }
    return {table,shapes};
});
