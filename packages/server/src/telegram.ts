/**
 * Telegram as a channel: the agent's own bot, talking one-to-one with people.
 *
 * Telegram's Bot API is official and free: no phone number, no Meta verification, no
 * linked device. A bot token from @BotFather is the whole credential. Inbound arrives
 * by long polling getUpdates; outbound uses sendMessage / sendChatAction. Private
 * chats only — the agent talks to one person at a time, like the other text channels.
 *
 * Sender identity is a stable `tg_<numeric id>` handle. It is deliberately not a phone
 * number, so a Telegram user is never mistaken for the owner or a phone contact. That
 * makes every Telegram writer a stranger/contact by default, which is what a customer
 * facing bot wants — the owner still talks to the agent through /chat.
 */
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { InboundMessage, Outbox, OutboundMessage } from "@open-instinct/core";

export const TELEGRAM_CONVERSATION_PREFIX = "telegram:";
const API_BASE = "https://api.telegram.org";
const POLL_TIMEOUT_S = 30;
const FETCH_TIMEOUT_MS = (POLL_TIMEOUT_S + 5) * 1000;
const RETRY_MIN_MS = 2_000;
const RETRY_MAX_MS = 5 * 60_000;
const TG_MAX_BYTES = 16 * 1024 * 1024;
/** Telegram caps a Bot API download at 20 MB; stay under it and under our own cap. */
const FILE_MAX_BYTES = 19 * 1024 * 1024;

/** On when a bot token is configured. */
export function telegramEnabled(env: NodeJS.ProcessEnv): boolean {
  return Boolean(env.TELEGRAM_BOT_TOKEN?.trim());
}

export function conversationKeyFor(chatId: string | number): string {
  return `${TELEGRAM_CONVERSATION_PREFIX}${chatId}`;
}

export function chatIdFromConversationKey(key: string | undefined): string | undefined {
  return key?.startsWith(TELEGRAM_CONVERSATION_PREFIX) ? key.slice(TELEGRAM_CONVERSATION_PREFIX.length) : undefined;
}

/** Accept `tg_<id>`, a bare id, or a `telegram:<chatId>` key as an outbound destination. */
function chatIdFor(msg: OutboundMessage): string | undefined {
  const fromKey = chatIdFromConversationKey(msg.conversationKey);
  if (fromKey) return fromKey;
  const to = typeof msg.to === "string" ? msg.to : undefined;
  if (!to) return undefined;
  const stripped = to.replace(/^tg_/, "").replace(/^@/, "");
  return /^-?\d{4,}$/.test(stripped) ? stripped : undefined;
}

export interface TelegramChannelOptions {
  token: string;
  /** Where inbound media is saved. */
  mediaDir: string;
  onInbound: (msg: InboundMessage) => void | Promise<void>;
  logger?: (m: string) => void;
  fetchImpl?: typeof fetch;
  maxMediaBytes?: number;
}

type TgPhotoSize = { file_id: string; file_size?: number; width: number; height: number };
type TgFile = {
  file_id: number;
  message_id: number;
  from?: { id: number; is_bot?: boolean; first_name?: string; username?: string };
  chat: { id: number; type: string };
  date?: number;
  text?: string;
  caption?: string;
  photo?: TgPhotoSize[];
  document?: { file_id: string; file_name?: string; mime_type?: string; file_size?: number };
  voice?: { file_id: string; mime_type?: string; file_size?: number };
  audio?: { file_id: string; file_name?: string; mime_type?: string; file_size?: number };
  video?: { file_id: string; file_name?: string; mime_type?: string; file_size?: number };
};
type TgUpdate = { update_id: number; message?: TgFile; edited_message?: TgFile };

type Media =
  | { kind: "photo"; file_id: string; file_size?: number; mimeType?: string; name?: string }
  | { kind: "document" | "voice" | "audio" | "video"; file_id: string; file_size?: number; mimeType?: string; name?: string };

export class TelegramChannel implements Outbox {
  private readonly log: (m: string) => void;
  private readonly doFetch: typeof fetch;
  private readonly base: string;
  private stopped = true;
  private offset = 0;
  private retryMs = RETRY_MIN_MS;
  private botId?: number;
  private botUsername?: string;

