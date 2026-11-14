import fs from 'node:fs';
import os from 'node:os';
import { config } from './config.js';
import { DatabaseHolder } from './db/index.js';
import { seedDemo } from './db/seed.js';
import { buildApp } from './app.js';

fs.mkdirSync(config.dataDir, { recursive: true });
fs.mkdirSync(config.attachmentsDir, { recursive: true });
fs.mkdirSync(config.backupsDir, { recursive: true });

const holder = new DatabaseHolder(config.dbPath);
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
