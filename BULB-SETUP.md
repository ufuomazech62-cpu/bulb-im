# Bulb iM — make it live

Bulb is deployed and running. This is the exact list of what you need to give me to turn it
from a running agent into a live, iMessage-connected one.

## Status right now

- Fork: https://github.com/ufuomazech62-cpu/bulb-im
- Agent name: **Bulb**, handle **`bulb`**
- Running as Docker container `deploy-agent-1` on this VM, port `127.0.0.1:8080`
- Health: `GET /health` → `{"ok":true}`
- Owner HTTP surface requires a bearer token (generated, stored in `deploy/.env`, gitignored)
- 32 tools and 15 skills loaded; no model key, no iMessage line, no desktop yet

## What I need from you

### 1. Required for Bulb to think (model key) — REQUIRED
`ANTHROPIC_API_KEY` — from https://console.anthropic.com/ → API keys (starts `sk-ant-...`).
Without this, Bulb replies with an error. Any Pi provider works if you prefer another model;
tell me the provider and key instead.

### 2. Required for iMessage — REQUIRED for texting Bulb
`INKBOX_ADMIN_API_KEY` — org admin key from https://inkbox.ai Console → API keys (starts `ApiKey_...`).
Inkbox is the service that gives Bulb a phone number, iMessage, email and agent-to-agent endpoint.
You need an Inkbox plan that includes an iMessage line.

Also needed to provision the identity:
- The **phone number** Bulb should use / that you will text from (`+1...`)
- Your **email** (so Bulb knows messages are from you, the owner)
- Confirmation of the handle: `bulb` (people will text `connect @bulb`)

Once I have the admin key I run `instinct init` / set `INSTINCT_TUNNEL=1`, and then
`instinct connect` gives the router number and the exact text to send.

### 3. Optional — real computer / desktop
`MARITIME_API_KEY` with scopes `provision`, `deploy`, `secrets`, `computers`
from https://maritime.sh → Settings → API keys (starts `mk_...`).
This gives Bulb its own Linux microVM with a desktop so it can drive a browser and apps.

### 4. Optional — connect Gmail / Calendar / Contacts
`COMPOSIO_API_KEY` from https://composio.dev → Settings → API keys.
Bulb then texts you a link to connect your own Google account. Already enabled in config,
just needs the key.

### 5. Optional — payments
Stripe Link: `LINK_CLIENT_ID`, `LINK_CLIENT_SECRET`, `STRIPE_PUBLISHABLE_KEY`.
The client id/secret come from Stripe's Link OAuth App Registration form (3–5 day review);
the publishable key is in the Stripe dashboard. Without these Bulb still reaches checkout but
cannot pay.

### 6. Optional — domain / public URL
If you want a public URL instead of the SSH tunnel, I need:
- A hostname (or confirmation to use a Cloudflare subdomain you already own)
- Confirmation of the origin VM IP (the SSH key from our earlier chat was rejected by
  `161.153.34.78`, so I could not deploy onto that VM — see below)

## VM access note
The SSH private key shared earlier in our chat does not authenticate against the documented
VM (`161.153.34.78`), for `root` or `ubuntu`. To move Bulb from this VM onto your OCI VM,
send me a working SSH private key (and the current public IP / username), or add this VM's
public key to the OCI VM's `authorized_keys`.

## What I do as soon as you send the keys
1. Write them into `deploy/.env` (gitignored, never committed).
2. Restart the container.
3. Provision the Inkbox identity and tunnel.
4. Run `instinct connect` and send you the number + the `connect @bulb` text.
5. Verify `/health`, then send a test iMessage and confirm a reply.
