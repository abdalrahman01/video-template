import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

export interface WsClient {
  readonly id: string;
  readonly clip: string;
  sendJson(payload: unknown): void;
  close(code?: number, reason?: string): void;
}

export interface WsHandlers {
  onConnect?: (client: WsClient) => void;
  onMessage?: (client: WsClient, data: string) => void;
  onClose?: (client: WsClient) => void;
}

function encodeFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function encodeTextFrame(text: string): Buffer {
  return encodeFrame(0x1, Buffer.from(text, 'utf8'));
}

function encodeCloseFrame(code = 1000, reason = ''): Buffer {
  const reasonBuf = Buffer.from(reason, 'utf8');
  const payload = Buffer.alloc(2 + reasonBuf.length);
  payload.writeUInt16BE(code, 0);
  reasonBuf.copy(payload, 2);
  return encodeFrame(0x8, payload);
}

/**
 * Minimal RFC 6455 WebSocket upgrade handler with zero external dependencies.
 * Works natively with browser `WebSocket` and Node 22+ built-in `WebSocket`.
 */
export class MinimalWebSocketHub {
  private readonly clients = new Set<WsClient>();
  private nextId = 1;
  private readonly handlers: WsHandlers;

  constructor(handlers: WsHandlers = {}) {
    this.handlers = handlers;
  }

  get clientCount(): number {
    return this.clients.size;
  }

  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer, clip: string): void {
    const key = req.headers['sec-websocket-key'];
    const upgrade = (req.headers.upgrade ?? '').toLowerCase();
    if (!key || upgrade !== 'websocket') {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const accept = crypto
      .createHash('sha1')
      .update(key + WS_GUID)
      .digest('base64');

    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '',
        '',
      ].join('\r\n'),
    );

    let closed = false;
    const id = `ws_${this.nextId++}`;

    const client: WsClient = {
      id,
      clip,
      sendJson: (payload: unknown) => {
        if (closed || socket.destroyed) return;
        socket.write(encodeTextFrame(JSON.stringify(payload)));
      },
      close: (code = 1000, reason = '') => {
        if (closed || socket.destroyed) return;
        closed = true;
        try {
          socket.write(encodeCloseFrame(code, reason));
        } catch {
          // ignore write error on closing socket
        }
        socket.end();
      },
    };

    const cleanup = () => {
      if (closed && !this.clients.has(client)) return;
      closed = true;
      if (this.clients.delete(client)) {
        this.handlers.onClose?.(client);
      }
    };

    this.clients.add(client);
    this.handlers.onConnect?.(client);

    let buffer = Buffer.alloc(0);
    let fragmentedOpcode = 0;
    const fragments: Buffer[] = [];

    const processBuffer = () => {
      while (buffer.length >= 2) {
        const firstByte = buffer[0]!;
        const secondByte = buffer[1]!;
        const fin = (firstByte & 0x80) !== 0;
        const opcode = firstByte & 0x0f;
        const masked = (secondByte & 0x80) !== 0;
        let payloadLen = secondByte & 0x7f;
        let offset = 2;

        if (payloadLen === 126) {
          if (buffer.length < offset + 2) return;
          payloadLen = buffer.readUInt16BE(offset);
          offset += 2;
        } else if (payloadLen === 127) {
          if (buffer.length < offset + 8) return;
          const bigLen = buffer.readBigUInt64BE(offset);
          if (bigLen > BigInt(16 * 1024 * 1024)) {
            client.close(1009, 'Message too large');
            return;
          }
          payloadLen = Number(bigLen);
          offset += 8;
        }

        const maskLen = masked ? 4 : 0;
        if (buffer.length < offset + maskLen + payloadLen) return;

        const maskKey = masked ? buffer.subarray(offset, offset + 4) : null;
        offset += maskLen;

        const payload = Buffer.from(buffer.subarray(offset, offset + payloadLen));
        buffer = buffer.subarray(offset + payloadLen);

        if (maskKey) {
          for (let i = 0; i < payload.length; i++) {
            payload[i] = payload[i]! ^ maskKey[i % 4]!;
          }
        }

        if (opcode === 0x8) {
          client.close(1000);
          return;
        }
        if (opcode === 0x9) {
          // Ping -> Pong
          if (!socket.destroyed) socket.write(encodeFrame(0xa, payload));
          continue;
        }
        if (opcode === 0xa) {
          // Pong -> ignore
          continue;
        }

        if (opcode === 0x0) {
          fragments.push(payload);
          if (fin) {
            const full = Buffer.concat(fragments);
            fragments.length = 0;
            if (fragmentedOpcode === 0x1) {
              this.handlers.onMessage?.(client, full.toString('utf8'));
            }
            fragmentedOpcode = 0;
          }
        } else if (opcode === 0x1) {
          if (fin) {
            this.handlers.onMessage?.(client, payload.toString('utf8'));
          } else {
            fragmentedOpcode = opcode;
            fragments.length = 0;
            fragments.push(payload);
          }
        }
      }
    };

    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      processBuffer();
    });
    socket.on('close', cleanup);
    socket.on('end', cleanup);
    socket.on('error', cleanup);

    if (head.length > 0) {
      buffer = Buffer.concat([buffer, head]);
      processBuffer();
    }
  }

  broadcast(clip: string, payload: unknown, excludeClientId?: string): void {
    for (const client of this.clients) {
      if (client.clip !== clip) continue;
      if (excludeClientId && client.id === excludeClientId) continue;
      client.sendJson(payload);
    }
  }

  closeAll(): void {
    for (const client of [...this.clients]) {
      client.close(1001, 'Server shutting down');
    }
    this.clients.clear();
  }
}
