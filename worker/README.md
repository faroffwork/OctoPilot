# OctoPilot — Cloudflare Worker GitHub Telegram Bot

A personal multi-account GitHub manager running natively on Cloudflare Workers with KV storage, AES-256-GCM token encryption, GitHub Actions workflow dispatch, Codespaces management, and in-memory ZIP extraction + Git Tree upload.

## Deployment Steps

1. Install dependencies:
   ```bash
   npm install
   ```

2. Create a Cloudflare KV namespace:
   ```bash
   npx wrangler kv namespace create BOT_KV
   ```
   Copy the returned `id` into `wrangler.toml`.

3. Set required Worker secrets:
   ```bash
   npx wrangler secret put TELEGRAM_BOT_TOKEN
   npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
   npx wrangler secret put ENCRYPTION_KEY
   npx wrangler secret put ALLOWED_TELEGRAM_USER_IDS
   ```
   - `TELEGRAM_BOT_TOKEN`: Token from `@BotFather`
   - `TELEGRAM_WEBHOOK_SECRET`: Any random 32+ character string (used to verify Telegram webhook headers & `/setup`)
   - `ENCRYPTION_KEY`: Random 32+ character secret used to AES-256-GCM encrypt your GitHub PATs in KV
   - `ALLOWED_TELEGRAM_USER_IDS`: Comma-separated Telegram numeric user IDs (e.g. `123456789`). The first ID acts as admin unless `ADMIN_TELEGRAM_USER_IDS` is also set; admins can dynamically allow or remove other Telegram users with `/users`.

4. Deploy to Cloudflare Workers:
   ```bash
   npm run deploy
   ```

5. Register the Telegram Webhook & Bot Commands:
   ```bash
   curl -X POST "https://<your-worker>.workers.dev/setup" \
     -H "x-setup-secret: <YOUR_TELEGRAM_WEBHOOK_SECRET>"
   ```
