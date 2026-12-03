import React, {useSyncExternalStore} from 'react';
import {Check, Monitor, Moon, Sun} from 'lucide-react';
import {Action, Popup} from './ui';

const options = [['system','跟随系统',Monitor],['light','浅色',Sun],['dark','深色',Moon]];
function subscribe(callback) {
  window.addEventListener('magicdoc:appearance', callback);
  return () => window.removeEventListener('magicdoc:appearance', callback);
}

export function AppearancePicker() {
  const mode = useSyncExternalStore(subscribe, window.magicdocAppearance.get);
  const [, label, Icon] = options.find(([key]) => key === mode);
  return <Popup align="end" className="appearance-picker" trigger={
    <button className="tool appearance-trigger" aria-label="外观" title={'外观 · ' + label}><Icon size={16}/></button>
  }>
    <h4>外观</h4>
    {options.map(([key,name,Glyph]) => <Action key={key} selected={key === mode} onClick={()=>window.magicdocAppearance.set(key)}>
      <Glyph/>{name}{key === mode && <Check className="appearance-check"/>}
    </Action>)}
  </Popup>;
}
