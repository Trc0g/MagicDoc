import React from 'react';
import * as Pop from '@radix-ui/react-popover';
import { FileText,Table2,Presentation,FileType2,ListChecks,ClipboardList,ChartColumn,NotebookPen,Files,FileCode2 } from 'lucide-react';
const glyphs={rich:FileText,md:FileCode2,docx:FileText,xlsx:Table2,pptx:Presentation,pdf:FileType2,meeting:NotebookPen,brief:ClipboardList,tasks:ListChecks,budget:ChartColumn};
const colors={rich:'#508cff',docx:'#3287ff',xlsx:'#09b87c',pptx:'#ff7843',pdf:'#fa5365',meeting:'#efa818',brief:'#7564eb',tasks:'#00b6ae',budget:'#3b9ae7'};
export function Glyph({kind,small=false}){let G=glyphs[kind]||Files;return <span className={'glyph '+(small?'sm':'')} style={{'--tone':colors[kind]||'#5778b7'}}><G size={small?15:20} strokeWidth={2.1}/></span>}
export const PRODUCT_NAME='即应文档';
export function Brand(){return <span className="brand"><svg viewBox="0 0 34 34" width="32" height="32" fill="none" aria-hidden="true"><path fill="#2465ee" d="M8 3h14l7 7-3 20H4z"/><path fill="#85b7ff" d="M22 3l7 7h-8z"/><path stroke="white" strokeWidth="2.4" d="M11.5 14.5H22m-11.5 5.2h9"/></svg>{PRODUCT_NAME}</span>}
export function Popup({trigger,children,side='bottom',align='start',className='',open,onOpenChange,anchorRef,onOpenAutoFocus}){return <Pop.Root open={open} onOpenChange={onOpenChange}>{anchorRef&&<Pop.Anchor virtualRef={anchorRef}/>}<Pop.Trigger asChild>{trigger}</Pop.Trigger><Pop.Portal><Pop.Content onOpenAutoFocus={onOpenAutoFocus} className={'popover '+className} side={side} align={align} sideOffset={8} collisionPadding={10} onCloseAutoFocus={e=>e.preventDefault()}>{children}</Pop.Content></Pop.Portal></Pop.Root>}
export function Action({children,onClick,disabled}){return <Pop.Close asChild><button className="action" disabled={disabled} onClick={onClick}>{children}</button></Pop.Close>}
export function Tool({icon:I,label,onClick,active,disabled,children,...props}){return <button type="button" className={'tool '+(active?'active':'')} title={label} aria-label={label} disabled={disabled} onMouseDown={e=>e.preventDefault()} onClick={onClick} {...props}>{I&&<I size={16} strokeWidth={1.65}/ >}{children}</button>}
