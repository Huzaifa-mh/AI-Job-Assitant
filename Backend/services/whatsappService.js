const fs = require('fs');
const path = require('path');
const qrcode = require('qrcode');
const { Client, LocalAuth } = require('whatsapp-web.js');
const { ingestWhatsAppMessage } = require('./jobIngestionService');

const SESSION_DIR = path.join(__dirname, '..', 'whatsapp_session');

// Known install locations for a system Chrome, checked in order. Puppeteer's own
// downloaded Chromium build can be corrupted/blocked by antivirus on Windows (seen
// on this project — extraction silently drops chrome.exe), so prefer a real system
// install when one is present rather than relying on Puppeteer's bundled binary.
const CHROME_EXECUTABLE_CANDIDATES = [
  process.env.WHATSAPP_CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
].filter(Boolean);

// Returns the first candidate path that actually exists, or undefined so Puppeteer
// falls back to its own bundled Chromium — never throws on a missing/misconfigured path.
const resolveChromeExecutablePath = () => {
  for (const candidate of CHROME_EXECUTABLE_CANDIDATES) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // Ignore and keep checking remaining candidates.
    }
  }
  console.warn('[whatsapp] No system Chrome found at known paths; falling back to Puppeteer\'s bundled Chromium.');
  return undefined;
};

// whatsapp-web.js works by injecting scripts into the live web.whatsapp.com page, so
// it breaks whenever WhatsApp ships a web client update the library's minified
// internal-store references don't match yet (seen on this project as an opaque
// "Error: r" out of client.getChats()/getChannels() — 1.34.7 is already the latest
// npm release, so there's no library-version bump that fixes this). Pinning to a
// known-good WhatsApp Web build via the community-maintained wa-version cache avoids
// always loading whatever WhatsApp shipped today. Override via WHATSAPP_WEB_VERSION_
// CACHE_URL if this pinned build itself stops working — browse available builds at
// https://github.com/wppconnect-team/wa-version/tree/main/html.
const DEFAULT_WEB_VERSION_CACHE_URL =
  'https://raw.githubusercontent.com/wppconnect-team/wa-version/main/html/2.3000.1045270340-alpha.html';

const WEB_VERSION_CACHE = {
  type: 'remote',
  remotePath: process.env.WHATSAPP_WEB_VERSION_CACHE_URL || DEFAULT_WEB_VERSION_CACHE_URL,
};

// Any message containing one of these (case-insensitive) is treated as a candidate
// job post even if it isn't coming from a chat in MONITORED_CHAT_IDS.
const JOB_KEYWORDS = ['hiring', 'job', 'opportunity', 'apply', 'email', '@'];

// Optional allowlist of specific group/channel chat IDs to monitor regardless of
// keyword content, e.g. "1203xxxxxxxx@g.us,1203yyyyyyyy@g.us".
const MONITORED_CHAT_IDS = (process.env.WHATSAPP_MONITORED_CHAT_IDS || '')
  .split(',')
  .map((id) => id.trim())
  .filter(Boolean);

const STATUS = {
  DISCONNECTED: 'DISCONNECTED',
  INITIALIZING: 'INITIALIZING',
  CONNECTED: 'CONNECTED',
};

let client = null;
let status = STATUS.DISCONNECTED;
let latestQr = null; // raw QR string from the most recent 'qr' event, cleared once authenticated

// Wipes the LocalAuth session directory so the next initializeWhatsappClient() call starts
// from a clean slate instead of repeatedly failing against corrupt/locked session files
// (e.g. a Chrome SingletonLock left behind by a crashed process, or a partially-written
// session JSON). This forces a fresh QR scan on the next connect attempt — an acceptable
// tradeoff since the alternative is a client that can never successfully launch again.
const clearSessionDir = () => {
  try {
    if (fs.existsSync(SESSION_DIR)) {
      fs.rmSync(SESSION_DIR, { recursive: true, force: true });
      console.warn('[whatsapp] Cleared session directory:', SESSION_DIR);
    }
  } catch (cleanupError) {
    console.error('[whatsapp] Failed to clear session directory:', cleanupError.message);
  }
};

