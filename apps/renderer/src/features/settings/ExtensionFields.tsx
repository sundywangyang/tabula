import { uiText } from '@tabula/core/locale';
import { useState } from 'react';
import type { ExtensionManifest, ExtensionSetting, ExtensionValues } from '@tabula/bridge';

type Value = ExtensionValues[string];
type Save = (key:string,value:Value|null)=>void;

function Field({ id, field, value, save, disabled }: {id:string;field:ExtensionSetting;value?:Value; save:Save; disabled:boolean}) {
  const [draft,set] = useState(String(value ?? ''));
  const label = field.title || id;
  const number = field.type==='number';
  return <div className="em-field">
    <div><strong>{label}</strong>{field.description && <p>{field.description}</p>}</div>
    {field.type==='boolean' ? <input type="checkbox" aria-label={label} disabled={disabled}
      checked={!!value} onChange={e=>save(id,e.target.checked)}/> :
    field.enum ? <select aria-label={label} value={String(value??'')} disabled={disabled}
      onChange={e=>save(id,number?Number(e.target.value):e.target.value)}>
      {value===undefined && <option value="" disabled>{uiText("请选择")}</option>}
      {field.enum.map(v=><option key={v} value={v}>{v}</option>)}
    </select> : <form onSubmit={e=>{e.preventDefault();save(id,number?Number(draft):draft);}}>
      <input aria-label={label} type={number?'number':'text'} min={field.minimum} max={field.maximum}
        step="any" required={number} maxLength={4096} disabled={disabled} value={draft} onChange={e=>set(e.target.value)}/>
      <button disabled={disabled||draft===String(value??'')}>{uiText("保存")}</button>
    </form>}
    <button type="button" disabled={disabled} onClick={()=>{set(String(field.default??''));save(id,null);}}>{uiText("重置")}</button>
  </div>;
}
export function ExtensionFields({ext,save,disabled}:{ext:ExtensionManifest;save:Save;disabled:boolean}) {
  const config=ext.contributes?.configuration;
  if (!config) return null;
  return <section className="em-settings"><strong>{config.title || uiText('扩展设置')}</strong>
    {Object.entries(config.properties).map(([id,field])=><Field key={id+':'+ext.configurationValues?.[id]}
      id={id} field={field} value={ext.configurationValues?.[id]} save={save} disabled={disabled}/>)}
  </section>;
}
