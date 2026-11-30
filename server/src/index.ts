import fs from 'node:fs';
import os from 'node:os';
import { config } from './config.js';
import { DatabaseHolder } from './db/index.js';
import { seedDemo } from './db/seed.js';
import { buildApp } from './app.js';
import { bootstrapAdmin } from './services/authService.js';

fs.mkdirSync(config.dataDir, { recursive: true });
fs.mkdirSync(config.attachmentsDir, { recursive: true });
fs.mkdirSync(config.backupsDir, { recursive: true });

const holder = new DatabaseHolder(config.dbPath);

// 1 号账号是迁移时插的占位（密码锁定）：这里按 ADMIN_PASSWORD 设密码，
// 没给就随机生成并打印一次（只打印这一次，抄下来或者之后用 CLI 重置）
const bootstrap = bootstrapAdmin(holder.db, process.env.ADMIN_PASSWORD);
if (bootstrap.created && bootstrap.password) {
  console.log(`\n[账号] 已创建管理员 admin，初始密码：${bootstrap.password}`);
  console.log(`[账号] 登录后请在设置页改密码；忘了就用 npm -w server run user -- passwd admin 重置\n`);
}

if (process.env.SEED_DEMO !== '0') {
  const result = seedDemo(holder.db, {
    attachmentsDir: config.attachmentsDir,
  });
  if (result.seeded) console.log(`[seed] ${result.message}`);
}

const app = await buildApp({
  holder,
  attachmentsDir: config.attachmentsDir,
  clientDist: config.clientDist,
  logger: { level: process.env.LOG_LEVEL ?? 'info' },
  // 只有显式 COOKIE_SECURE=1 或请求走 https 时才加 Secure，局域网 http 直接能用
  secureCookies: process.env.COOKIE_SECURE === '1',
});

await app.listen({ port: config.port, host: config.host });
const lan = Object.values(os.networkInterfaces())
  .flat()
  .filter((i): i is os.NetworkInterfaceInfo => !!i && i.family === 'IPv4' && !i.internal)
  .map((i) => i.address);
console.log(`\n考研政治练习服务已启动`);
console.log(`  本机：http://localhost:${config.port}`);
for (const ip of lan) console.log(`  手机（同一局域网）：http://${ip}:${config.port}`);
console.log(`  数据库：${config.dbPath}\n`);

let closing = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    if (closing) return;
    closing = true;
    try {
      await app.close();
      holder.close();
    } finally {
      process.exit(0);
    }
  });
}
