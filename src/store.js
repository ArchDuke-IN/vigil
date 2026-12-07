import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/**
 * State that must outlive the process. A lockdown plan kept only in memory is
 * a lockdown you cannot reverse after the restart that an incident causes,
 * which is precisely when you need it back.
 *
 * Writes go to a temp file then rename, so a crash mid-write leaves the old
 * plan intact rather than a truncated one that parses as "nothing to restore".
 */
export function createStore(path) {
  let cache = null;

  function load() {
    if (cache) return cache;
    try {
      cache = JSON.parse(readFileSync(path, "utf8"));
    } catch (err) {
      if (err.code !== "ENOENT") console.error(`vigil: state unreadable at ${path}`, err.message);
      cache = {};
    }
    if (typeof cache !== "object" || cache === null) cache = {};
    return cache;
  }

  function flush() {
    mkdirSync(dirname(path), { recursive: true });
    const tmp = `${path}.tmp`;
    writeFileSync(tmp, JSON.stringify(cache, null, 2));
    renameSync(tmp, path);
  }

  return {
    get(key) {
      return load()[key] ?? null;
    },
    set(key, value) {
      load();
      cache[key] = value;
      flush();
    },
    delete(key) {
      load();
      if (!(key in cache)) return false;
      delete cache[key];
      flush();
      return true;
    },
  };
}
