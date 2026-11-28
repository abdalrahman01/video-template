import type { ValidationIssue, VideoContent } from '@video-editor/schema';

export interface JsonPatchOp {
  op: 'add' | 'remove' | 'replace' | 'move' | 'copy' | 'test';
  path: string;
  value?: unknown;
  from?: string;
}

export interface ClipDocumentResponse {
  clip: string;
  revision: number;
  valid: boolean;
  content: VideoContent | null;
  lastValidContent: VideoContent | null;
  issues: ValidationIssue[];
  parseError?: string;
}

export type ServerWsMessage =
  | {
      type: 'init';
      clip: string;
      revision: number;
      valid: boolean;
      content: VideoContent | null;
      lastValidContent: VideoContent | null;
      issues: ValidationIssue[];
      parseError?: string;
    }
  | {
      type: 'patch';
      clip: string;
      revision: number;
      ops: JsonPatchOp[];
      content: VideoContent;
    }
  | {
      type: 'external_update';
      clip: string;
      revision: number;
      ops: JsonPatchOp[];
      content: VideoContent;
    }
  | {
      type: 'validation_error';
      clip: string;
      revision: number;
      issues: ValidationIssue[];
      parseError?: string;
      lastValidContent: VideoContent | null;
    }
  | {
      type: 'ack';
      reqId?: string;
      revision: number;
      changed: boolean;
    }
  | {
      type: 'conflict';
      reqId?: string;
      message: string;
      currentRevision: number;
      content: VideoContent | null;
      discardedOps: JsonPatchOp[];
    }
  | {
      type: 'invalid';
      reqId?: string;
      message: string;
      issues: ValidationIssue[];
    }
  | {
      type: 'error';
      message: string;
    };

export async function fetchClips(): Promise<string[]> {
  const res = await fetch('/api/clips', { cache: 'no-store' });
  if (!res.ok) throw new Error(`تعذّر جلب قائمة المقاطع (${res.status})`);
  const data = (await res.json()) as { clips: string[] };
  return data.clips;
}

export async function fetchClipDocument(clip: string): Promise<ClipDocumentResponse> {
  const res = await fetch(`/api/clips/${encodeURIComponent(clip)}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`تعذّر تحميل المقطع "${clip}" (${res.status})`);
  return (await res.json()) as ClipDocumentResponse;
}

export interface PatchHttpResult {
  status: 'applied' | 'conflict' | 'invalid';
  revision?: number;
  currentRevision?: number;
  changed?: boolean;
  ops?: JsonPatchOp[];
  content?: VideoContent | null;
  message?: string;
  issues?: ValidationIssue[];
  discardedOps?: JsonPatchOp[];
}

export async function postClipPatch(
  clip: string,
  ops: JsonPatchOp[],
  baseRevision?: number,
): Promise<PatchHttpResult> {
  const res = await fetch(`/api/clips/${encodeURIComponent(clip)}/patch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ baseRevision, ops }),
  });
  return (await res.json()) as PatchHttpResult;
}

export interface SyncConnection {
  sendPatch(ops: JsonPatchOp[], baseRevision?: number): string;
  close(): void;
}

export function connectClipSync(
  clip: string,
  handlers: {
    onStatusChange: (status: 'connecting' | 'connected' | 'disconnected') => void;
    onMessage: (msg: ServerWsMessage) => void;
  },
): SyncConnection {
  let ws: WebSocket | null = null;
  let closed = false;
  let reqSeq = 1;
  let reconnectTimer: number | null = null;

  const open = () => {
    if (closed) return;
    handlers.onStatusChange('connecting');
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws?clip=${encodeURIComponent(clip)}`;
    ws = new WebSocket(url);

    ws.addEventListener('open', () => {
      if (!closed) handlers.onStatusChange('connected');
    });

    ws.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as ServerWsMessage;
        handlers.onMessage(msg);
      } catch {
        // Ignore malformed messages
      }
    });

    ws.addEventListener('close', () => {
      if (closed) return;
      handlers.onStatusChange('disconnected');
      reconnectTimer = window.setTimeout(open, 1200);
    });

    ws.addEventListener('error', () => {
      ws?.close();
    });
  };

  open();

  return {
    sendPatch(ops, baseRevision) {
      const reqId = `req_${reqSeq++}`;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'patch', reqId, baseRevision, ops }));
      } else {
        void postClipPatch(clip, ops, baseRevision).then((result) => {
          if (result.status === 'applied' && typeof result.revision === 'number') {
            handlers.onMessage({
              type: 'ack',
              reqId,
              revision: result.revision,
              changed: Boolean(result.changed),
            });
          } else if (result.status === 'conflict') {
            handlers.onMessage({
              type: 'conflict',
              reqId,
              message: result.message ?? 'حدث تعارض مع تعديل خارجي على الملف',
              currentRevision: result.currentRevision ?? 0,
              content: result.content ?? null,
              discardedOps: result.discardedOps ?? ops,
            });
          } else if (result.status === 'invalid') {
            handlers.onMessage({
              type: 'invalid',
              reqId,
              message: result.message ?? 'التعديل غير مطابق للمخطط',
              issues: result.issues ?? [],
            });
          }
        });
      }
      return reqId;
    },
    close() {
      closed = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      ws?.close();
    },
  };
}
