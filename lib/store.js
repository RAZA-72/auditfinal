'use strict';
/**
 * JSON-file storage. No database.
 *
 *   Vercel  -> "blob" driver: every record is a private JSON file in Vercel Blob
 *              (Vercel's own file storage; a deployed project's disk is read-only,
 *              so files written there would vanish).
 *   Local   -> "fs" driver: the same JSON files inside ./data
 *
 * Both drivers support optimistic locking (ETags) so two requests can never
 * overwrite each other's changes (credits, audit progress, payments).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./config');

class ConflictError extends Error {
  constructor(msg = 'conflict') { super(msg); this.code = 'CONFLICT'; }
}

const safeKey = (key) => {
  if (!/^[a-z0-9][a-z0-9/_.-]{0,200}\.json$/i.test(key) || key.includes('..')) throw new Error(`Bad storage key: ${key}`);
  return key;
};

/* ------------------------------ fs driver ------------------------------ */
const locks = new Map();
async function withLock(key, fn) {
  const prev = locks.get(key) || Promise.resolve();
  let release;
  const next = new Promise((r) => { release = r; });
  locks.set(key, prev.then(() => next));
  await prev;
  try { return await fn(); } finally { release(); if (locks.get(key) === next) locks.delete(key); }
}
const sha = (s) => crypto.createHash('sha1').update(s).digest('hex');

const fsDriver = {
  name: 'fs',
  file(key) { return path.join(config.dataDir, safeKey(key)); },
  async get(key) {
    try {
      const raw = await fs.promises.readFile(this.file(key), 'utf8');
      return { data: JSON.parse(raw), etag: sha(raw) };
    } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw e;
    }
  },
  async put(key, data, { etag, create } = {}) {
    const file = this.file(key);
    return withLock(key, async () => {
      let cur = null;
      try { cur = await fs.promises.readFile(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      if (create && cur !== null) throw new ConflictError('exists');
      if (etag && (cur === null || sha(cur) !== etag)) throw new ConflictError('etag');
      const raw = JSON.stringify(data);
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
      await fs.promises.writeFile(tmp, raw);
      await fs.promises.rename(tmp, file);
      return sha(raw);
    });
  },
  async del(key) { try { await fs.promises.unlink(this.file(key)); } catch (_) { /* gone */ } },
  async list(prefix) {
    const dir = path.join(config.dataDir, prefix);
    const out = [];
    const walk = async (d, rel) => {
      let ents = [];
      try { ents = await fs.promises.readdir(d, { withFileTypes: true }); } catch (_) { return; }
      for (const e of ents) {
        if (e.isDirectory()) await walk(path.join(d, e.name), `${rel}${e.name}/`);
        else if (e.name.endsWith('.json')) out.push(`${prefix}${rel}${e.name}`);
      }
    };
    await walk(dir, '');
    return out;
  },
};

/* ----------------------------- blob driver ----------------------------- */
let blobSdk = null;
const blob = () => (blobSdk ||= require('@vercel/blob'));

const blobDriver = {
  name: 'blob',
  async get(key) {
    const r = await blob().get(safeKey(key), { access: 'private', useCache: false });
    if (!r || r.statusCode !== 200 || !r.stream) return null;
    const raw = await new Response(r.stream).text();
    return { data: JSON.parse(raw), etag: r.blob.etag };
  },
  async put(key, data, { etag, create } = {}) {
    const opts = {
      access: 'private',
      addRandomSuffix: false,
      allowOverwrite: !create,
      contentType: 'application/json',
      cacheControlMaxAge: 60,
    };
    if (etag) opts.ifMatch = etag;
    try {
      const res = await blob().put(safeKey(key), JSON.stringify(data), opts);
      return res.etag;
    } catch (e) {
      const { BlobPreconditionFailedError } = blob();
      if (BlobPreconditionFailedError && e instanceof BlobPreconditionFailedError) throw new ConflictError('etag');
      if (create) {
        // "already exists" comes back as a generic BlobError: confirm by reading.
        const exists = await this.get(key).catch(() => null);
        if (exists) throw new ConflictError('exists');
      }
      throw e;
    }
  },
  async del(key) { try { await blob().del(safeKey(key)); } catch (_) { /* ignore */ } },
  async list(prefix) {
    const out = [];
    let cursor;
    do {
      const r = await blob().list({ prefix, cursor, limit: 1000 });
      r.blobs.forEach((b) => out.push(b.pathname));
      cursor = r.hasMore ? r.cursor : undefined;
    } while (cursor);
    return out;
  },
};

const driver = config.storage === 'blob' ? blobDriver : fsDriver;

/**
 * Read-modify-write with automatic retry on conflicts.
 * fn(current|null) returns the new object, or undefined to leave the file untouched.
 */
async function update(key, fn, { retries = 6 } = {}) {
  for (let i = 0; ; i += 1) {
    const cur = await driver.get(key);
    const next = await fn(cur ? cur.data : null);
    if (next === undefined) return cur ? cur.data : null;
    try {
      await driver.put(key, next, cur ? { etag: cur.etag } : { create: true });
      return next;
    } catch (e) {
      if (e.code !== 'CONFLICT' || i >= retries) throw e;
      await new Promise((r) => setTimeout(r, 60 + Math.random() * 200 * (i + 1)));
    }
  }
}

/** Create only if the file does not exist yet. Returns false if it already existed. */
async function create(key, data) {
  try { await driver.put(key, data, { create: true }); return true; } catch (e) {
    if (e.code === 'CONFLICT') return false;
    throw e;
  }
}

async function health() {
  const key = 'system/health.json';
  const t = Date.now();
  await driver.put(key, { at: new Date().toISOString() });
  const r = await driver.get(key);
  return { driver: driver.name, ok: !!r, ms: Date.now() - t };
}

module.exports = {
  driver: driver.name,
  get: (k) => driver.get(k),
  read: async (k) => { const r = await driver.get(k); return r ? r.data : null; },
  put: (k, d, o) => driver.put(k, d, o),
  del: (k) => driver.del(k),
  list: (p) => driver.list(p),
  update,
  create,
  health,
  ConflictError,
};
