import { $ } from 'bun';
import { fileTypeFromStream } from 'file-type';
import { root, ensureDirectory, privateTemp } from './storage.js';

const dir = root + '/media';
export const maxBytes = 50 * 1024 * 1024;
const allowed = new Set(['png', 'jpg', 'gif', 'webp', 'mp4', 'mov', 'pdf']);

export function validFile(file) {
  return typeof file?.id === 'string' && /^[a-f0-9-]{36}\.[a-z0-9]+$/.test(file.id) &&
    allowed.has(file.id.split('.')[1]) && typeof file.name === 'string' && file.name.length <= 180 &&
    Bun.file(dir + '/' + file.id).size > 0;
}

export function filePath(file) {
  if (!validFile(file)) throw new Error('attachment_missing');
  return dir + '/' + file.id;
}

export async function upload(req) {
  const size = Number(req.headers.get('content-length'));
  if (!Number.isInteger(size) || size <= 0 || size > maxBytes) throw new Error('invalid_size');
  const name = decodeURIComponent(req.headers.get('x-file-name') || 'attachment')
    .split(/[\\/]/).at(-1).replace(/[^\p{L}\p{N} ._-]/gu, '_').slice(-180) || 'attachment';
  await ensureDirectory(dir);
  const temp = await privateTemp(dir);
  try {
    if (await Bun.write(temp, req) !== size) throw new Error('invalid_size');
    const type = await fileTypeFromStream(Bun.file(temp).stream());
    if (!allowed.has(type?.ext)) throw new Error('invalid_type');
    const id = crypto.randomUUID() + '.' + type.ext;
    await $`mv ${temp} ${dir + "/" + id}`;
    return { id, name, size };
  } catch (error) {
    await Bun.file(temp).delete().catch(() => {});
    throw error;
  }
}
