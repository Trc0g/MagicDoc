import React, {useSyncExternalStore} from 'react';
import {Check, Monitor, Moon, Sun} from 'lucide-react';
import {Action, Popup} from './ui';

const options = [['system','跟随系统',Monitor],['light','浅色',Sun],['dark','深色',Moon]];
function subscribe(callback) {
  window.addEventListener('magicdoc:appearance', callback);
  return () => window.removeEventListener('magicdoc:appearance', callback);
}

export function AppearancePicker({menuClassName = ''} = {}) {
  const mode = useSyncExternalStore(subscribe, window.magicdocAppearance.get);
  return <Popup align="end" className={'appearance-picker ' + menuClassName} trigger={
    <button className="tool appearance-trigger" aria-label="外观" title="外观">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M10 8a5 5 0 0 0 7 7 7 7 0 1 1-7-7Z"/>
        <path d="M13 3v2m6 1-1.5 1.5M22 12h-2m-6-4a4 4 0 0 1 3 3"/>
      </svg>
    </button>
  }>
    <h4>外观</h4>
    {options.map(([key,name,Glyph]) => <Action key={key} selected={key === mode} onClick={()=>window.magicdocAppearance.set(key)}>
      <Glyph/>{name}{key === mode && <Check className="appearance-check"/>}
    </Action>)}
  </Popup>;
}
