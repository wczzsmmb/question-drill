import type { FastifyInstance } from 'fastify';
import type { DatabaseHolder } from '../db/index.js';
import { HttpError } from '../lib/http.js';
import type { AppSettings } from '../services/settingsService.js';

export interface AppContext {
  holder: DatabaseHolder;
  attachmentsDir: string;
  clientDist: string;
  settings: AppSettings;
  /** 生产环境（HTTPS）下会话 Cookie 要带 Secure */
  secureCookies: boolean;
}

export function num(v: unknown): number | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

export function bool(v: unknown): boolean {
  return v === true || v === 1 || v === '1' || v === 'true';
}

export function requireNum(v: unknown, label: string): number {
  const n = num(v);
  if (n === undefined) throw new HttpError(400, `${label}无效`, 'bad_request');
  return n;
}

export type Route = (app: FastifyInstance, ctx: AppContext) => void;
