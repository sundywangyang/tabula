import english from './en-US.json';

// Only translate application literals. Values supplied by users (paths, tag
// names, document contents) never pass through the dictionary.
const messages: Record<string,string> = english;
let en = typeof window !== 'undefined' &&
  (window as Window & {tabula?:{locale?:string}}).tabula?.locale === 'en-US';

export function setLanguage(language: string) { en = language === 'en-US'; }
export function language() { return en ? 'en-US' : 'zh-CN'; }

export function uiText(source: string | TemplateStringsArray, ...args:unknown[]): string {
  if (typeof source === 'string') {
    if (!en) return source;
    const key = source.trim();
    return Object.hasOwn(messages,key) ? source.replace(key,()=>messages[key]) : source;
  }
  const key = source.reduce((s,part,i)=>s+'{'+(i-1)+'}'+part);
  const format = en ? messages[key] ?? key : key;
  return format.replace(/\{(\d+)\}/g, (_,i)=>String(args[Number(i)]));
}
