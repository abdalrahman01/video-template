/**
 * Minimal, dependency-free RFC 6902 JSON Patch implementation and diff generator
 * shared between the local sync server and live viewer.
 */

export type JsonPatchOp =
  | { op: 'add'; path: string; value: unknown }
  | { op: 'remove'; path: string }
  | { op: 'replace'; path: string; value: unknown }
  | { op: 'move'; from: string; path: string }
  | { op: 'copy'; from: string; path: string }
  | { op: 'test'; path: string; value: unknown };

function cloneValue<T>(value: T): T {
  return structuredClone(value);
}

export function escapePointerSegment(segment: string): string {
  return segment.replace(/~/g, '~0').replace(/\//g, '~1');
}

export function decodePointerSegment(segment: string): string {
  return segment.replace(/~1/g, '/').replace(/~0/g, '~');
}

export function parsePointer(pointer: string): string[] {
  if (pointer === '') return [];
  if (!pointer.startsWith('/')) {
    throw new Error(`Invalid JSON Pointer: "${pointer}"`);
  }
  return pointer.slice(1).split('/').map(decodePointerSegment);
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== typeof b) return false;
  if (typeof a !== 'object') return false;

  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }

  const objA = a as Record<string, unknown>;
  const objB = b as Record<string, unknown>;
  const keysA = Object.keys(objA);
  const keysB = Object.keys(objB);
  if (keysA.length !== keysB.length) return false;

  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(objB, key)) return false;
    if (!deepEqual(objA[key], objB[key])) return false;
  }
  return true;
}

function resolveParent(
  root: unknown,
  tokens: string[],
): { parent: Record<string, unknown> | unknown[]; key: string } {
  let current: unknown = root;
  for (let i = 0; i < tokens.length - 1; i++) {
    const key = tokens[i]!;
    if (current === null || typeof current !== 'object') {
      throw new Error(`Cannot traverse non-object at "/${tokens.slice(0, i + 1).join('/')}"`);
    }
    if (Array.isArray(current)) {
      const idx = Number(key);
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) {
        throw new Error(`Array index out of bounds: ${key}`);
      }
      current = current[idx];
    } else {
      const record = current as Record<string, unknown>;
      if (!(key in record)) {
        throw new Error(`Missing path segment: ${key}`);
      }
      current = record[key];
    }
  }

  if (current === null || typeof current !== 'object') {
    throw new Error('Target parent is not an object or array');
  }
  return {
    parent: current as Record<string, unknown> | unknown[],
    key: tokens[tokens.length - 1]!,
  };
}

function getByPointer(root: unknown, pointer: string): unknown {
  const tokens = parsePointer(pointer);
  let current: unknown = root;
  for (const token of tokens) {
    if (current === null || typeof current !== 'object') {
      throw new Error(`Invalid path: ${pointer}`);
    }
    if (Array.isArray(current)) {
      const idx = Number(token);
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) {
        throw new Error(`Array index out of bounds at "${pointer}"`);
      }
      current = current[idx];
    } else {
      const record = current as Record<string, unknown>;
      if (!(token in record)) {
        throw new Error(`Missing path "${pointer}"`);
      }
      current = record[token];
    }
  }
  return current;
}

