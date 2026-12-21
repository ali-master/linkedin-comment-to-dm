import { $ } from 'bun';

export const root = Bun.fileURLToPath(Bun.pathToFileURL(Bun.env.DATA_DIR || import.meta.dir));
export const configPath = root + '/config.json';
export const statePath = root + '/state.json';
export const leadsPath = root + '/leads.csv';
export const windows = Bun.env.OS === 'Windows_NT';

export async function ensureDirectory(dir) {
  try {
    if ((await Bun.file(dir).stat()).isDirectory()) return;
    throw new Error('Expected a directory: ' + dir);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  await $`mkdir -p ${dir}`;
  if (!windows) await $`chmod 700 ${dir}`;
}
await ensureDirectory(root);

// Create the private file before writing any account data. Keep it on the target filesystem.
export async function privateTemp(dir) {
  if (windows) return dir + '/' + crypto.randomUUID() + '.tmp';
  return (await $`mktemp ${dir + '/.private.tmp.XXXXXXXX'}`.text()).trimEnd();
}

export async function writeJson(file, data) {
  const temp = await privateTemp(root);
  try {
    await Bun.write(temp, JSON.stringify(data, null, 2) + '\n');
    await $`mv -f ${temp} ${file}`;
  } catch (error) {
    await Bun.file(temp).delete().catch(() => {});
    throw error;
  }
}

export async function loadConfig() {
  try {
    return await Bun.file(configPath).json();
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return Bun.file(import.meta.dir + '/config.example.json').json();
  }
}

export async function loadState() {
  const empty = { delivered: {}, invited: {}, checked: {}, replied: {}, daily: {}, messages: {} };
  try {
    const state = await Bun.file(statePath).json();
    if (!state || typeof state !== 'object' || Array.isArray(state)) throw new Error('Invalid delivery ledger');
    return { ...empty, ...state };
  } catch (error) {
    // Never treat a damaged or unreadable delivery ledger as a fresh installation.
    if (error.code !== 'ENOENT') throw error;
    return empty;
  }
}

export const revision = value => Bun.CryptoHasher.hash('sha256', JSON.stringify(value), 'hex');
