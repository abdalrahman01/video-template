import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startLocalSyncServer } from './http-server.js';
import { DEFAULT_HOST, DEFAULT_PORT } from './paths.js';

function parseArgs(argv: string[]): { host: string; port: number; root: string } {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  let host: string = DEFAULT_HOST;
  let port = DEFAULT_PORT;
  let root = path.resolve(__dirname, '..', '..');

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--host' && argv[i + 1]) {
      host = argv[++i]!;
    } else if (arg === '--port' && argv[i + 1]) {
      port = Number(argv[++i]!);
    } else if (arg === '--root' && argv[i + 1]) {
      root = path.resolve(argv[++i]!);
    }
  }
  return { host, port, root };
}

const { host, port, root } = parseArgs(process.argv.slice(2));

const running = await startLocalSyncServer({ projectRoot: root, host, port });
console.log(`العارض الحي يعمل على: ${running.url}`);
console.log(`مجلد المشروع: ${root}`);

const shutdown = () => {
  void running.close().then(() => process.exit(0));
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
