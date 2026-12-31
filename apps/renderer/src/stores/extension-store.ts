import { create } from 'zustand';
import { useEffect, useLayoutEffect } from 'react';
import type { ExtensionManifest, ThemeContribution } from '@tabula/bridge';
import { applyTheme, useThemeStore } from './theme-store';

interface Registry {
  enabled: ExtensionManifest[];
  theme: string;
  chooseTheme: (value:string)=>void;
}
export const useExtensions = create<Registry>(set=>({
  enabled: [], theme:'',
  chooseTheme: theme=>{
    set({theme});
    void window.tabula.config.set('extensionTheme',theme);
  },
}));

export function themesOf(enabled: ExtensionManifest[]) {
  return enabled.flatMap(ext => (ext.contributes?.themes ?? []).map(theme=>({
    ...theme, key:ext.id+'/'+theme.id,
  })));
}

const tokens = ['bg-base','bg-elevated','fg-primary','fg-secondary','sidebar-material','sidebar-fg','bar-material','border','bg-hover','menu-material'];
function applyExtensionTheme(theme:ThemeContribution) {
  const root=document.documentElement;
  const colors=theme.colors ?? {};
  const base=theme.type==='hc' ? {'bg-base':'#000000','bg-elevated':'#000000','fg-primary':'#ffffff','border':'#ffffff'} : {};
  const palette:Record<string,string|undefined>={...base,...colors};
  applyTheme(theme.type==='light'?'light':'dark', colors.accent ?? useThemeStore.getState().accentColor);
  for (const key of tokens) if (palette[key]) root.style.setProperty('--'+key,palette[key]!);
  return ()=> {
    for (const key of tokens) root.style.removeProperty('--'+key);
    const s=useThemeStore.getState();
    applyTheme(s.effective,s.accentColor);
  };
}

export function useExtensionRegistry() {
  const {enabled,theme} = useExtensions();
  const effective=useThemeStore(s=>s.effective);
  const accent=useThemeStore(s=>s.accentColor);
  useEffect(()=>{
    const api=window.tabula.extensions;
    if (!api?.list) return;
    let generation=0;
    const load=async()=>{
      const ticket=++generation;
      try {
        const [all, selected]=await Promise.all([api.list(),window.tabula.config.get('extensionTheme')]);
        if (ticket===generation) useExtensions.setState({enabled:all.filter(e=>e.enabled), theme:selected ?? ''});
      } catch (error) { console.warn('Extension registry',error); }
    };
    const off=api.onChanged?.(load);
    void load();
    return ()=>{ generation++;off?.(); };
  },[]);
  useLayoutEffect(()=>{
    const active=themesOf(enabled).find(t=>t.key===theme);
    if (active) return applyExtensionTheme(active);
  },[theme,enabled,effective,accent]);
}

export function findPreviewer(enabled:ExtensionManifest[],ext:string,mime:string) {
  return enabled.flatMap(e=>(e.contributes?.previewers ?? []).map(p=>({...p,owner:e.id})))
    .filter(p=>(!p.scheme || p.scheme==='file') &&
      (!p.extension || p.extension==='*' || p.extension.replace(/^\*?\./,'').toLowerCase()===ext.replace(/^\./,'').toLowerCase()) &&
      (!p.mimeType || (p.mimeType.endsWith('/*') ? mime.startsWith(p.mimeType.slice(0,-1)) : p.mimeType===mime)))
    .sort((a,b)=>(b.priority??0)-(a.priority??0))[0];
}
