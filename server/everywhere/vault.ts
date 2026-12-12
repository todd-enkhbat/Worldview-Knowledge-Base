import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { DatabaseSync, backup } from 'node:sqlite'
import { hash } from './model.ts'

// The database, WAL and backups contain ciphertext. Keys are opaque digests, never titles or tokens.
export class Vault {
  private db: DatabaseSync
  private key: Buffer
  constructor(path: string, secret: string) {
    this.key = Buffer.from(secret, 'base64')
    if (this.key.length !== 32) throw Error('Set a random 32-byte relay key in base64.')
    this.db = new DatabaseSync(path)
    this.db.exec(
      'PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS vault (kind TEXT, id TEXT, value BLOB NOT NULL, PRIMARY KEY(kind,id))',
    )
    try {
      if (!this.get('meta', 'check')) this.put('meta', 'check', true)
    } catch {
      this.close()
      throw Error('Cannot open encrypted relay store with this key.')
    }
  }
  close() {
    this.db.close()
  }
  backup(path: string) {
    return backup(this.db, path)
  }
  transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = work()
      this.db.exec('COMMIT')
      return result
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  private decrypt(kind: string, id: string, bytes: Uint8Array) {
    const cipher = createDecipheriv('aes-256-gcm', this.key, bytes.subarray(0, 12))
    cipher.setAAD(Buffer.from(kind + ':' + id))
    cipher.setAuthTag(bytes.subarray(12, 28))
    return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()])
  }
  put(kind: string, key: string, value: unknown) {
    const id = hash(key),
      iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.key, iv)
    cipher.setAAD(Buffer.from(kind + ':' + id))
    const encrypted = Buffer.concat([
      cipher.update(Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value))),
      cipher.final(),
    ])
    this.db
      .prepare('INSERT OR REPLACE INTO vault VALUES(?,?,?)')
      .run(kind, id, Buffer.concat([iv, cipher.getAuthTag(), encrypted]))
  }
  bytes(kind: string, key: string) {
    const id = hash(key),
      value = this.db.prepare('SELECT value FROM vault WHERE kind=? AND id=?').get(kind, id)?.value
    return value instanceof Uint8Array ? this.decrypt(kind, id, value) : undefined
  }
  get<T>(kind: string, key: string): T | undefined {
    const bytes = this.bytes(kind, key)
    return bytes ? JSON.parse(bytes.toString()) : undefined
  }
  recent<T>(kind: string, limit = -1): T[] {
    return this.db
      .prepare('SELECT id,value FROM vault WHERE kind=? ORDER BY rowid DESC LIMIT ?')
      .all(kind, limit)
      .map((row) => JSON.parse(this.decrypt(kind, String(row.id), row.value as Uint8Array).toString()))
  }
  has(kind: string, key: string) {
    return !!this.db.prepare('SELECT 1 FROM vault WHERE kind=? AND id=?').get(kind, hash(key))
  }
  remove(kind: string, key: string) {
    this.db.prepare('DELETE FROM vault WHERE kind=? AND id=?').run(kind, hash(key))
  }
  prune(kind: string, keys: string[]) {
    const keep = new Set(keys.map(hash))
    const remove = this.db.prepare('DELETE FROM vault WHERE kind=? AND id=?')
    for (const row of this.db.prepare('SELECT id FROM vault WHERE kind=?').all(kind))
      if (!keep.has(String(row.id))) remove.run(kind, row.id)
  }
  trim(kind: string, count: number) {
    this.db
      .prepare(
        'DELETE FROM vault WHERE rowid IN (SELECT rowid FROM vault WHERE kind=? ORDER BY rowid DESC LIMIT -1 OFFSET ?)',
      )
      .run(kind, count)
  }
  count(kind: string) {
    return Number(this.db.prepare('SELECT COUNT(*) AS n FROM vault WHERE kind=?').get(kind)!.n)
  }
  size() {
    return Number(this.db.prepare('SELECT IFNULL(SUM(length(value)),0) AS bytes FROM vault').get()!.bytes)
  }
}
