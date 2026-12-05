/**
 * A saved settings object with every field the panel reads (F7). Storage keeps whatever an older version saved, so a field added
 * since then is missing and the panel used to crash drawing it ("Cannot read properties of undefined (reading 'trim')"). Each
 * default field is taken from storage only when it is there with the same kind of value (nested objects are filled the same way);
 * saved fields the defaults don't list (optional ones such as `maxPlaylists`) are kept.
 */
export function mergeStored<T extends object>(stored: unknown, defaults: T): T {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return structuredClone(defaults);
  const out: Record<string, unknown> = structuredClone(defaults) as Record<string, unknown>;
  for (const [k, v] of Object.entries(stored as Record<string, unknown>)) {
    if (v === undefined || v === null) continue;
    const d = out[k];
    if (d === undefined || d === null) out[k] = v;
    else if (Array.isArray(d)) { if (Array.isArray(v)) out[k] = v; }
    else if (typeof d === 'object') { if (typeof v === 'object' && !Array.isArray(v)) out[k] = mergeStored(v, d as object); }
    else if (typeof v === typeof d) out[k] = v;
  }
  return out as T;
}
