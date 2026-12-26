declare const __STAMP__: string | undefined;

/**
 * Goes behind the address of every model, movement and data file. It changes with their content (vite.config.ts), so that a
 * new version of the page never gets an old file out of a cache.
 */
export const STAMP = typeof __STAMP__ === 'string' && __STAMP__ ? `?v=${__STAMP__}` : '';