export function applyJsonPatch<T>(doc: T, ops: readonly JsonPatchOp[]): T {
  let root: unknown = cloneValue(doc);

  for (const op of ops) {
    const tokens = parsePointer(op.path);
    switch (op.op) {
      case 'add': {
        if (tokens.length === 0) {
          root = cloneValue(op.value);
          break;
        }
        const { parent, key } = resolveParent(root, tokens);
        if (Array.isArray(parent)) {
          if (key === '-') {
            parent.push(cloneValue(op.value));
          } else {
            const idx = Number(key);
            if (!Number.isInteger(idx) || idx < 0 || idx > parent.length) {
              throw new Error(`Invalid array add index: ${key}`);
            }
            parent.splice(idx, 0, cloneValue(op.value));
          }
        } else {
          parent[key] = cloneValue(op.value);
        }
        break;
      }

      case 'remove': {
        if (tokens.length === 0) {
          throw new Error('Cannot remove document root');
        }
        const { parent, key } = resolveParent(root, tokens);
        if (Array.isArray(parent)) {
          const idx = Number(key);
          if (!Number.isInteger(idx) || idx < 0 || idx >= parent.length) {
            throw new Error(`Invalid array remove index: ${key}`);
          }
          parent.splice(idx, 1);
        } else {
          if (!(key in parent)) {
            throw new Error(`Cannot remove missing key: ${key}`);
          }
          delete parent[key];
        }
        break;
      }

      case 'replace': {
        if (tokens.length === 0) {
          root = cloneValue(op.value);
          break;
        }
        const { parent, key } = resolveParent(root, tokens);
        if (Array.isArray(parent)) {
          const idx = Number(key);
          if (!Number.isInteger(idx) || idx < 0 || idx >= parent.length) {
            throw new Error(`Invalid array replace index: ${key}`);
          }
          parent[idx] = cloneValue(op.value);
        } else {
          parent[key] = cloneValue(op.value);
        }
        break;
      }

      case 'move': {
        const value = cloneValue(getByPointer(root, op.from));
        root = applyJsonPatch(root, [
          { op: 'remove', path: op.from },
          { op: 'add', path: op.path, value },
        ]);
        break;
      }

      case 'copy': {
        const value = cloneValue(getByPointer(root, op.from));
        root = applyJsonPatch(root, [{ op: 'add', path: op.path, value }]);
        break;
      }

      case 'test': {
        const actual = getByPointer(root, op.path);
        if (!deepEqual(actual, op.value)) {
          throw new Error(`JSON Patch test failed at "${op.path}"`);
        }
        break;
      }
    }
  }

  return root as T;
}

function diffInto(prev: unknown, next: unknown, basePath: string, ops: JsonPatchOp[]): void {
  if (deepEqual(prev, next)) return;

  const prevIsArr = Array.isArray(prev);
  const nextIsArr = Array.isArray(next);

  if (prevIsArr && nextIsArr) {
    const minLen = Math.min(prev.length, next.length);
    for (let i = 0; i < minLen; i++) {
      diffInto(prev[i], next[i], `${basePath}/${i}`, ops);
    }
    if (next.length > prev.length) {
      for (let i = prev.length; i < next.length; i++) {
        ops.push({ op: 'add', path: `${basePath}/-`, value: cloneValue(next[i]) });
      }
    } else if (prev.length > next.length) {
      for (let i = prev.length - 1; i >= next.length; i--) {
        ops.push({ op: 'remove', path: `${basePath}/${i}` });
      }
    }
    return;
  }

  const prevIsObj = prev !== null && typeof prev === 'object' && !prevIsArr;
  const nextIsObj = next !== null && typeof next === 'object' && !nextIsArr;

  if (prevIsObj && nextIsObj) {
    const prevRec = prev as Record<string, unknown>;
    const nextRec = next as Record<string, unknown>;
    const prevKeys = Object.keys(prevRec);
    const nextKeys = Object.keys(nextRec);

    for (const key of prevKeys) {
      if (!Object.prototype.hasOwnProperty.call(nextRec, key)) {
        ops.push({ op: 'remove', path: `${basePath}/${escapePointerSegment(key)}` });
      }
    }
    for (const key of nextKeys) {
      const childPath = `${basePath}/${escapePointerSegment(key)}`;
      if (!Object.prototype.hasOwnProperty.call(prevRec, key)) {
        ops.push({ op: 'add', path: childPath, value: cloneValue(nextRec[key]) });
      } else {
        diffInto(prevRec[key], nextRec[key], childPath, ops);
      }
    }
    return;
  }

  ops.push({ op: 'replace', path: basePath, value: cloneValue(next) });
}

/**
 * Generates minimal RFC 6902 JSON Patch operations that transform `prev` into `next`.
 */
export function diffJsonPatch(prev: unknown, next: unknown): JsonPatchOp[] {
  const ops: JsonPatchOp[] = [];
  diffInto(prev, next, '', ops);
  return ops;
}
