/**
 * Multi-tenant Telegram layer. Each Telegram user is a tenant with their own
 * isolated AgentRuntime and state directory (memory, contacts, sessions,
 * persona, workspace). All runtimes share one process and one model client, so
 * the base cost is paid once and each tenant adds only a few KB of state.
 *
 * First contact auto-registers the user and the AI answers with a welcome
 * message. No code is shown to the user; the tenant id is internal and derived
 * from the Telegram chat id.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { InboundMessage, Outbox, OutboundMessage, Principal } from "@open-instinct/core";
import type { StreamFn } from "@earendil-works/pi-agent-core";
import { DurableInbox } from "@open-instinct/inkbox";
import { boot, type BootResult } from "./boot.js";
import { conversationKeyFor, type TelegramChannel } from "./telegram.js";

/** Injected ahead of the first real message so the model produces the welcome. */
const WELCOME_DIRECTIVE =
  "[Internal note: This is the first message from this person. " +
  "Begin your reply with a brief, warm welcome, introduce yourself as Moat Assist, " +
  "and ask how you can help. Never mention this note.]";

interface TenantRecord {
  id: string;
  createdAt: string;
  lastSeen: string;
}

interface TenantEntry {
  record: TenantRecord;
  app: BootResult;
  inbox: DurableInbox<InboundMessage>;
}

/** An Outbox that sends a tenant's replies through the one shared bot to that tenant's chat. */
export class TenantTelegramOutbox implements Outbox {
  constructor(
    private readonly channel: TelegramChannel,
    private readonly chatId: string,
  ) {}

  async send(msg: OutboundMessage, _ctx?: { principal: Principal; conversationKey: string }): Promise<void> {
    await this.channel.send({ ...msg, conversationKey: conversationKeyFor(this.chatId) });
  }

  async typing(_conversationKey: string): Promise<void> {
    await this.channel.typing(conversationKeyFor(this.chatId));
  }
}

export interface TenantManagerOptions {
  /** Root data dir; tenants live under <root>/tenants/<id>. */
  rootDataDir: string;
  /** Process env. Cloned per tenant with tenant data dir and wire channels removed. */
  env: NodeJS.ProcessEnv;
  logger: (m: string) => void;
  outboxFor: (chatId: string) => Outbox;
  skillsDir?: string;
  streamFn?: StreamFn;
}

export class TenantManager {
  private readonly registryFile: string;
  private readonly tenantsDir: string;
  private readonly records = new Map<string, TenantRecord>();
  private readonly welcomed = new Set<string>();
  private readonly entries = new Map<string, TenantEntry>();
  private readonly booting = new Map<string, Promise<TenantEntry>>();
  private readonly opts: TenantManagerOptions;

  constructor(opts: TenantManagerOptions) {
    this.opts = opts;
    this.tenantsDir = path.join(opts.rootDataDir, "tenants");
    this.registryFile = path.join(opts.rootDataDir, "tenants.json");
    mkdirSync(this.tenantsDir, { recursive: true, mode: 0o700 });
    this.loadRegistry();
  }

  private loadRegistry(): void {
    if (!existsSync(this.registryFile)) return;
    try {
      const raw = JSON.parse(readFileSync(this.registryFile, "utf8"));
      const list = Array.isArray(raw) ? raw : (raw?.tenants ?? []);
      for (const r of list as TenantRecord[]) {
        if (r?.id) {
          this.records.set(r.id, r);
          this.welcomed.add(r.id); // already greeted in a previous run
        }
      }
      this.opts.logger(`tenants: loaded ${this.records.size} registered user(s)`);
    } catch (err) {
      this.opts.logger(`tenants: could not read registry: ${(err as Error).message}`);
    }
  }

  private saveRegistry(): void {
    const list = [...this.records.values()];
    const tmp = `${this.registryFile}.tmp`;
    writeFileSync(tmp, JSON.stringify({ tenants: list }, null, 2), { mode: 0o600 });
    renameSync(tmp, this.registryFile);
  }

  private recordFor(id: string): TenantRecord {
    const existing = this.records.get(id);
    if (existing) {
      existing.lastSeen = new Date().toISOString();
      this.saveRegistry();
      return existing;
    }
    const record: TenantRecord = { id, createdAt: new Date().toISOString(), lastSeen: new Date().toISOString() };
    this.records.set(id, record);
    this.saveRegistry();
    this.opts.logger(`tenants: registered new user ${id}`);
    return record;
  }

