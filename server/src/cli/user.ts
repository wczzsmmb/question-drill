/**
 * 账号管理 CLI —— 本应用没有注册，所有账号只能在这里手动加。
 *
 *   npm -w server run user -- list
 *   npm -w server run user -- add sun --name 孙同学
 *   npm -w server run user -- add lisi --role admin
 *   npm -w server run user -- passwd sun
 *   npm -w server run user -- disable sun
 *   npm -w server run user -- enable sun
 *
 * 密码不写在命令行里（会进 shell history）：交互输入时不回显，
 * 或者加 --random 直接生成一个打印出来。
 */
import readline from 'node:readline';
import { config } from '../config.js';
import { DatabaseHolder } from '../db/index.js';
import {
  createUser,
  findUser,
  getUser,
  listUsers,
  randomPassword,
  setDisabled,
  setPassword,
} from '../services/authService.js';

const USAGE = `账号管理（没有注册，只能手动加）

  user add <用户名> [--name 昵称] [--role admin|member] [--random]
  user list
  user passwd <用户名> [--random]
  user disable <用户名>
  user enable <用户名>

用户名 2~24 位：字母、数字、下划线、点、横线、汉字。
密码至少 8 位；不给就交互输入（不回显），或用 --random 生成。`;

function fail(message: string): never {
  console.error(`\n✗ ${message}\n`);
  process.exit(1);
}

/** 交互读一行（不回显输入内容） */
async function askHidden(question: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  const anyRl = rl as unknown as { _writeToOutput?: (text: string) => void };
  const original = anyRl._writeToOutput?.bind(rl);
  anyRl._writeToOutput = (text: string) => {
    // 只把提示语和换行输出，用户敲的字符不回显
    if (text.includes(question)) original?.(text);
  };
  const answer = await new Promise<string>((resolve) => rl.question(question, resolve));
  anyRl._writeToOutput = original;
  rl.close();
  process.stdout.write('\n');
  return answer;
}

async function readPassword(flags: Map<string, string | true>, label: string): Promise<string> {
  if (flags.has('random')) return randomPassword();
  const fromFlag = flags.get('password');
  if (typeof fromFlag === 'string') return fromFlag;
  const first = await askHidden(`${label}：`);
  const second = await askHidden('再输一次：');
  if (first !== second) fail('两次输入的密码不一致');
  if (first.length < 8) fail('密码至少 8 位');
  return first;
}

function printUserRow(row: { id: number; username: string; displayName: string; role: string; disabled: boolean; lastLoginAt: string | null }) {
  const flags = [row.role === 'admin' ? 'admin' : '', row.disabled ? '已禁用' : '', row.lastLoginAt ? `上次登录 ${row.lastLoginAt.slice(0, 16).replace('T', ' ')}` : '从未登录']
    .filter(Boolean)
    .join(' · ');
  console.log(`  ${String(row.id).padStart(2)}  ${row.username.padEnd(14)} ${row.displayName.padEnd(12)} ${flags}`);
}

function parseArgs(argv: string[]): { positional: string[]; flags: Map<string, string | true> } {
  const positional: string[] = [];
  const flags = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i];
    if (item.startsWith('--')) {
      const key = item.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        flags.set(key, next);
        i += 1;
      } else {
        flags.set(key, true);
      }
    } else {
      positional.push(item);
    }
  }
  return { positional, flags };
}

async function main(): Promise<void> {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const [command, username] = positional;
  if (!command || command === 'help' || flags.has('help')) {
    console.log(USAGE);
    return;
  }
  if (flags.has('help')) {
    console.log(USAGE);
    return;
  }

  const holder = new DatabaseHolder(config.dbPath);
  const db = holder.db;
  try {
    switch (command) {
      case 'list': {
        const users = listUsers(db);
        if (users.length === 0) {
          console.log('还没有账号，用 `user add <用户名>` 建一个');
          return;
        }
        console.log(`\n共 ${users.length} 个账号：`);
        users.forEach(printUserRow);
        console.log('');
        return;
      }
      case 'add': {
        if (!username) fail('用法：user add <用户名> [--name 昵称] [--role admin|member] [--random]');
        const role = flags.get('role') === 'admin' ? 'admin' : 'member';
        const password = await readPassword(flags, '设置密码');
        const user = createUser(db, {
          username,
          password,
          displayName: typeof flags.get('name') === 'string' ? (flags.get('name') as string) : undefined,
          role,
        });
        console.log(`\n✓ 已创建账号 ${user.username}（${user.displayName}，${user.role}）`);
        if (flags.has('random')) console.log(`  密码：${password}   ← 只显示这一次，请自己记好`);
        console.log('');
        return;
      }
      case 'passwd': {
        if (!username) fail('用法：user passwd <用户名> [--random]');
        const user = findUser(db, username) ?? fail(`没有这个账号：${username}`);
        const password = await readPassword(flags, '设置新密码');
        setPassword(db, user.id, password);
        console.log(`\n✓ 已重置 ${user.username} 的密码${flags.has('random') ? `：${password}   ← 只显示这一次` : ''}\n`);
        return;
      }
      case 'disable':
      case 'enable': {
        if (!username) fail(`用法：user ${command} <用户名>`);
        const user = findUser(db, username) ?? fail(`没有这个账号：${username}`);
        setDisabled(db, user.id, command === 'disable');
        console.log(`\n✓ ${user.username} 已${command === 'disable' ? '禁用（其会话全部失效）' : '启用'}\n`);
        return;
      }
      default: {
        // 兼容 `user sun` 这种写法：当成 add
        const user = getUser(db, Number(command));
        if (user && !username) fail(`未知命令：${command}`);
        const password = await readPassword(flags, '设置密码');
        const created = createUser(db, { username: command, password });
        console.log(`\n✓ 已创建账号 ${created.username}\n`);
        return;
      }
    }
  } finally {
    holder.close();
  }
}

await main();