// Fully tears down whatever client currently exists — closes the underlying Puppeteer
// browser via client.destroy() and resets all module state to DISCONNECTED — then
// (by default) wipes the session directory so no stale lock file can block the next
// launch. Shared by the manual disconnect endpoint and every event path that means the
// linked session is no longer usable (natural 'disconnected', 'auth_failure'): trading
// persistent-session convenience for never getting stuck on a corrupt session again.
const teardownClient = async ({ clearSession = true } = {}) => {
  const current = client;
  client = null;
  status = STATUS.DISCONNECTED;
  latestQr = null;

  if (current) {
    try {
      await current.destroy();
    } catch (error) {
      console.error('[whatsapp] Error destroying client:', error.message);
    }
  }

  if (clearSession) clearSessionDir();
};

// Guards against double-ingestion: 'message_create' fires for every message (sent or
// received), so a channel post could in principle be delivered by both 'message' and
// 'message_create'. Bounded so it can't grow unbounded over a long-running session.
const MAX_SEEN_MESSAGE_IDS = 500;
const seenMessageIds = new Set();

const alreadyProcessed = (msg) => {
  const id = msg.id?._serialized || msg.id?.id;
  if (!id) return false;
  if (seenMessageIds.has(id)) return true;

  seenMessageIds.add(id);
  if (seenMessageIds.size > MAX_SEEN_MESSAGE_IDS) {
    seenMessageIds.delete(seenMessageIds.values().next().value);
  }
  return false;
};

const matchesJobKeywords = (text = '') => {
  const lower = text.toLowerCase();
  return JOB_KEYWORDS.some((keyword) => lower.includes(keyword));
};

// Channel/newsletter broadcasts have @newsletter chat IDs and arrive with fromMe
// left false-y or otherwise unset depending on delivery path — neither is a reason
// to skip them, so this check never touches msg.fromMe.
const isChannelMessage = (msg) =>
  Boolean(msg.from?.endsWith('@newsletter') || msg.id?.remote?.endsWith('@newsletter'));

const isRelevantMessage = (msg) => {
  if (isChannelMessage(msg)) return true;
  if (MONITORED_CHAT_IDS.includes(msg.from)) return true;
  return matchesJobKeywords(msg.body);
};

