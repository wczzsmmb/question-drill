import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { type DatabaseHolder, integrityCheck, migrate } from '../db/index.js';
import { badRequest, notFound } from '../lib/http.js';

export interface BackupManifest {
  name: string;
  createdAt: string;
  dbFile: string;
  schemaVersion: number;
  counts: Record<string, number>;
  attachments: { name: string; size: number }[];
  note?: string;
}

const NAME_RE = /^[A-Za-z0-9._-]+$/;
const IMAGE_EXT: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

function schemaVersion(db: Database.Database): number {
  const row = db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as { v: number } | undefined;
  return row?.v ?? 0;
}

function tableCounts(db: Database.Database): Record<string, number> {
  const tables = [
    'collections',
    'papers',
    'questions',
    'practice_sessions',
    'question_attempts',
    'cards',
    'card_reviews',
    'annotations',
  ];
  const result: Record<string, number> = {};
  for (const table of tables) {
    try {
      result[table] = (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
    } catch {
      result[table] = -1;
    }
  }
  return result;
}

async function listAttachmentNames(dir: string): Promise<{ name: string; size: number }[]> {
  try {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    const result: { name: string; size: number }[] = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const stat = await fsp.stat(path.join(dir, entry.name));
      result.push({ name: entry.name, size: stat.size });
    }
    return result;
  } catch {
    return [];
  }
}

export async function createBackup(
  holder: DatabaseHolder,
  attachmentsDir: string,
  prefix = 'backup',
  note?: string,
): Promise<BackupManifest> {
  const backupsDir = path.join(path.dirname(holder.file), 'backups');
  await fsp.mkdir(backupsDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
  let name = `${prefix}-${stamp}`;
  let counter = 1;
  while (fs.existsSync(path.join(backupsDir, name))) {
    name = `${prefix}-${stamp}-${counter++}`;
  }
  const dir = path.join(backupsDir, name);
  await fsp.mkdir(dir, { recursive: true });
  const dbFile = 'kaoyan.db';
  await holder.db.backup(path.join(dir, dbFile));
  const attachments = await listAttachmentNames(attachmentsDir);
  if (attachments.length > 0) {
    await fsp.cp(attachmentsDir, path.join(dir, 'attachments'), { recursive: true });
  }
  const manifest: BackupManifest = {
    name,
    createdAt: new Date().toISOString(),
    dbFile,
    schemaVersion: schemaVersion(holder.db),
    counts: tableCounts(holder.db),
    attachments,
    note,
  };
  await fsp.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  return manifest;
}

export async function listBackups(holder: DatabaseHolder): Promise<BackupManifest[]> {
  const backupsDir = path.join(path.dirname(holder.file), 'backups');
  let entries: fs.Dirent[] = [];
  try {
    entries = await fsp.readdir(backupsDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const result: BackupManifest[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    try {
      const manifest = JSON.parse(
        await fsp.readFile(path.join(backupsDir, entry.name, 'manifest.json'), 'utf8'),
      ) as BackupManifest;
      const stat = await fsp.stat(path.join(backupsDir, entry.name, manifest.dbFile));
      result.push({ ...manifest, dbFile: manifest.dbFile, note: manifest.note, size: stat.size } as BackupManifest);
    } catch {
      /* 跳过不完整备份 */
    }
  }
  return result.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function backupDir(holder: DatabaseHolder, name: string): string {
  if (!NAME_RE.test(name)) throw badRequest('备份名称无效');
  return path.join(path.dirname(holder.file), 'backups', name);
}

async function readManifest(holder: DatabaseHolder, name: string): Promise<BackupManifest> {
  const dir = backupDir(holder, name);
  try {
    return JSON.parse(await fsp.readFile(path.join(dir, 'manifest.json'), 'utf8')) as BackupManifest;
  } catch {
    throw notFound('备份不存在或缺少清单');
  }
}

export async function deleteBackup(holder: DatabaseHolder, name: string): Promise<void> {
  const manifest = await readManifest(holder, name);
  const dir = backupDir(holder, manifest.name);
  await fsp.rm(dir, { recursive: true, force: true });
}

export async function restoreBackup(
  holder: DatabaseHolder,
  attachmentsDir: string,
  name: string,
): Promise<{ restored: string; preRestoreBackup: string; warnings: string[] }> {
  const manifest = await readManifest(holder, name);
  const dir = backupDir(holder, manifest.name);
  const sourceDb = path.join(dir, manifest.dbFile);
  const warnings: string[] = [];
  if (!fs.existsSync(sourceDb)) throw notFound('备份数据库文件缺失');

  // 恢复前先校验备份完整性，并自动保留当前数据。
  const check = new Database(sourceDb, { readonly: true });
  try {
    const integrity = integrityCheck(check as unknown as Database.Database);
    if (!integrity.ok) throw badRequest('备份数据库完整性校验失败');
    const hasMigrations = check
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='schema_migrations'")
      .get();
    if (!hasMigrations) throw badRequest('备份不是本应用的数据库');
    const version = schemaVersion(check as unknown as Database.Database);
    if (version > manifest.schemaVersion) warnings.push('备份记录的模式版本高于清单标注');
  } finally {
    check.close();
  }

  const pre = await createBackup(holder, attachmentsDir, 'pre-restore', `恢复 ${manifest.name} 前自动备份`);

  const stagingAttachments = path.join(dir, 'attachments');
  holder.close();
  try {
    for (const suffix of ['-wal', '-shm']) {
      const f = holder.file + suffix;
      if (fs.existsSync(f)) await fsp.rm(f);
    }
    await fsp.copyFile(sourceDb, holder.file);
    await fsp.rm(attachmentsDir, { recursive: true, force: true });
    await fsp.mkdir(attachmentsDir, { recursive: true });
    if (fs.existsSync(stagingAttachments)) {
      await fsp.cp(stagingAttachments, attachmentsDir, { recursive: true });
    }
    holder.reopen();
    migrate(holder.db);
    const integrity = integrityCheck(holder.db);
    if (!integrity.ok) {
      throw new Error(`恢复后完整性校验失败：${integrity.messages.join('; ')}`);
    }
  } catch (error) {
    holder.reopen();
    throw badRequest(`恢复失败，已尝试重新打开原数据库：${(error as Error).message}`);
  }
  return { restored: manifest.name, preRestoreBackup: pre.name, warnings };
}

export async function saveAttachment(
  attachmentsDir: string,
  buffer: Buffer,
  mime: string,
  originalName: string,
): Promise<{ url: string; fileName: string }> {
  const ext = IMAGE_EXT[mime];
  if (!ext) throw badRequest('只支持 PNG、JPEG、WebP、GIF 图片');
  if (buffer.length > 8 * 1024 * 1024) throw badRequest('图片不能超过 8MB');
  await fsp.mkdir(attachmentsDir, { recursive: true });
  const fileName = `${crypto.randomBytes(10).toString('hex')}${ext}`;
  await fsp.writeFile(path.join(attachmentsDir, fileName), buffer);
  return { url: `/api/attachments/${fileName}`, fileName: path.parse(originalName).name };
}
