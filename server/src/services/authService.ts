import crypto from 'node:crypto';
import { type DB, nowIso } from '../db/index.js';
import { badRequest, forbidden, notFound, unauthorized } from '../lib/http.js';

/**
 * 账号与会话。
 *
 * 只能手动建号（CLI `npm -w server run user:add`），没有注册、没有找回密码、
 * 也没有「管理员在网页里加人」的接口——攻击面越小越好。
 *
 * 密码用 node:crypto 的 scrypt（零依赖，N=2^15）。库里只存 hash，
 * 会话表只存 token 的 sha256，cookie 里才是明文 token。
 */

export interface UserRow {
  id: number;
  username: string;
  display_name: string;
  password_hash: string;
  role: 'admin' | 'member';
  disabled: number;
  created_at: string;
  last_login_at: string | null;
}

export interface PublicUser {
  id: number;
  username: string;
  displayName: string;
  role: 'admin' | 'member';
  disabled: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export function toPublicUser(row: UserRow): PublicUser {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name || row.username,
    role: row.role,
    disabled: Number(row.disabled) === 1,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
  };
}

// ── 密码 ────────────────────────────────────────────────────────────
const SCRYPT_N = 32768;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 64;
const SALT_LEN = 16;

function scrypt(password: string, salt: Buffer, n: number, r: number, p: number): Buffer {
  return crypto.scryptSync(password.normalize('NFKC'), salt, KEY_LEN, { N: n, r, p, maxmem: 256 * 1024 * 1024 });
}

/** 存进库的格式：scrypt$N$r$p$salt$hash（都是 base64） */
export function hashPassword(password: string, salt?: Buffer): string {
  const useSalt = salt ?? crypto.randomBytes(SALT_LEN);
  const hash = scrypt(password, useSalt, SCRYPT_N, SCRYPT_R, SCRYPT_P);
  return ['scrypt', SCRYPT_N, SCRYPT_R, SCRYPT_P, useSalt.toString('base64'), hash.toString('base64')].join('$');
}

/** 常数时间比对；密码不对或 hash 格式坏掉都返回 false */
export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltB64, hashB64] = parts;
  try {
    const salt = Buffer.from(saltB64, 'base64');
    const expected = Buffer.from(hashB64, 'base64');
    const actual = scrypt(password, salt, Number(n), Number(r), Number(p));
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

/** 给 CLI 用的随机密码：好念、好抄（去掉容易看错的 0/O/1/l/I） */
export function randomPassword(length = 14): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

// ── 用户 ────────────────────────────────────────────────────────────
const USERNAME_RE = /^[A-Za-z0-9_\u4e00-\u9fa5.-]{2,24}$/;

export function findUser(db: DB, username: string): UserRow | undefined {
  return db.prepare('SELECT * FROM users WHERE username = ?').get(username.trim()) as UserRow | undefined;
}

export function getUser(db: DB, id: number): UserRow | undefined {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
}

export function countUsers(db: DB): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
}

export function listUsers(db: DB): PublicUser[] {
  return (db.prepare('SELECT * FROM users ORDER BY id ASC').all() as UserRow[]).map(toPublicUser);
}

export interface CreateUserInput {
  username: string;
  password: string;
  displayName?: string;
  role?: 'admin' | 'member';
}

