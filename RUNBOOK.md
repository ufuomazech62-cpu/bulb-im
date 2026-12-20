# Moat Assist — Runbook

A fork of [open-instinct](https://github.com/mariagorskikh/open-instinct), renamed and self-hosted
as **Moat Assist** on this VM. One agent, its own computer, and a trusted network of other agents.

## Running now

- GitHub fork: `https://github.com/ufuomazech62-cpu/moat-assist`, branch `moat-assist` (default)
- Container: `moat-assist-agent` (bind-mounted prebuilt runtime at `/srv/moat-assist/build`)
- Repo (local fork, branch `moat-assist`): `/srv/moat-assist/repo`
- Config/secrets: `/srv/moat-assist/config/env.sh` (mode 600), data: `/srv/moat-assist/data`
- Endpoint: `http://127.0.0.1:18789` — `GET /health`, `POST /chat`, `GET /status`
- Model: `openai-compatible/prime-intellect/intellect-4:free` via `https://openrouter.ai/api/v1`
  with the OpenRouter key in `config/env.sh`. Live chat verified end to end. Note: the free tier
  is intermittently rate-limited by the shared upstream pool (roughly 1 in 4 calls succeed);
  set a billing key on OpenRouter to use `prime-intellect/intellect-4` (paid, ~$0.10/$0.40 per
  million tokens) for reliable replies.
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
| **Telegram** | Not implemented as a channel | Only a source label (`telegram`) exists in the type definitions; there is no inbound/outbound Telegram transport in this fork. Do not plan on Telegram without building an adapter. |

Optional capabilities:

- **Apps (Gmail, Calendar, Contacts, Notion, Slack…)**: set `COMPOSIO_API_KEY` (and `COMPOSIO_TOOLKITS`).
- **Payments (Stripe Link wallet)**: needs `LINK_CLIENT_ID`, `LINK_CLIENT_SECRET`, `STRIPE_PUBLISHABLE_KEY`.
- **Computer use**: currently `INSTINCT_COMPUTER=none`; set `MARITIME_API_KEY` for hosted desktop tools.
- **Web search**: works keyless (DuckDuckGo HTML); add `BRAVE_SEARCH_API_KEY` for better results.
- **More reliable model**: add OpenRouter credits and switch `INSTINCT_MODEL` to the paid
  `openai-compatible/prime-intellect/intellect-4` (same quality, no shared free-tier throttling).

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
