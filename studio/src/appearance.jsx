import React, {useSyncExternalStore} from 'react';
import {Check, Moon, Sun, SunMoon} from 'lucide-react';
import {Action, Popup} from './ui';

const options = [['system','跟随系统',SunMoon],['light','明亮模式',Sun],['dark','黑暗模式',Moon]];
function subscribe(callback) {
  window.addEventListener('magicdoc:appearance', callback);
  return () => window.removeEventListener('magicdoc:appearance', callback);
}

export function AppearancePicker({menuClassName = '', side = 'bottom', align = 'end'} = {}) {
  const mode = useSyncExternalStore(subscribe, window.magicdocAppearance.get);
  const current = options.find(([key]) => key === mode) || options[0];
  const CurrentIcon = current[2];
  return <Popup side={side} align={align} className={'appearance-picker ' + menuClassName} trigger={
    <button type="button" className="tool appearance-trigger" aria-label={'外观：' + current[1]} title={'外观：' + current[1]}>
      <CurrentIcon size={16} strokeWidth={1.75} aria-hidden="true"/>
    </button>
  }>
    {options.map(([key,name,Glyph]) => <Action key={key} selected={key === mode} onClick={()=>window.magicdocAppearance.set(key)}>
      <Glyph/>{name}{key === mode && <Check className="appearance-check"/>}
    </Action>)}
  </Popup>;
}