export function createUser(db: DB, input: CreateUserInput): PublicUser {
  const username = input.username.trim();
  if (!USERNAME_RE.test(username)) throw badRequest('用户名只能是 2~24 位的字母、数字、下划线、点、横线或汉字');
  if (input.password.length < 8) throw badRequest('密码至少 8 位');
  if (findUser(db, username)) throw badRequest(`用户名「${username}」已经存在`);
  const at = nowIso();
  const info = db
    .prepare(
      `INSERT INTO users (username, display_name, password_hash, role, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(username, input.displayName?.trim() || username, hashPassword(input.password), input.role ?? 'member', at);
  return toPublicUser(getUser(db, Number(info.lastInsertRowid))!);
}

export function setPassword(db: DB, userId: number, password: string): void {
  if (password.length < 8) throw badRequest('密码至少 8 位');
  const user = getUser(db, userId);
  if (!user) throw notFound('账号不存在');
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(password), userId);
  // 改密码后把这个人所有会话踢掉
  db.prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(userId);
}

export function setDisabled(db: DB, userId: number, disabled: boolean): void {
  const user = getUser(db, userId);
  if (!user) throw notFound('账号不存在');
  if (userId === 1 && disabled) throw forbidden('不能禁用 1 号账号');
  db.prepare('UPDATE users SET disabled = ? WHERE id = ?').run(disabled ? 1 : 0, userId);
  if (disabled) db.prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(userId);
}

/**
 * 首次启动兜底：1 号账号是迁移时插的占位（密码锁定），
 * 这里按 ADMIN_PASSWORD 设密码；没给就随机生成并打印到控制台（只打印这一次）。
 */
export function bootstrapAdmin(db: DB, password?: string): { created: boolean; password?: string } {
  const admin = getUser(db, 1);
  if (!admin || admin.password_hash !== '!') return { created: false };
  const usePassword = password?.trim() || randomPassword();
  if (usePassword.length < 8) throw badRequest('ADMIN_PASSWORD 至少 8 位');
  db.prepare('UPDATE users SET password_hash = ?, created_at = ? WHERE id = 1').run(
    hashPassword(usePassword),
    admin.created_at || nowIso(),
  );
  return { created: true, password: password?.trim() ? undefined : usePassword };
}

// ── 会话 ────────────────────────────────────────────────────────────
export const SESSION_COOKIE = 'ky_sid';
/**
 * 一次登录管很久：Cookie 和库里的会话都按 400 天（浏览器 Cookie 上限）发，
 * 并且每次访问都把到期时间往后推——只要在用就永远不用重新登录。
 */
export const SESSION_DAYS = 400;
export const SESSION_MAX_AGE_SECONDS = SESSION_DAYS * 86_400;
/** 续期节流：最多 10 分钟写一次库、刷一次 Cookie，别每条请求都落盘 */
const TOUCH_MS = 10 * 60 * 1000;

function tokenHash(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export interface Session {
  token: string;
  expiresAt: string;
}

export function createSession(
  db: DB,
  userId: number,
  meta: { userAgent?: string | null; ip?: string | null; now?: Date } = {},
): Session {
  const now = meta.now ?? new Date();
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(now.getTime() + SESSION_DAYS * 86_400_000);
  db.prepare(
    `INSERT INTO auth_sessions (token_hash, user_id, created_at, expires_at, last_seen_at, user_agent, ip)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    tokenHash(token),
    userId,
    now.toISOString(),
    expires.toISOString(),
    now.toISOString(),
    meta.userAgent ?? null,
    meta.ip ?? null,
  );
  db.prepare('DELETE FROM auth_sessions WHERE expires_at <= ?').run(now.toISOString());
  return { token, expiresAt: expires.toISOString() };
}

/**
 * 校验 cookie 里的 token；过期/禁用/不存在都返回 null。
 * renewed=true 表示这次该顺手把 Cookie 的 Max-Age 也续上（否则库里的会话还活着，
 * 浏览器端 Cookie 却先到期了，人就被退出了）。
 */
export function resolveSession(
  db: DB,
  token: string,
  options: { now?: Date } = {},
): { user: PublicUser; renewed: boolean } | null {
  if (!token) return null;
  const now = options.now ?? new Date();
  const row = db
    .prepare(
      `SELECT s.last_seen_at, s.expires_at, u.*
       FROM auth_sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`,
    )
    .get(tokenHash(token)) as (UserRow & { last_seen_at: string; expires_at: string }) | undefined;
  if (!row) return null;
  if (row.expires_at <= now.toISOString()) {
    db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(tokenHash(token));
    return null;
  }
  if (Number(row.disabled) === 1) return null;
  let renewed = false;
  if (now.getTime() - Date.parse(row.last_seen_at) > TOUCH_MS) {
    const nextExpiry = new Date(now.getTime() + SESSION_DAYS * 86_400_000).toISOString();
    db.prepare('UPDATE auth_sessions SET last_seen_at = ?, expires_at = ? WHERE token_hash = ?').run(
      now.toISOString(),
      nextExpiry,
      tokenHash(token),
    );
    renewed = true;
  }
  return { user: toPublicUser(row), renewed };
}