  constructor(private readonly opts: TelegramChannelOptions) {
    this.log = opts.logger ?? (() => {});
    this.doFetch = opts.fetchImpl ?? fetch;
    this.base = `${API_BASE}/bot${opts.token}`;
  }

  async start(): Promise<void> {
    this.stopped = false;
    mkdirSync(this.opts.mediaDir, { recursive: true, mode: 0o700 });
    // Polling and a webhook cannot both be active. Clear any webhook so getUpdates works.
    await this.api("deleteWebhook", { drop_pending_updates: false });
    const me = await this.api("getMe", {});
    if (!me?.ok || !me.result?.id) throw new Error(`Telegram getMe failed: ${me?.description ?? "no bot id"}`);
    this.botId = me.result.id as number;
    this.botUsername = me.result.username as string | undefined;
    this.log(`telegram: connected as @${this.botUsername ?? this.botId} — customers can text the bot directly`);
    void this.poll().catch((err: Error) => this.log(`telegram: polling stopped: ${err.message}`));
  }

  async stop(): Promise<void> {
    this.stopped = true;
  }

  async send(msg: OutboundMessage): Promise<void> {
    const chatId = chatIdFor(msg);
    if (!chatId) throw new Error("Telegram send needs a telegram: conversation or a tg_<id> recipient");
    const text = msg.text.trim();
    if (text) {
      const payload: Record<string, unknown> = { chat_id: chatId, text };
      if (msg.replyToMessageId) payload.reply_to_message_id = Number(msg.replyToMessageId);
      await this.api("sendMessage", payload);
    }
    for (const url of msg.mediaUrls ?? []) await this.api("sendMessage", { chat_id: chatId, text: url });
  }

  async typing(conversationKey: string): Promise<void> {
    const chatId = chatIdFromConversationKey(conversationKey);
    if (!chatId) return;
    await this.api("sendChatAction", { chat_id: chatId, action: "typing" }).catch(() => undefined);
  }

