export interface EditorShortcutHandlers {
  onUndo?: () => void;
  onRedo?: () => void;
  onCopy?: () => void;
  onCut?: () => void;
  onPaste?: () => void;
  onDuplicate?: () => void;
  onDelete?: () => void;
  onSplitScene?: () => void;
  onTogglePlay?: () => void;
}

export interface KeyboardEventLike {
  readonly key: string;
  readonly code?: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly defaultPrevented?: boolean;
  readonly target: EventTarget | null;
  preventDefault(): void;
}

const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

/**
 * Returns true when focus is inside an editable form control or contentEditable region
 * so editor shortcuts never interfere with text entry.
 */
export function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as {
    tagName?: unknown;
    isContentEditable?: unknown;
    getAttribute?: (name: string) => string | null;
    closest?: (selector: string) => unknown;
  };

  if (typeof el.tagName === 'string' && EDITABLE_TAGS.has(el.tagName.toUpperCase())) {
    return true;
  }
  if (el.isContentEditable === true) {
    return true;
  }
  if (typeof el.getAttribute === 'function') {
    const ce = el.getAttribute('contenteditable');
    if (ce === '' || ce === 'true' || ce === 'plaintext-only') {
      return true;
    }
  }
  if (typeof el.closest === 'function') {
    if (el.closest('[contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]')) {
      return true;
    }
  }
  return false;
}

function matchesKey(event: KeyboardEventLike, letter: string, code: string): boolean {
  return event.key.toLowerCase() === letter || event.code === code;
}

/**
 * Central keyboard shortcut dispatcher for the video editor.
 * Returns `true` if a shortcut matched and was handled.
 */
export function handleEditorKeyDown(
  event: KeyboardEventLike,
  handlers: EditorShortcutHandlers,
): boolean {
  if (event.defaultPrevented) return false;
  if (isEditableEventTarget(event.target)) return false;
  if (event.altKey) return false;

  const mod = event.metaKey || event.ctrlKey;

  if (mod) {
    if (matchesKey(event, 'z', 'KeyZ')) {
      if (event.shiftKey) {
        if (!handlers.onRedo) return false;
        event.preventDefault();
        handlers.onRedo();
        return true;
      }
      if (!handlers.onUndo) return false;
      event.preventDefault();
      handlers.onUndo();
      return true;
    }

    if (event.ctrlKey && !event.shiftKey && matchesKey(event, 'y', 'KeyY')) {
      if (!handlers.onRedo) return false;
      event.preventDefault();
      handlers.onRedo();
      return true;
    }

    if (!event.shiftKey && matchesKey(event, 'c', 'KeyC')) {
      if (!handlers.onCopy) return false;
      event.preventDefault();
      handlers.onCopy();
      return true;
    }

    if (!event.shiftKey && matchesKey(event, 'x', 'KeyX')) {
      if (!handlers.onCut) return false;
      event.preventDefault();
      handlers.onCut();
      return true;
    }

    if (!event.shiftKey && matchesKey(event, 'v', 'KeyV')) {
      if (!handlers.onPaste) return false;
      event.preventDefault();
      handlers.onPaste();
      return true;
    }

    if (!event.shiftKey && matchesKey(event, 'd', 'KeyD')) {
      if (!handlers.onDuplicate) return false;
      event.preventDefault();
      handlers.onDuplicate();
      return true;
    }

    if (!event.shiftKey && matchesKey(event, 'b', 'KeyB')) {
      if (!handlers.onSplitScene) return false;
      event.preventDefault();
      handlers.onSplitScene();
      return true;
    }

    return false;
  }

  // Unmodified shortcuts
  if (event.key === 'Delete' || event.key === 'Backspace') {
    if (!handlers.onDelete) return false;
    event.preventDefault();
    handlers.onDelete();
    return true;
  }

  if (!event.shiftKey && matchesKey(event, 's', 'KeyS')) {
    if (!handlers.onSplitScene) return false;
    event.preventDefault();
    handlers.onSplitScene();
    return true;
  }

  if (!event.shiftKey && (event.key === ' ' || event.code === 'Space')) {
    if (!handlers.onTogglePlay) return false;
    event.preventDefault();
    handlers.onTogglePlay();
    return true;
  }

  return false;
}
