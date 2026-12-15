# OctoPilot

**Multi-account GitHub control plane via Telegram Bot & Web Console — built for Cloudflare Workers (Webhooks + KV) and Node.js (Long Polling).**

[![TypeScript](https://img.shields.io/badge/TypeScript-5.x%2F7.x-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers%20%2B%20KV-F38020?style=flat-square&logo=cloudflare&logoColor=white)](https://workers.cloudflare.com/)
[![Telegram Bot API](https://img.shields.io/badge/Telegram-Bot%20API-26A5E4?style=flat-square&logo=telegram&logoColor=white)](https://core.telegram.org/bots/api)
[![License: MIT](https://img.shields.io/badge/License-MIT-10B981?style=flat-square)](./LICENSE)

OctoPilot lets you manage multiple GitHub accounts directly from Telegram or an authenticated browser workspace. Connect multiple Personal Access Tokens (PATs), switch active accounts on the fly, browse and edit repositories, trigger GitHub Actions workflows with parsed YAML inputs, manage Codespaces, publish `.zip` archives straight to new repositories, back up and restore your encrypted tokens via Telegram chat, and control which Telegram users can access your bot.

---

## Key Features

- **Multi-Account GitHub PAT Vault**
  - Connect any number of Classic or Fine-Grained GitHub Personal Access Tokens.
  - Auto-deletes token messages in Telegram immediately after validation and stores tokens encrypted with **AES-256-GCM** (`crypto.subtle`).
  - Paginated account list, instant switching, search filtering, scope inspection, and GitHub profile editing (`name`, `bio`, `company`, `location`, `blog`).
- **Full Repository & File Management**
  - List, filter (`All` / `Private` / `Public`), and search repositories.
  - Create repositories, edit metadata (rename, description, visibility, archive status, homepage, topics, default branch, feature toggles), and permanently delete repositories with name confirmation.
  - Browse repository directories, preview/edit/create/delete files directly from Telegram or the Web Console, manage branches, and invite/remove collaborators.
- **GitHub Actions Workflow Dispatch**
  - Automatically parses `.github/workflows/*.yml` `workflow_dispatch` inputs (including defaults, required fields, choices, and descriptions) and dispatches runs on your chosen branch.
- **GitHub Codespaces Control**
  - List existing Codespaces across accounts or repositories, create new Codespaces with machine selection, start/stop instances, and open them directly in the browser.
- **In-Memory ZIP-to-Repo Publisher**
  - Upload a `.zip` archive in Telegram (`/newrepo` or direct upload) or in the Web Console.
  - Extracts files in memory using `fflate`, strips single root wrapper folders, skips unsafe/metadata entries (`.git`, `__MACOSX`, `.DS_Store`), creates the GitHub repository, and commits the entire tree atomically via the GitHub Git Trees API.
- **Encrypted Telegram Backup & `/restore`**
  - Automatically uploads an encrypted `.octobak.json` snapshot of all connected GitHub tokens to your private Telegram DM whenever a new account is added (toggleable on/off).
  - Run `/restore` after a server restart (reply directly to any backup file in Telegram, forward/send `.octobak.json`, paste tokens line-by-line, or upload the backup file in the Web Console) to re-validate and restore all accounts.
- **Telegram-Gated Web Console (`/webtoken`)**
  - Access to the web workspace requires a single-use, 15-minute temporary access token (`octo_...`) generated inside Telegram via `/webtoken`, keeping each user isolated to their own Telegram user ID and GitHub vault.
- **Admin Multi-User Access Control (`/users`)**
  - Supports allowlist-only mode (with an inline **Request Access** flow for unauthorized users) or open-access mode.
  - Admins can approve/dismiss requests, allow or revoke Telegram user IDs, and manage Long Polling or Cloudflare Worker exports while non-admin members only see their own GitHub workspace.
- **Dual Runtime Architecture**
  - **Node.js + Express (`server.ts`)**: Runs Telegram Long Polling (`getUpdates`), serves the React + Vite Web Console, and shares the exact same bot core.
  - **Cloudflare Workers (`worker/`)**: Zero-cold-start edge webhook handler backed by Cloudflare Workers KV.

---

## Architecture & Project Structure

```text
OctoPilot/
├── server.ts                    # Express server, Telegram Long Poller, Web Auth & GitHub API proxy
├── index.html                   # Web Console entry point
├── package.json                 # Root full-stack dependencies & scripts
├── .env.example                 # Environment variable template
├── LICENSE                      # MIT License
├── src/                         # React + TypeScript + Tailwind Web Console
│   ├── App.tsx                  # Role-aware shell & navigation
│   ├── types/app.ts             # Shared frontend API types
│   └── components/
│       ├── WebAuthGate.tsx      # Bot-issued /webtoken login & first-run bot bootstrap
│       ├── LongPollingPanel.tsx # Admin long polling controls & masked live event feed
│       ├── GitHubWorkspace.tsx  # Accounts, backup/restore, repos, files, branches, workflows, Codespaces
│       ├── ZipPublisher.tsx     # ZIP-to-Repo publisher & open-source GitHub repo exporter
│       ├── AccessControlPanel.tsx # Admin Telegram user allowlist & request queue
│       └── CloudflareDeploy.tsx # Worker bundle preview, ZIP download & webhook registration
└── worker/                      # Standalone Cloudflare Worker package
    ├── wrangler.toml            # Cloudflare Worker & BOT_KV binding configuration
    ├── package.json
    ├── tsconfig.json
    └── src/
        ├── index.ts             # Worker fetch entrypoint (/webhook, /setup, health)
        ├── bot.ts               # Telegram command & inline callback state machine
        ├── github.ts            # GitHub REST API v3 & Git Trees ZIP publisher
        ├── backup.ts            # Encrypted .octobak.json builder & /restore engine
        ├── storage.ts           # KV persistence for accounts, chat state, auth tokens & access control
        ├── telegram.ts          # Telegram Bot API client (messages, files, sendDocument, commands)
        ├── crypto.ts            # Web Crypto AES-256-GCM, SHA-256 & timing-safe comparisons
        └── types.ts             # Worker & Telegram types
```

---

## Quick Start (Local / Node.js Long Polling)

### Prerequisites

- **Node.js 20+** (or 22+)
- A Telegram Bot Token from [@BotFather](https://t.me/BotFather)
- One or more GitHub Personal Access Tokens (`repo`, `workflow`, `codespace`, `delete_repo`, `user` scopes recommended)

### 1. Install Dependencies

```bash
git clone https://github.com/<your-username>/OctoPilot.git
cd OctoPilot
npm install
```

### 2. Configure Environment (Optional for Quick Preview)

Copy `.env.example` to `.env` if you want persistent environment settings:

```bash
cp .env.example .env
```

> **Tip:** You can also enter your `TELEGRAM_BOT_TOKEN` directly on the first-run Web Console screen, or configure it via environment variables so Long Polling starts automatically on boot.

### 3. Start the Server

```bash
npm run dev
```

Open `http://localhost:3000`:

1. Message your bot on Telegram with `/start`, then run `/webtoken` to generate a single-use temporary login code.
2. Paste the `octo_...` token into the OctoPilot Web Console to sign in.
3. Add GitHub accounts via `/addaccount` in Telegram or in **GitHub Workspace** on the web.

---

## Deploying to Cloudflare Workers (Production Webhook)

The `worker/` directory is a standalone Cloudflare Worker with zero Node.js-specific dependencies.

```bash
cd worker
npm install

# 1. Create a Cloudflare KV namespace and paste its ID into wrangler.toml
npx wrangler kv namespace create BOT_KV

# 2. Configure required secrets
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
npx wrangler secret put ENCRYPTION_KEY
npx wrangler secret put ALLOWED_TELEGRAM_USER_IDS

# Optional: pin explicit admin IDs (otherwise the first ALLOWED_TELEGRAM_USER_IDS entry is admin)
npx wrangler secret put ADMIN_TELEGRAM_USER_IDS

# 3. Deploy to Cloudflare's edge network
npm run deploy

# 4. Register the Telegram webhook and slash commands
curl -X POST "https://<your-worker>.workers.dev/setup" \
  -H "x-setup-secret: <YOUR_TELEGRAM_WEBHOOK_SECRET>"
```

You can also download the ready-to-deploy Worker bundle directly from the **Cloudflare Deploy** tab in the Web Console.

---

## Telegram Bot Commands

| Command | Description |
| :--- | :--- |
| `/start` | Open the main OctoPilot control dashboard |
| `/accounts` | List, switch, search, inspect, or back up connected GitHub accounts |
| `/addaccount` | Connect a new GitHub Personal Access Token (auto-deletes message) |
| `/repos` | Browse, filter, search, edit, or delete repositories |
| `/codespaces` | List, start, stop, open, or create GitHub Codespaces |
| `/newrepo` | Guided repository creation + `.zip` archive extraction and commit |
| `/backup` | Upload an encrypted `.octobak.json` backup of all accounts to your private chat |
| `/restore` | Restore accounts by replying to a backup file, sending `.octobak.json`, or pasting tokens |
| `/webtoken` | Generate a single-use, 15-minute login token for the Web Console |
| `/users` | *(Admin)* Allow/remove Telegram users, review access requests, toggle open/allowlist mode |
| `/help` | Show command summary and recommended GitHub PAT scopes |
| `/cancel` | Cancel any active multi-step prompt |

---

## Environment Variables

| Variable | Required | Description |
| :--- | :--- | :--- |
| `TELEGRAM_BOT_TOKEN` | Yes (or UI) | Bot token issued by `@BotFather` |
| `ENCRYPTION_KEY` | Recommended | 32+ char secret for AES-256-GCM GitHub PAT encryption at rest (required in Cloudflare Workers; Node generates an ephemeral key if unset) |
| `TELEGRAM_WEBHOOK_SECRET` | Worker only | Secret token used to authenticate `/webhook` and `/setup` requests |
| `ALLOWED_TELEGRAM_USER_IDS` | Optional | Comma-separated numeric Telegram user IDs allowed to access the bot |
| `ADMIN_TELEGRAM_USER_IDS` | Optional | Comma-separated numeric Telegram user IDs pinned as admins |

---

## Security Model

- **Encrypted Credential Storage**: GitHub PATs are encrypted with AES-256-GCM before being written to KV storage (`user:<userId>:accounts`).
- **Sealed Chat Backups**: `.octobak.json` backups are encrypted with AES-256-GCM, bound to the owner's Telegram `userId`, and delivered strictly to the user's private DM chat (`chat_id = userId`).
- **Ephemeral Web Sessions**: `/webtoken` codes are stored as SHA-256 digests, expire in 15 minutes, are single-use, and unlock an in-memory Bearer session token.
- **Immediate Revocation**: Removing a Telegram user via `/users` or the **Access Control** panel immediately revokes unused `/webtoken` codes and terminates active web sessions.
- **Role Separation**: Each authorized Telegram user accesses only their own GitHub accounts; administrative routes (Long Polling, User Access Management, Worker Bundle Export) require admin privileges.

---

## Contributing

Contributions, bug reports, and feature requests are welcome! See [CONTRIBUTING.md](./CONTRIBUTING.md) for guidelines.

## License

Released under the [MIT License](./LICENSE).
