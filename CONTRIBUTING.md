# Contributing to OctoPilot

Thank you for considering contributing to **OctoPilot**!

## Development Setup

1. Fork the repository and create a feature branch:
   ```bash
   git checkout -b feat/your-feature
   ```
2. Install root dependencies:
   ```bash
   npm install
   ```
3. Verify TypeScript checks across both the web console/server and the Cloudflare Worker:
   ```bash
   npm run lint
   npm run build
   npx tsc --noEmit -p worker/tsconfig.json
   ```

## Guidelines

- Keep `worker/src/*` runtime-agnostic (use Web Standard APIs such as `fetch`, `crypto.subtle`, `FormData`, `Blob`, `TextEncoder`) so it runs identically on Cloudflare Workers and Node.js.
- Never commit `.env`, real bot tokens, GitHub PATs, or `.octobak.json` backup files.
- Keep Telegram `callback_data` payloads strictly under 64 bytes by using short lookup maps in `ChatState`.
- Include clear descriptions and steps to verify any changes in pull requests.
