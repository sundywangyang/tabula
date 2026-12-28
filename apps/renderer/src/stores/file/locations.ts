import type { PaneFileData } from './types';

export const virtualPage = (path?: string) => !!path?.startsWith('tabula://');
type Place = { path: string; paths: string[]; cursorPath: string | null; searchQuery: string; searchOpen: boolean; fileType: PaneFileData['fileType'] };
const places = new Map<string, Place>();
const offsets = new Map<string, number>();
export const locationKey = (id: string, path: string) => JSON.stringify([id, path]);
function remember<T>(map: Map<string, T>, key: string, value: T) {
  map.delete(key);
  map.set(key, value);
  if (map.size > 160) map.delete(map.keys().next().value!);
}
export function savePlace(data?: PaneFileData) {
  if (!data?.location || data.loading || data.error || !data.currentPath || virtualPage(data.currentPath)) return;
  const { location, selectedPaths, currentPath: path, cursorPath, searchQuery, searchOpen, fileType } = data;
  remember(places, location, { paths: [...selectedPaths], cursorPath, path, searchQuery, searchOpen, fileType });
}
export const priorPlace = (key: string) => places.get(key);
export const rememberOffset = (key: string, top: number) => remember(offsets, key, top);
export const priorOffset = (key: string) => offsets.get(key) ?? 0;
