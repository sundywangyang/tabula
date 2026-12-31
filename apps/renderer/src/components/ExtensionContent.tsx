import { uiText } from '@tabula/core/locale';
import { useEffect, useState } from 'react';
export function renderPayload(payload: unknown): React.ReactNode {
  if (payload === null || payload === undefined) {
    return <div className="ext-panel-empty">{uiText("空数据")}</div>;
  }
  if (typeof payload === 'string') {
    return <div className="ext-panel-text">{payload}</div>;
  }
  if (typeof payload === 'object') {
    // 简单 key-value 展示
    const entries = Object.entries(payload as Record<string, unknown>);
    return (
      <div className="ext-panel-kv">
        {entries.map(([k, v]) => (
          <div key={k} className="ext-panel-kv-row">
            <span className="ext-panel-kv-key">{k}</span>
            <span className="ext-panel-kv-val">
              {typeof v === 'object' ? JSON.stringify(v) : String(v)}
            </span>
          </div>
        ))}
      </div>
    );
  }
  return <div className="ext-panel-text">{String(payload)}</div>;
}

export function ExtensionContent({ owner,kind,id,path,revision=0 }: {
  owner:string; kind:'views'|'previewers'; id:string; path:string; revision?:number;
}) {
  const [response,set] = useState<{data?:unknown;error?:string}>();
  const [retry,again] = useState(0);
  useEffect(()=>{
    let active=true;
    set(undefined);
    window.tabula.extensions.render(owner,kind,id,path)
      .then(data=>{if(active)set({data});},err=>{if(active)set({error:String(err)});});
    return ()=>{ active=false; };
  },[owner,kind,id,path,revision,retry]);
  if (!response) return <div className="ext-panel-empty">{uiText("加载中…")}</div>;
  if (response.error) return <div role="alert">{response.error} <button onClick={()=>again(v=>v+1)}>{uiText("重试")}</button></div>;
  return <div className="ext-content">{renderPayload(response.data)}</div>;
}
