import type { VideoContent } from '@video-editor/schema';
import type { JsonPatchOp } from '../api/syncClient.js';

export interface PatchApplyResult<T = VideoContent> {
  readonly next: T;
  readonly inverse: JsonPatchOp[];
}

function cloneValue<T>(value: T): T {
  return structuredClone(value);
}

/** Escape a single JSON Pointer token per RFC 6901. */
export function escapePointerSegment(segment: string): string {
  return segment.replace(/~/g, '~0').replace(/\//g, '~1');
}

/** Decode a single JSON Pointer token per RFC 6901. */
export function decodePointerSegment(segment: string): string {
  return segment.replace(/~1/g, '/').replace(/~0/g, '~');
}

/** Parse an RFC 6901 JSON Pointer into decoded path segments. */
export function parsePointer(pointer: string): string[] {
  if (pointer === '') return [];
  if (!pointer.startsWith('/')) {
    throw new Error(`Invalid JSON Pointer: "${pointer}"`);
  }
  return pointer.slice(1).split('/').map(decodePointerSegment);
}

/** Build an RFC 6901 JSON Pointer from unescaped segments. */
export function buildPointer(tokens: readonly string[]): string {
  if (tokens.length === 0) return '';
  return '/' + tokens.map(escapePointerSegment).join('/');
}

/** Deep structural equality check for JSON values. */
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
  tokens: readonly string[],
): { parent: Record<string, unknown> | unknown[]; key: string; parentTokens: string[] } {
  let current: unknown = root;
  const parentTokens = tokens.slice(0, -1);

  for (let i = 0; i < parentTokens.length; i++) {
    const key = parentTokens[i]!;
    if (current === null || typeof current !== 'object') {
      throw new Error(`Cannot traverse non-object at "${buildPointer(tokens.slice(0, i + 1))}"`);
    }
    if (Array.isArray(current)) {
      const idx = Number(key);
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) {
        throw new Error(`Array index out of bounds: ${key}`);
      }
      current = current[idx];
    } else {
      const record = current as Record<string, unknown>;
      if (!Object.prototype.hasOwnProperty.call(record, key)) {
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
    parentTokens,
  };
}

function getByPointer(root: unknown, pointer: string): unknown {
  const tokens = parsePointer(pointer);
  let current: unknown = root;
  for (const token of tokens) {
    if (current === null || typeof current !== 'object') {
      throw new Error(`Invalid path: "${pointer}"`);
    }
    if (Array.isArray(current)) {
      const idx = Number(token);
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) {
        throw new Error(`Array index out of bounds at "${pointer}"`);
      }
      current = current[idx];
    } else {
      const record = current as Record<string, unknown>;
      if (!Object.prototype.hasOwnProperty.call(record, token)) {
        throw new Error(`Missing path "${pointer}"`);
      }
      current = record[token];
    }
  }
  return current;
}

