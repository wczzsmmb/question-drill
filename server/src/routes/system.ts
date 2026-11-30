import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { badRequest, forbidden } from '../lib/http.js';
import { getSettings, updateSettings, type AppSettings } from '../services/settingsService.js';
import { overview } from '../services/statsService.js';
import { createBackup, deleteBackup, listBackups, restoreBackup } from '../services/backupService.js';
import { integrityCheck } from '../db/index.js';
import type { AppContext } from './context.js';

function parse<T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw badRequest(result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('；'));
  }
  return result.data;
}

export function systemRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get('/settings', () => getSettings(ctx.holder.db));

  app.put('/settings', (req) => {
    const body = parse(
      z.object({
        readingFontSize: z.number().optional(),
        readingLineHeight: z.number().optional(),
        readingLetterSpacing: z.number().optional(),
        timerMinutes: z.number().optional(),
        autoPauseOnHidden: z.boolean().optional(),
        reviewIntervals: z
          .object({
            again: z.number().optional(),
            hard: z.number().optional(),
            good: z.array(z.number()).optional(),
            seen: z.number().optional(),
          })
          .optional(),
        showDemoNotice: z.boolean().optional(),
        soundEnabled: z.boolean().optional(),
        headerMode: z.enum(['date', 'countdown', 'custom']).optional(),
        headerLabel: z.string().optional(),
        headerTarget: z.string().optional(),
        headerDoneText: z.string().optional(),
        headerText: z.string().optional(),
      }),
      req.body,
    );
    return updateSettings(ctx.holder.db, body as Partial<AppSettings>);
  });

  app.get('/stats', () => overview(ctx.holder.db));

  app.get('/health', () => {
    const integrity = integrityCheck(ctx.holder.db);
    return {
      ok: integrity.ok,
      database: ctx.holder.file,
      tables: ctx.holder.db
        .prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table'")
        .get(),
      integrity: integrity.messages,
    };
  });

  /** 备份里装着所有人的数据，只有管理员能看、能建、能删、能恢复 */
  const requireAdmin = (req: FastifyRequest) => {
    if (req.user?.role !== 'admin') throw forbidden('只有管理员能操作备份');
  };

  app.get('/backups', async (req) => {
    requireAdmin(req);
    return listBackups(ctx.holder);
  });

  app.post('/backups', async (req) => {
    requireAdmin(req);
    const body = (req.body ?? {}) as { note?: string };
    const manifest = await createBackup(ctx.holder, ctx.attachmentsDir, 'backup', body.note);
    return manifest;
  });

  app.post('/backups/:name/restore', async (req) => {
    requireAdmin(req);
    const name = (req.params as { name: string }).name;
    const body = (req.body ?? {}) as { confirm?: boolean };
    if (!body.confirm) throw badRequest('恢复备份需要明确确认');
    return restoreBackup(ctx.holder, ctx.attachmentsDir, name);
  });

  app.delete('/backups/:name', async (req) => {
    requireAdmin(req);
    const name = (req.params as { name: string }).name;
    await deleteBackup(ctx.holder, name);
    return { ok: true };
  });

  app.post('/uploads/image', async (req, reply) => {
    const file = await req.file();
    if (!file) throw badRequest('请选择图片文件');
    const buffer = await file.toBuffer();
    const { saveAttachment } = await import('../services/backupService.js');
    const result = await saveAttachment(ctx.attachmentsDir, buffer, file.mimetype, file.filename);
    return reply.send(result);
  });
}