  private async api(method: string, payload: Record<string, unknown>): Promise<any> {
    const res = await this.doFetch(`${this.base}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    let body: any;
    try {
      body = await res.json();
    } catch {
      throw new Error(`telegram ${method}: HTTP ${res.status}, non-JSON body`);
    }
    if (!res.ok || body?.ok === false) throw new Error(`telegram ${method}: ${body?.description ?? `HTTP ${res.status}`}`);
    return body;
  }

  private async poll(): Promise<void> {
    while (!this.stopped) {
      try {
        const body = await this.api("getUpdates", {
          offset: this.offset,
          timeout: POLL_TIMEOUT_S,
          allowed_updates: ["message"],
        });
        const updates = (body?.result ?? []) as TgUpdate[];
        for (const update of updates) {
          this.offset = Math.max(this.offset, update.update_id + 1);
          const message = update.message ?? update.edited_message;
          if (message) await this.receive(message).catch((err: Error) => this.log(`telegram: dropped a message: ${err.message}`));
        }
        this.retryMs = RETRY_MIN_MS;
      } catch (err) {
        if (this.stopped) return;
        const message = (err as Error).message;
        this.log(`telegram: poll error (${message}); retrying in ${Math.round(this.retryMs / 1000)}s`);
        await this.sleep(this.retryMs);
        this.retryMs = Math.min(this.retryMs * 2, RETRY_MAX_MS);
      }
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private async receive(m: TgFile): Promise<void> {
    if (m.from?.is_bot) return;
    if (m.chat?.type !== "private") {
      this.log(`telegram: ignored a message from a ${m.chat?.type ?? "unknown"} chat (private chats only)`);
      return;
    }
    let text = (m.text ?? m.caption ?? "").trim();
    const media = pickMedia(m);
    if (!text && !media) return; // service messages, joins, etc.

    const fromId = m.from?.id ?? m.chat.id;
    const from = `tg_${fromId}`;
    const attachments: NonNullable<InboundMessage["attachments"]> = [];
    if (media) {
      const cap = this.opts.maxMediaBytes ?? TG_MAX_BYTES;
      try {
        if (media.file_size !== undefined && media.file_size > cap) throw new Error("too large");
        const file = await this.api("getFile", { file_id: media.file_id });
        const filePath = file?.result?.file_path as string | undefined;
        if (!filePath) throw new Error("no file path");
        const url = `${API_BASE}/file/bot${this.opts.token}/${filePath}`;
        const res = await this.doFetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const bytes = Buffer.from(await res.arrayBuffer());
        if (bytes.length > cap || bytes.length > FILE_MAX_BYTES) throw new Error("too large");
        mkdirSync(this.opts.mediaDir, { recursive: true, mode: 0o700 });
        const hash = createHash("sha256").update(`telegram\n${m.chat.id}\n${m.message_id}`).digest("hex");
        const ext = extensionFor(media.mimeType, media.name, media.kind);
        const fileOnDisk = path.join(this.opts.mediaDir, `${hash}${ext}`);
        writeFileSync(fileOnDisk, bytes, { mode: 0o600 });
        attachments.push({
          path: fileOnDisk,
          ...(media.mimeType ? { mimeType: media.mimeType } : {}),
          ...(media.name ? { name: media.name } : {}),
        });
        if (media.kind === "voice" && !text) text = "[voice note]";
      } catch (err) {
        text += `${text ? "\n" : ""}[A ${media.kind} could not be downloaded: ${(err as Error).message}]`;
      }
    }

    const sentAt = Number(m.date ?? 0);
    const name = m.from?.first_name ?? m.from?.username ?? from;
    this.log(`telegram: message from ${name}${media ? ` (${media.kind})` : ""}`);
    const msg: InboundMessage = {
      id: `telegram:${m.message_id}`,
      channel: "telegram",
      conversationKey: conversationKeyFor(m.chat.id),
      from,
      text: text || "[attachment]",
      ...(attachments.length ? { attachments } : {}),
      replyRef: { chatId: String(m.chat.id), messageId: String(m.message_id) },
      receivedAt: sentAt > 0 ? new Date(sentAt * 1000).toISOString() : new Date().toISOString(),
      source: "telegram",
      meta: {
        isGroup: false,
        participants: [from],
        conversationScopeKnown: true,
        ...(name ? { pushName: name } : {}),
        ...(m.from?.username ? { username: m.from.username } : {}),
      },
    };
    await this.opts.onInbound(msg);
  }
}

function pickMedia(m: TgFile): Media | undefined {
  if (m.photo?.length) {
    const largest = m.photo[m.photo.length - 1];
    if (largest) return { kind: "photo", file_id: largest.file_id, file_size: largest.file_size, mimeType: "image/jpeg" };
  }
  if (m.voice) return { kind: "voice", file_id: m.voice.file_id, file_size: m.voice.file_size, mimeType: m.voice.mime_type ?? "audio/ogg" };
  if (m.audio) return { kind: "audio", file_id: m.audio.file_id, file_size: m.audio.file_size, mimeType: m.audio.mime_type, name: m.audio.file_name };
  if (m.video) return { kind: "video", file_id: m.video.file_id, file_size: m.video.file_size, mimeType: m.video.mime_type, name: m.video.file_name };
  if (m.document) return { kind: "document", file_id: m.document.file_id, file_size: m.document.file_size, mimeType: m.document.mime_type, name: m.document.file_name };
  return undefined;
}

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp",
  "audio/ogg": ".ogg", "audio/mpeg": ".mp3", "audio/mp4": ".m4a",
  "video/mp4": ".mp4", "application/pdf": ".pdf", "text/plain": ".txt",
};

function extensionFor(mimeType: string | undefined, name: string | undefined, kind: string): string {
  const type = mimeType?.split(";")[0]?.trim().toLowerCase();
  if (type && EXTENSIONS[type]) return EXTENSIONS[type];
  if (name?.match(/\.[A-Za-z0-9]{1,8}$/)) return name.match(/\.[A-Za-z0-9]{1,8}$/)![0].toLowerCase();
  return kind === "voice" ? ".ogg" : ".bin";
}
