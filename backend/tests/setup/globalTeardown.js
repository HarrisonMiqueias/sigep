import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export default async function globalTeardown() {
  const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  fs.rmSync(path.join(backendRoot, 'storage-test'), { recursive: true, force: true });
}