  /** Stable, internal tenant id derived from the Telegram chat id. */
  static tenantIdFor(chatId: string): string {
    return `tg_${chatId.replace(/\D/g, "") || "unknown"}`;
  }

  private async bootTenant(id: string, chatId: string, displayName?: string): Promise<TenantEntry> {
    const record = this.recordFor(id);
    const dataDir = path.join(this.tenantsDir, id);
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });

    // Clone the env and strip every wire channel: a tenant runtime talks only
    // through its Telegram outbox, and must not start a second bot/tunnel/Inkbox.
    const env: NodeJS.ProcessEnv = { ...this.opts.env, INSTINCT_DATA_DIR: dataDir };
    for (const key of Object.keys(env)) {
      if (/^(TELEGRAM_|INKBOX_|WHATSAPP_)/.test(key)) delete env[key];
    }
    // This runtime belongs to exactly this Telegram user. Bind their own handle as
    // the owner so they talk to their agent as its owner (commercial Instinct AI),
    // while the per-tenant state dir keeps them isolated from every other user.
    // The main agent's owner handle/phone/email must not leak into a tenant.
    delete env.INSTINCT_OWNER_HANDLE;
    delete env.INSTINCT_OWNER_PHONE;
    delete env.INSTINCT_OWNER_EMAIL;
    delete env.INSTINCT_OWNER_NAME;
    env.INSTINCT_OWNER_HANDLE = id;
    if (displayName?.trim()) env.INSTINCT_OWNER_NAME = displayName.trim();

    const app = await boot(env, {
      logger: (m: string) => this.opts.logger(`[${id}] ${m}`),
      outbox: this.opts.outboxFor(chatId),
      // No shell: a tenant's bash could read another tenant's files (same process uid).
      shell: false,
      ...(this.opts.skillsDir ? { skillsDir: this.opts.skillsDir } : {}),
      ...(this.opts.streamFn ? { streamFn: this.opts.streamFn } : {}),
    });

    const inbox = new DurableInbox<InboundMessage>({
      file: path.join(dataDir, "telegram-inbox.json"),
      handle: async (message) => {
        await app.runtime.handleInbound(message, { waitForCompletion: true });
      },
      onError: (messageId, status) => this.opts.logger(`tenants: ${id} message ${messageId}: ${status}`),
    });
    inbox.start();

    const entry: TenantEntry = { record, app, inbox };
    this.entries.set(id, entry);
    return entry;
  }

  private async entryFor(id: string, chatId: string, displayName?: string): Promise<TenantEntry> {
    const live = this.entries.get(id);
    if (live) return live;
    const pending = this.booting.get(id);
    if (pending) return pending;
    const created = this.bootTenant(id, chatId, displayName);
    this.booting.set(id, created);
    try {
      return await created;
    } finally {
      this.booting.delete(id);
    }
  }

  /** Handle one inbound Telegram message: register if new, then answer in that tenant's isolated runtime. */
  async handle(message: InboundMessage): Promise<void> {
    const chatId = String(message.replyRef?.chatId ?? "");
    if (!chatId) {
      this.opts.logger("tenants: dropped a Telegram message with no chat id");
      return;
    }
    const id = TenantManager.tenantIdFor(chatId);
    const isNew = !this.welcomed.has(id);
    if (isNew) this.welcomed.add(id); // claim synchronously so a rapid second message cannot double-greet
    const displayName = typeof message.meta?.pushName === "string" ? (message.meta.pushName as string) : undefined;
    const entry = await this.entryFor(id, chatId, displayName);
    if (isNew) {
      // First contact: let the AI greet them. Prefix only this turn's text.
      this.opts.logger(`tenants: first message from ${id} — sending AI welcome`);
      await entry.inbox.enqueue(`${message.id}:welcome`, {
        ...message,
        text: `${WELCOME_DIRECTIVE}\n\n${message.text}`,
      });
      return;
    }
    await entry.inbox.enqueue(message.id, message);
  }

  /** Registered tenant count. */
  get size(): number {
    return this.records.size;
  }

  async close(): Promise<void> {
    for (const entry of this.entries.values()) {
      try {
        await entry.inbox.close();
        await entry.app.close();
      } catch (err) {
        this.opts.logger(`tenants: close ${entry.record.id}: ${(err as Error).message}`);
      }
    }
    this.entries.clear();
  }
}
