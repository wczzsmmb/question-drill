import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
// dev: server/src -> server ; build: server/dist -> server
const SERVER_ROOT = path.resolve(here, '..');
export const PROJECT_ROOT = path.resolve(SERVER_ROOT, '..');

export const config = {
  port: Number(process.env.PORT ?? 8787),
  host: process.env.HOST ?? '0.0.0.0',
  dataDir: path.resolve(process.env.DATA_DIR ?? path.join(PROJECT_ROOT, 'data')),
  dbPath: '',
  attachmentsDir: '',
  backupsDir: '',
  clientDist: path.resolve(PROJECT_ROOT, 'client', 'dist'),
  isProduction: process.env.NODE_ENV === 'production',
};

config.dbPath = path.resolve(process.env.DATABASE_PATH ?? path.join(config.dataDir, 'kaoyan.db'));
config.attachmentsDir = path.join(config.dataDir, 'attachments');
config.backupsDir = path.join(config.dataDir, 'backups');