// Idempotent — safe to call multiple times (e.g. on server boot and again from an
// admin "reconnect" trigger); no-ops if a client is already initializing/connected.
const initializeWhatsappClient = () => {
  // A DISCONNECTED status means whatever client existed is done for — every failure path
  // below already resets `client = null` when it sets this status, but this guards against
  // a stale reference from ever short-circuiting `if (client) return client;` and handing
  // back a client that will never emit another 'qr' or connect. GET /api/whatsapp/qr relies
  // on this to always build a fresh Client while disconnected.
  if (status === STATUS.DISCONNECTED && client) {
    client = null;
  }
  if (client) return client;

  // Clearing eagerly — not just reactively on failure — means a stale Chrome
  // SingletonLock or half-written session file from a previous crashed/killed process
  // can never cause this launch to stall or silently fail. Tradeoff: every reconnect
  // from DISCONNECTED now forces a fresh QR scan rather than resuming a still-valid
  // session, but a launch that can hang indefinitely is a worse failure mode.
  clearSessionDir();

  status = STATUS.INITIALIZING;

  // The Client constructor, listener wiring, and the synchronous half of Puppeteer's
  // launch validation can all throw before initialize()'s promise ever exists — e.g. a
  // missing/corrupted Chrome executable or a stale session lock file. Left unguarded,
  // that throw propagates out of this function to whatever called it; from a boot-time
  // caller with no surrounding try/catch, that's exactly the kind of crash that shows
  // up as an unexplained "[nodemon] clean exit". Catching it here keeps WhatsApp
  // connectivity optional — the rest of the API stays up with status DISCONNECTED.
  try {
    const executablePath = resolveChromeExecutablePath();

    client = new Client({
      authStrategy: new LocalAuth({ dataPath: SESSION_DIR }),
      webVersionCache: WEB_VERSION_CACHE,
      qrMaxRetries: 5,
      puppeteer: {
        headless: true,
        ...(executablePath ? { executablePath } : {}),
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-accelerated-2d-canvas',
          '--no-first-run',
          '--no-zygote',
          '--single-process',
          '--disable-gpu',
        ],
      },
    });

    client.on('qr', (qr) => {
      status = STATUS.INITIALIZING;
      latestQr = qr;
      console.log('[whatsapp] Scan this QR code with WhatsApp (Linked Devices):');
      require('qrcode-terminal').generate(qr, { small: true });
    });

    client.on('authenticated', () => {
      console.log('[whatsapp] Authenticated.');
    });

    client.on('ready', () => {
      status = STATUS.CONNECTED;
      latestQr = null;
      console.log('[whatsapp] Client ready.');
    });

    client.on('disconnected', (reason) => {
      console.log('[whatsapp] Disconnected:', reason);
      // client is already null'd by this point in whatsapp-web.js's own teardown in most
      // cases, but destroy() is still safe/idempotent — this just guarantees the browser
      // process and session lock are fully released before the next connect attempt.
      teardownClient({ clearSession: true }).catch((error) => {
        console.error('[whatsapp] Error tearing down client after disconnect:', error.message);
      });
    });

    client.on('auth_failure', (msg) => {
      console.error('[whatsapp] Auth failure:', msg);
      teardownClient({ clearSession: true }).catch((error) => {
        console.error('[whatsapp] Error tearing down client after auth failure:', error.message);
      });
    });

    const handleIncomingMessage = async (msg) => {
      if (alreadyProcessed(msg)) return;
      if (!isRelevantMessage(msg)) return;

      if (isChannelMessage(msg)) {
        console.log(`[whatsapp] Channel message received from: ${msg.from}`);
      }
      console.log('[whatsapp] Candidate job message from', msg.from, ':', msg.body);

      try {
        // msg.timestamp is a numeric Unix-seconds epoch; the AI service's schema expects a string.
        const timestamp = msg.timestamp ? new Date(msg.timestamp * 1000).toISOString() : null;

        // Best-effort — a single chat lookup is far less likely to hit the getChatModel
        // serialization issue than the batched getChats()/getChannels() calls, but it's
        // still not worth failing ingestion over: the UI falls back to the raw JID.
        let source_channel_name = null;
        try {
          const chat = await msg.getChat();
          source_channel_name = chat?.name || null;
        } catch (chatError) {
          console.warn('[whatsapp] Could not resolve channel name for', msg.from, ':', chatError.message);
        }

        await ingestWhatsAppMessage({ raw_text: msg.body, source_channel: msg.from, source_channel_name, timestamp });
      } catch (error) {
        // Guards the client's event loop — one bad message must never kill the listener.
        console.error('[whatsapp] Job ingestion failed for message from', msg.from, ':', error.message);
      }
    };

    // Regular incoming messages (direct chats, standard groups).
    client.on('message', handleIncomingMessage);

    // Channel/Newsletter broadcasts aren't reliably delivered via 'message' — they can
    // instead only surface through 'message_create', which fires for every message,
    // sent or received, across every chat. Narrowed to channel messages only: widening
    // it to all chats would start ingesting the linked account's own outgoing messages
    // in every 1:1/group chat, which 'message' never did. Regular chats/groups keep
    // going through 'message' above; alreadyProcessed() dedupes the rare case where a
    // channel message fires on both events.
    client.on('message_create', async (msg) => {
      if (!isChannelMessage(msg)) return;
      await handleIncomingMessage(msg);
    });

    client.initialize().catch((error) => {
      console.error('[whatsapp] Failed to initialize client:', error.message);
      // Without this, initializeWhatsappClient() short-circuits forever on
      // `if (client) return client;` and a launch failure can never be retried.
      teardownClient({ clearSession: true }).catch(() => {});
    });
  } catch (error) {
    // Covers synchronous failures — e.g. Puppeteer rejecting a malformed launch
    // option, or a locked/corrupted session directory — that throw before
    // client.initialize()'s promise (and its .catch above) even exists.
    console.error('[whatsapp] Failed to launch WhatsApp client:', error.message);
    teardownClient({ clearSession: true }).catch(() => {});
  }

  return client;
};