function applySingleOp(
  root: unknown,
  op: JsonPatchOp,
): { root: unknown; inverseOps: JsonPatchOp[] } {
  const tokens = parsePointer(op.path);

  switch (op.op) {
    case 'add': {
      if (tokens.length === 0) {
        const prevRoot = cloneValue(root);
        return {
          root: cloneValue(op.value),
          inverseOps: [{ op: 'replace', path: '', value: prevRoot }],
        };
      }
      const { parent, key, parentTokens } = resolveParent(root, tokens);
      if (Array.isArray(parent)) {
        const idx = key === '-' ? parent.length : Number(key);
        if (!Number.isInteger(idx) || idx < 0 || idx > parent.length) {
          throw new Error(`Invalid array add index: ${key}`);
        }
        parent.splice(idx, 0, cloneValue(op.value));
        const concretePath = buildPointer([...parentTokens, String(idx)]);
        return {
          root,
          inverseOps: [{ op: 'remove', path: concretePath }],
        };
      }

      const hadKey = Object.prototype.hasOwnProperty.call(parent, key);
      const prevVal = hadKey ? cloneValue(parent[key]) : undefined;
      parent[key] = cloneValue(op.value);
      return {
        root,
        inverseOps: hadKey
          ? [{ op: 'replace', path: op.path, value: prevVal }]
          : [{ op: 'remove', path: op.path }],
      };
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
        const [removed] = parent.splice(idx, 1);
        return {
          root,
          inverseOps: [{ op: 'add', path: op.path, value: cloneValue(removed) }],
        };
      }

      if (!Object.prototype.hasOwnProperty.call(parent, key)) {
        throw new Error(`Cannot remove missing key: ${key}`);
      }
      const prevVal = cloneValue(parent[key]);
      delete parent[key];
      return {
        root,
        inverseOps: [{ op: 'add', path: op.path, value: prevVal }],
      };
    }

    case 'replace': {
      if (tokens.length === 0) {
        const prevRoot = cloneValue(root);
        return {
          root: cloneValue(op.value),
          inverseOps: [{ op: 'replace', path: '', value: prevRoot }],
        };
      }
      const { parent, key } = resolveParent(root, tokens);
      if (Array.isArray(parent)) {
        const idx = Number(key);
        if (!Number.isInteger(idx) || idx < 0 || idx >= parent.length) {
          throw new Error(`Invalid array replace index: ${key}`);
        }
        const prevVal = cloneValue(parent[idx]);
        parent[idx] = cloneValue(op.value);
        return {
          root,
          inverseOps: [{ op: 'replace', path: op.path, value: prevVal }],
        };
      }

      const hadKey = Object.prototype.hasOwnProperty.call(parent, key);
      const prevVal = hadKey ? cloneValue(parent[key]) : undefined;
      parent[key] = cloneValue(op.value);
      return {
        root,
        inverseOps: hadKey
          ? [{ op: 'replace', path: op.path, value: prevVal }]
          : [{ op: 'remove', path: op.path }],
      };
    }

    case 'move': {
      if (typeof op.from !== 'string') {
        throw new Error('JSON Patch "move" requires a "from" pointer');
      }
      const movedValue = cloneValue(getByPointer(root, op.from));
      const step1 = applySingleOp(root, { op: 'remove', path: op.from });
      const step2 = applySingleOp(step1.root, { op: 'add', path: op.path, value: movedValue });
      // Undo step2 first, then undo step1
      return {
        root: step2.root,
        inverseOps: [...step2.inverseOps, ...step1.inverseOps],
      };
    }

    case 'copy': {
      if (typeof op.from !== 'string') {
        throw new Error('JSON Patch "copy" requires a "from" pointer');
      }
      const copiedValue = cloneValue(getByPointer(root, op.from));
      return applySingleOp(root, { op: 'add', path: op.path, value: copiedValue });
    }

    case 'test': {
      const actual = getByPointer(root, op.path);
      if (!deepEqual(actual, op.value)) {
        throw new Error(`JSON Patch test failed at "${op.path}"`);
      }
      return { root, inverseOps: [] };
    }
  }
}

/**
 * Pure, deterministic RFC 6902 JSON Patch engine.
 * Never mutates `doc`; returns both the patched document and exact inverse operations
 * in reverse order so applying `inverse` to `next` restores a deep-equal copy of `doc`.
 */
export function applyJsonPatch<T = VideoContent>(
  doc: T,
  ops: readonly JsonPatchOp[],
): PatchApplyResult<T> {
  let root: unknown = cloneValue(doc);
  const perStepInverses: JsonPatchOp[][] = [];

  for (const op of ops) {
    const result = applySingleOp(root, op);
    root = result.root;
    if (result.inverseOps.length > 0) {
      perStepInverses.push(result.inverseOps);
    }
  }

  const inverse: JsonPatchOp[] = [];
  for (let i = perStepInverses.length - 1; i >= 0; i--) {
    inverse.push(...perStepInverses[i]!);
  }

  return {
    next: root as T,
    inverse,
  };
}

/** Apply RFC 6902 patch ops purely and return only the next VideoContent document. */
export function applyLocalPatch(doc: VideoContent, ops: readonly JsonPatchOp[]): VideoContent {
  return applyJsonPatch(doc, ops).next;
}
