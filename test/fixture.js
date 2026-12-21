import { $ } from 'bun';
import { afterAll } from 'bun:test';

// Override DATA_DIR before any application module can open the user's profile or ledger.
const dir = Bun.fileURLToPath(Bun.pathToFileURL((Bun.env.TMPDIR || Bun.env.TEMP || '/tmp') + '/campaign-' + crypto.randomUUID()));
Bun.env.DATA_DIR = dir;
await $`mkdir -p ${dir}`;
if (Bun.env.OS !== 'Windows_NT') await $`chmod 700 ${dir}`;
afterAll(async () => { await $`rm -rf ${dir}`; });
