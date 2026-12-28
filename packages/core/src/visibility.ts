export interface Visibility {
  showHidden: boolean;
  showDotFiles?: boolean;
  showSystem?: boolean;
}

export function isVisible(entry: { name: string; isHidden?: boolean; isSystem?: boolean }, options: Visibility) {
  return (!entry.isHidden || options.showHidden)
    && (!entry.isSystem || !!options.showSystem)
    && (!entry.name.startsWith('.') || (options.showDotFiles ?? options.showHidden));
}
