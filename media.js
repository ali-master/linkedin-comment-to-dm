'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { root } = require('./storage');
const dir = path.join(root, 'media');
const maxBytes = 50 * 1024 * 1024;
const allowed = new Set(['png', 'jpg', 'gif', 'webp', 'mp4', 'mov', 'pdf']);

function validFile(file) {
  return typeof file?.id === 'string' && /^[a-f0-9-]{36}\.[a-z0-9]+$/.test(file.id) &&
    allowed.has(file.id.split('.')[1]) && typeof file.name === 'string' && file.name.length <= 180 &&
    fs.existsSync(path.join(dir, file.id));
}

function filePath(file) {
  if (!validFile(file)) throw new Error('attachment_missing');
  return path.join(dir, file.id);
}

async function upload(req) {
  const size = Number(req.headers['content-length']);
  if (!Number.isInteger(size) || size <= 0 || size > maxBytes) throw new Error('invalid_size');
  const name = path.basename(decodeURIComponent(req.headers['x-file-name'] || 'attachment'))
    .replace(/[^\p{L}\p{N} ._-]/gu, '_').slice(-180);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = path.join(dir, randomUUID());
  try {
    await pipeline(req, fs.createWriteStream(temp, { flags: 'wx', mode: 0o600 }));
    const { fileTypeFromFile } = await import('file-type');
    const type = await fileTypeFromFile(temp);
    if (!allowed.has(type?.ext)) throw new Error('invalid_type');
    const id = path.basename(temp) + '.' + type.ext;
    fs.renameSync(temp, path.join(dir, id));
    return { id, name, size };
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

module.exports = { upload, validFile, filePath };
