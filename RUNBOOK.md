# Moat Assist — Runbook

A fork of [open-instinct](https://github.com/mariagorskikh/open-instinct), renamed and self-hosted
as **Moat Assist** on this VM. One agent, its own computer, and a trusted network of other agents.

## Running now

- GitHub fork: `https://github.com/ufuomazech62-cpu/moat-assist`, branch `moat-assist` (default)
- Container: `moat-assist-agent` (bind-mounted prebuilt runtime at `/srv/moat-assist/build`)
- Repo (local fork, branch `moat-assist`): `/srv/moat-assist/repo`
- Config/secrets: `/srv/moat-assist/config/env.sh` (mode 600), data: `/srv/moat-assist/data`
- Endpoint: `http://127.0.0.1:18789` — `GET /health`, `POST /chat`, `GET /status`
- Model: `openai-compatible/openrouter/free` via `https://openrouter.ai/api/v1` with the
  OpenRouter key in `config/env.sh`. OpenRouter's auto-routing free tier: reliable in testing
  (4/4 chats answered, tool calling verified), 200k context. The earlier
  `prime-intellect/intellect-4:free` was switched out because its shared upstream pool was
  rate-limiting roughly 3 of every 4 calls.
- **iMessage is live.** Inkbox identity `@moat-assist` provisioned, tunnel up at
  `https://moat-assist.inkboxwire.com`, webhook subscription active. 36 tools loaded.

Control it with `moatctl`:

```bash
moatctl status              # container + health
moatctl logs                # follow logs
moatctl chat "hello"        # talk to the agent
moatctl token               # print the chat token
moatctl restart | stop | start
```

`/chat` and `/status` require `Authorization: Bearer <token>` (token in `moatctl token`).
The port is published on loopback only.

## What is needed to start each channel

Nothing is configured for messaging yet. Without a channel the agent still runs and replies go to
the console outbox (`moatctl logs`). Add only what you want:

| Channel | Status in this fork | What to set |
|---|---|---|
| **HTTP /chat** (dashboard/chat) | Working now | Chat token (already set). No extra key. |
| **iMessage / SMS / email** | **Live now** | Identity `@moat-assist` provisioned with the admin key. Secrets in `/data/secrets/inkbox.json`, env in `config/env.sh`, tunnel + webhook active. To connect your iMessage: text `connect @moat-assist` to **+15572341193**, then say hi in the new thread. |
| **WhatsApp** | Supported via Baileys linked device | Set `WHATSAPP_PHONE` to the agent's own number (use a dedicated WhatsApp Business number, not your personal account). On first start the log prints a pairing code: phone → Settings → Linked devices → Link a device → Link with phone number. That phone must open WhatsApp at least every 14 days. |
| **Telegram** | **Live — multi-tenant** | Official Bot API over HTTP (no phone number/linked device). Bot `@Trymoatbot`, token in `config/env.sh`. **Every Telegram user is auto-registered as a tenant on first message** and gets an AI welcome; no code is shown. Each tenant has its own isolated runtime + state dir (`data/tenants/tg_<id>/`): own memory, sessions, contacts, persona, workspace — no user can read another's data. Registry at `data/tenants.json`. All tenants share one process (~136 MB base); sub-runtimes boot with the wire channels stripped and reply through `TenantTelegramOutbox`. **Each tenant is the OWNER of its own agent** (commercial Instinct AI): its own `tg_<id>` handle is bound as the owner via `INSTINCT_OWNER_HANDLE`, and the owner name is the user's Telegram display name — so the agent serves them directly instead of treating them as a stranger. File tools are workspace-scoped and the bash tool is disabled in tenant runtimes (`shell: false`) so no tenant can read another's files. Code: `packages/server/src/telegram.ts`, `tenants.ts`, wired in `boot.ts`; owner-handle resolution in `core/src/principal.ts` + `core/src/config.ts`. Verified with a two-tenant test: each resolved as owner, secrets stayed isolated, welcome replies went to the right chats. |

Optional capabilities:

- **Apps (Gmail, Calendar, Contacts, Notion, Slack…)**: set `COMPOSIO_API_KEY` (and `COMPOSIO_TOOLKITS`).
- **Payments (Stripe Link wallet)**: needs `LINK_CLIENT_ID`, `LINK_CLIENT_SECRET`, `STRIPE_PUBLISHABLE_KEY`.
- **Computer use**: currently `INSTINCT_COMPUTER=none`; set `MARITIME_API_KEY` for hosted desktop tools.
- **Web search**: works keyless (DuckDuckGo HTML); add `BRAVE_SEARCH_API_KEY` for better results.
- **Other free models** available on the key include `nvidia/nemotron-3.5-lightning:free`
  (1M context), `liquid/lfm-3-1.7b:free`, `recursive/flint-v1.1:free` and
  `z-ai/glm-5.3:free` and `~z-ai/glm-latest:free` (both 12/12 rate-limited upstream, same
  shared-pool issue as intellect-4). `langchain/raven-1:free` is NOT a chat model: it only
  works on OpenRouter's `/decisions` endpoint and cannot run an agent.
- **Paid models**: add OpenRouter credits and set `INSTINCT_MODEL` to any paid slug, e.g.
  `openai-compatible/anthropic/claude-sonnet-4.5`.

## Notes

- GitHub fork published at `github.com/ufuomazech62-cpu/moat-assist`, default branch `moat-assist`.
  The old `main` (Bulb iM) is left untouched. `upstream` points at the original open-instinct repo.
- The Docker build from source is not feasible here: the sandbox Docker uses the `vfs` driver on a
  9.8G partition, and the VM root disk is ~98% full. Deployment uses a prebuilt runtime bind mount
  instead. Once disk is freed, `docker compose -f deploy/docker-compose.yml up --build` in the repo
  builds the real images.
- Brand strings renamed to Moat Assist in `package.json`, `README.md`, `deploy/docker-compose.yml`
  and the server page title. Internal `@open-instinct/*` package names are unchanged (renaming
  them would break imports); the app presents as "Moat Assist".