// POST /api/whatsapp/disconnect — user-initiated logout. Always clears the session so
// the next connect attempt starts with a clean QR scan rather than trying (and possibly
// failing) to resume the session the user just explicitly chose to disconnect.
const disconnectWhatsappClient = () => teardownClient({ clearSession: true });

const getStatus = () => status;

const getQrDataUrl = async () => {
  if (!latestQr) return null;
  return qrcode.toDataURL(latestQr);
};

// Lists joined groups AND subscribed Channels/Newsletters so an admin can pick which
// ones to add to WHATSAPP_MONITORED_CHAT_IDS.
//
// This deliberately does NOT use client.getChats()/client.getChannels(): both call
// into whatsapp-web.js's internal getChatModel(), which fully serializes every chat
// (including newsletter-specific metadata mixins) inside a single Promise.all — one
// malformed chat rejects the ENTIRE batch, and pinning WEB_VERSION_CACHE above doesn't
// help because the bug is in the library's own serialization code, not a stale
// WhatsApp Web build. Evaluating directly in the page context with a per-chat
// try/catch — using the same internal WAWebCollections registry the library itself
// reads from — means one bad chat/channel is skipped and logged instead of taking
// down the whole list.
const getChannels = async () => {
  if (!client || status !== STATUS.CONNECTED || !client.pupPage) {
    const err = new Error('WhatsApp client is not connected.');
    err.statusCode = 409;
    throw err;
  }

  let rawEntries = [];
  try {
    rawEntries = await client.pupPage.evaluate(() => {
      const collections = window.require('WAWebCollections');
      const results = [];

      // Extracts only the minimal fields this endpoint needs — avoids the library's
      // heavier getChatModel() serialization, which is what actually throws.
      const extract = (chat, isChannelHint) => {
        try {
          const id = chat?.id?._serialized;
          if (!id) return;
          results.push({
            id,
            name: chat.name || chat.formattedTitle || id,
            isGroup: Boolean(chat.isGroup),
            isChannel: Boolean(isChannelHint || chat.id?.server === 'newsletter'),
          });
        } catch {
          // Skip just this one malformed chat; keep collecting the rest.
        }
      };

      try {
        for (const chat of collections.Chat.getModelsArray() || []) extract(chat, false);
      } catch {
        // Whole Chat collection unavailable — leave results as collected so far.
      }

      try {
        for (const channel of collections.WAWebNewsletterCollection?.getModelsArray() || []) {
          extract(channel, true);
        }
      } catch {
        // Whole newsletter collection unavailable — leave results as collected so far.
      }

      return results;
    });
  } catch (error) {
    console.error('[whatsapp] Failed to evaluate chat/channel list in page context:', error.message);
    rawEntries = [];
  }

  const relevant = rawEntries.filter((chat) => chat.isGroup || chat.isChannel);

  const merged = new Map(relevant.map((chat) => [chat.id, {
    id: chat.id,
    name: chat.name,
    isChannel: chat.isChannel,
    monitored: MONITORED_CHAT_IDS.includes(chat.id),
  }]));

  return [...merged.values()];
};

module.exports = {
  STATUS,
  initializeWhatsappClient,
  disconnectWhatsappClient,
  getStatus,
  getQrDataUrl,
  getChannels,
};