export function revokeSession(db: DB, token: string): void {
  db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(tokenHash(token));
}

// ── 登录（带频率限制） ───────────────────────────────────────────────
const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60 * 1000;

interface FailureRecord {
  count: number;
  firstAt: number;
  lockedUntil: number;
}

const failures = new Map<string, FailureRecord>();

function failureKey(username: string, ip: string): string {
  return `${ip}|${username.trim().toLowerCase()}`;
}

/** 现在还锁着就返回还要等多少秒 */
export function loginLockSeconds(username: string, ip: string, now = Date.now()): number {
  const record = failures.get(failureKey(username, ip));
  if (!record || record.lockedUntil <= now) return 0;
  return Math.ceil((record.lockedUntil - now) / 1000);
}

function recordFailure(username: string, ip: string, now: number): void {
  const key = failureKey(username, ip);
  const record = failures.get(key);
  if (!record || now - record.firstAt > LOCK_MS) {
    failures.set(key, { count: 1, firstAt: now, lockedUntil: 0 });
    return;
  }
  record.count += 1;
  if (record.count >= MAX_FAILURES) record.lockedUntil = now + LOCK_MS;
}

function clearFailures(username: string, ip: string): void {
  failures.delete(failureKey(username, ip));
}

/** 测试用：清空频率限制 */
export function resetLoginFailures(): void {
  failures.clear();
}

export interface LoginResult {
  user: PublicUser;
  session: Session;
}

/** 登录失败一律回同一句话，不告诉对方是用户名错还是密码错 */
export function login(
  db: DB,
  input: { username: string; password: string; ip?: string; userAgent?: string; now?: Date },
): LoginResult {
  const now = input.now ?? new Date();
  const ip = input.ip ?? '';
  const wait = loginLockSeconds(input.username, ip, now.getTime());
  if (wait > 0) throw unauthorized(`密码错误次数太多，请 ${Math.ceil(wait / 60)} 分钟后再试`);

  const user = findUser(db, input.username);
  const ok = !!user && user.password_hash !== '!' && verifyPassword(input.password, user.password_hash);
  if (!user || !ok) {
    recordFailure(input.username, ip, now.getTime());
    throw unauthorized('用户名或密码不正确');
  }
  if (Number(user.disabled) === 1) throw forbidden('账号已被禁用，找管理员处理');

  clearFailures(input.username, ip);
  db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(now.toISOString(), user.id);
  return {
    user: toPublicUser({ ...user, last_login_at: now.toISOString() }),
    session: createSession(db, user.id, { userAgent: input.userAgent, ip, now }),
  };
}

/**
 * 自己改密码：校验旧密码 → 换新 hash → 踢掉其它设备的会话，
 * 当前这台（keepToken）保留，改完不用重新登录。
 */
export function changeOwnPassword(
  db: DB,
  userId: number,
  current: string,
  next: string,
  keepToken?: string,
): void {
  const user = getUser(db, userId);
  if (!user) throw unauthorized();
  if (user.password_hash === '!' || !verifyPassword(current, user.password_hash)) throw badRequest('当前密码不正确');
  if (next.length < 8) throw badRequest('密码至少 8 位');
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(next), userId);
  if (keepToken) {
    const keep = tokenHash(keepToken);
    db.prepare('DELETE FROM auth_sessions WHERE user_id = ? AND token_hash <> ?').run(userId, keep);
  } else {
    db.prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(userId);
  }
}
