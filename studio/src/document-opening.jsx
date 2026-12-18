import React from 'react';
import {FileText, FileWarning} from 'lucide-react';
import './document-opening.css';

export function DocumentOpening({error,message}) {
  const Icon = error ? FileWarning : FileText;
  return <main className="document-opening">
    <div className="document-opening-content" role={error ? 'alert' : 'status'}>
      <span className="document-opening-icon" aria-hidden="true"><Icon size={28} strokeWidth={1.5}/></span>
      <p>{error || message || '正在打开文档…'}</p>
      {error
        ? <a href="/studio/">返回工作台</a>
        : <span className="document-opening-track" aria-hidden="true"/>}
    </div>
  </main>;
}
