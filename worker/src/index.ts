import { handleTelegramUpdate } from './bot';
import { timingSafeEqualStr } from './crypto';
import { HttpTelegramClient } from './telegram';
import type { TelegramUpdate, WorkerEnv } from './types';

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'GET' && url.pathname === '/') {
      return Response.json({
        service: 'octopilot-github-telegram-bot',
        status: 'ok',
        webhookEndpoint: '/webhook',
      });
    }

    if (request.method === 'POST' && url.pathname === '/setup') {
      const authHeader = request.headers.get('x-setup-secret') || '';
      if (!env.TELEGRAM_WEBHOOK_SECRET || !timingSafeEqualStr(authHeader, env.TELEGRAM_WEBHOOK_SECRET)) {
        return new Response('Unauthorized', { status: 401 });
      }
      const tg = new HttpTelegramClient(env.TELEGRAM_BOT_TOKEN);
      const webhookUrl = `${url.origin}/webhook`;
      await tg.setWebhook(webhookUrl, env.TELEGRAM_WEBHOOK_SECRET);
      await tg.setMyCommands();
      return Response.json({ ok: true, webhookUrl });
    }

    if (request.method === 'POST' && url.pathname === '/webhook') {
      if (env.TELEGRAM_WEBHOOK_SECRET) {
        const headerSecret = request.headers.get('x-telegram-bot-api-secret-token') || '';
        if (!timingSafeEqualStr(headerSecret, env.TELEGRAM_WEBHOOK_SECRET)) {
          return new Response('Forbidden', { status: 403 });
        }
      }

      if (!env.TELEGRAM_BOT_TOKEN || !env.ENCRYPTION_KEY) {
        return new Response('Missing required Worker secrets.', { status: 500 });
      }

      let update: TelegramUpdate;
      try {
        update = (await request.json()) as TelegramUpdate;
      } catch {
        return new Response('Invalid JSON body', { status: 400 });
      }

      const tg = new HttpTelegramClient(env.TELEGRAM_BOT_TOKEN);
      try {
        await handleTelegramUpdate(env, tg, update);
      } catch (err) {
        console.error('Telegram update processing error:', err);
      }

      return Response.json({ ok: true });
    }

    return new Response('Not Found', { status: 404 });
  },
};
