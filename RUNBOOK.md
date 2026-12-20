# Moat Assist — Runbook

A fork of [open-instinct](https://github.com/mariagorskikh/open-instinct), renamed and self-hosted
as **Moat Assist** on this VM. One agent, its own computer, and a trusted network of other agents.

## Running now

- Container: `moat-assist-agent` (bind-mounted prebuilt runtime at `/srv/moat-assist/build`)
- Repo (local fork, branch `moat-assist`): `/srv/moat-assist/repo`
- Config/secrets: `/srv/moat-assist/config/env.sh` (mode 600), data: `/srv/moat-assist/data`
- Endpoint: `http://127.0.0.1:18789` — `GET /health`, `POST /chat`, `GET /status`
- Model: `openai-compatible/deepseek-ai-deepseek-v4-1-flash-1214` via `https://api.packet.ai/v1`
  (reuses the key already on this VM). Live chat verified end to end.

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
| **iMessage / SMS / email** | Supported via Inkbox | `INKBOX_ADMIN_API_KEY` (inkbox.ai console) to provision, then `INKBOX_API_KEY`, `INKBOX_AGENT_HANDLE`, `INKBOX_IDENTITY_ID`. Set `INSTINCT_TUNNEL=1` to open the webhook tunnel on first boot, or subscribe your own webhook. Then `moatctl restart`. |
| **WhatsApp** | Supported via Baileys linked device | Set `WHATSAPP_PHONE` to the agent's own number (use a dedicated WhatsApp Business number, not your personal account). On first start the log prints a pairing code: phone → Settings → Linked devices → Link a device → Link with phone number. That phone must open WhatsApp at least every 14 days. |
| **Telegram** | Not implemented as a channel | Only a source label (`telegram`) exists in the type definitions; there is no inbound/outbound Telegram transport in this fork. Do not plan on Telegram without building an adapter. |

Optional capabilities:

- **Apps (Gmail, Calendar, Contacts, Notion, Slack…)**: set `COMPOSIO_API_KEY` (and `COMPOSIO_TOOLKITS`).
- **Payments (Stripe Link wallet)**: needs `LINK_CLIENT_ID`, `LINK_CLIENT_SECRET`, `STRIPE_PUBLISHABLE_KEY`.
- **Computer use**: currently `INSTINCT_COMPUTER=none`; set `MARITIME_API_KEY` for hosted desktop tools.
- **Web search**: works keyless (DuckDuckGo HTML); add `BRAVE_SEARCH_API_KEY` for better results.

## Notes

- No GitHub credentials are available in this sandbox or on the VM, so the fork is local only:
  branch `moat-assist` with `upstream` pointing at the original repo. To publish it, run
  `git remote add origin <your-fork-url> && git push -u origin moat-assist` from `/srv/moat-assist/repo`.
- The Docker build from source is not feasible here: the sandbox Docker uses the `vfs` driver on a
  9.8G partition, and the VM root disk is ~98% full. Deployment uses a prebuilt runtime bind mount
  instead. Once disk is freed, `docker compose -f deploy/docker-compose.yml up --build` in the repo
  builds the real images.
- Brand strings renamed to Moat Assist in `package.json`, `README.md`, `deploy/docker-compose.yml`
  and the server page title. Internal `@open-instinct/*` package names are unchanged (renaming
  them would break imports); the app presents as "Moat Assist".
