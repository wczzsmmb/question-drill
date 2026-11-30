import { config } from '../config.js';
import { openDatabase } from './index.js';
import { seedDemo } from './seed.js';

const force = process.argv.includes('--force');
// 演示的个人记录写到哪个账号：--user=2
const userArg = process.argv.find((arg) => arg.startsWith('--user='));
const userId = userArg ? Number(userArg.split('=')[1]) : 1;
const db = openDatabase(config.dbPath);
try {
  const result = seedDemo(db, { force, attachmentsDir: config.attachmentsDir, userId });
  console.log(result.message);
  console.log(`数据库：${config.dbPath}`);
  if (force) console.log('注意：--force 会清空全部练习、卡片与题库后重新写入演示数据（正式题库需 ALLOW_DESTRUCTIVE_SEED=1）。');
} finally {
  db.close();
}
