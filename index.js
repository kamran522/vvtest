const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  downloadMediaMessage,
  makeInMemoryStore,
  getContentType,
} = require('@whiskeysockets/baileys');
const { Boom } = require('@hapi/boom');
const pino = require('pino');
const fs = require('fs');
const path = require('path');
const chalk = require('chalk');

// ─── CONFIG — Edit these ───────────────────────────────────────────────────────
const CONFIG = {
  // Your WhatsApp number WITH country code, no + or spaces e.g. "923001234567"
  MY_NUMBER: 'YOUR_NUMBER_HERE',

  // Commands that trigger the bot (case-insensitive)
  COMMANDS: ['vv', 'getvv', '.vv', '!vv'],

  SAVE_DIR: path.join(__dirname, 'downloads'),
  AUTH_DIR: path.join(__dirname, 'auth_info'),
  LOG_LEVEL: 'silent',
};
// ──────────────────────────────────────────────────────────────────────────────

['images', 'videos', 'audios'].forEach(d =>
  fs.mkdirSync(path.join(CONFIG.SAVE_DIR, d), { recursive: true })
);
fs.mkdirSync(CONFIG.AUTH_DIR, { recursive: true });

const logger = pino({ level: CONFIG.LOG_LEVEL });
const store  = makeInMemoryStore({ logger });

// ─── My own JID ───────────────────────────────────────────────────────────────
function myJid() {
  return `${CONFIG.MY_NUMBER}@s.whatsapp.net`;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
function getTimestamp() {
  return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
}

function getExtension(mimetype = '') {
  const map = {
    'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif',
    'image/webp': 'webp', 'video/mp4': 'mp4', 'video/3gpp': '3gp',
    'video/quicktime': 'mov', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3',
    'audio/mp4': 'm4a', 'audio/aac': 'aac',
  };
  return map[mimetype.split(';')[0].trim()] || 'bin';
}

function getSaveSubdir(msgType) {
  if (msgType === 'imageMessage') return 'images';
  if (msgType === 'videoMessage') return 'videos';
  if (['audioMessage', 'pttMessage'].includes(msgType)) return 'audios';
  return 'images';
}

function formatBytes(bytes) {
  if (!bytes) return 'unknown size';
  const kb = bytes / 1024;
  return kb > 1024 ? `${(kb / 1024).toFixed(2)} MB` : `${kb.toFixed(1)} KB`;
}

function log(level, ...args) {
  const sym = { info: chalk.blue('ℹ'), success: chalk.green('✓'), warn: chalk.yellow('⚠'), error: chalk.red('✗') };
  console.log(`${sym[level] || '•'} ${args.join(' ')}`);
}

function isViewOnce(msgContent) {
  if (!msgContent) return false;
  return !!(
    msgContent.viewOnceMessage ||
    msgContent.viewOnceMessageV2 ||
    msgContent.viewOnceMessageV2Extension ||
    msgContent.ephemeralMessage?.message?.viewOnceMessage ||
    msgContent.ephemeralMessage?.message?.viewOnceMessageV2
  );
}

function isCommand(text = '') {
  return CONFIG.COMMANDS.includes(text.trim().toLowerCase());
}

// ─── Unwrap view-once to get the real media message ───────────────────────────
function unwrapViewOnce(msgContent) {
  const voKey = Object.keys(msgContent).find(k => k.startsWith('viewOnce'));
  if (voKey) return msgContent[voKey].message;
  if (msgContent.ephemeralMessage?.message) {
    const inner = msgContent.ephemeralMessage.message;
    const voKey2 = Object.keys(inner).find(k => k.startsWith('viewOnce'));
    if (voKey2) return inner[voKey2].message;
  }
  return null;
}

// ─── Core: download and send back to you ─────────────────────────────────────
async function handleViewOnce(sock, targetMessage, requesterJid, chatJid) {
  try {
    const msgContent = targetMessage.message;
    if (!msgContent) return;

    const inner = unwrapViewOnce(msgContent);
    if (!inner) {
      await sock.sendMessage(myJid(), { text: '❌ Could not unwrap the view-once message.' });
      return;
    }

    const msgType = Object.keys(inner).find(k =>
      ['imageMessage', 'videoMessage', 'audioMessage', 'pttMessage'].includes(k)
    );

    if (!msgType) {
      await sock.sendMessage(myJid(), { text: '❌ No media found inside the view-once.' });
      return;
    }

    const mediaMsg  = inner[msgType];
    const mimetype  = mediaMsg.mimetype || '';
    const subdir    = getSaveSubdir(msgType);
    const ext       = getExtension(mimetype);
    const senderNum = (targetMessage.key.participant || targetMessage.key.remoteJid || '').split('@')[0];
    const filename  = `viewonce_${senderNum}_${getTimestamp()}.${ext}`;
    const savePath  = path.join(CONFIG.SAVE_DIR, subdir, filename);
    const caption   = mediaMsg.caption || '';

    log('info', `Downloading view-once ${chalk.cyan(msgType)}...`);

    // Download buffer
    const buffer = await downloadMediaMessage(
      targetMessage,
      'buffer',
      {},
      { logger, reuploadRequest: sock.updateMediaMessage }
    );

    if (!buffer || buffer.length === 0) {
      await sock.sendMessage(myJid(), { text: '❌ Media is empty or has expired.' });
      return;
    }

    // Save to disk
    fs.writeFileSync(savePath, buffer);
    log('success', `Saved → ${chalk.dim(savePath)} (${formatBytes(buffer.length)})`);

    // ── Send back to YOUR number ───────────────────────────────────────────────
    const senderDisplay = senderNum || 'Someone';
    const headerCaption = `👁️ *View-once from ${senderDisplay}*\n💾 ${formatBytes(buffer.length)}${caption ? `\n📝 ${caption}` : ''}`;

    if (msgType === 'imageMessage') {
      await sock.sendMessage(myJid(), {
        image: buffer,
        caption: headerCaption,
        mimetype,
      });

    } else if (msgType === 'videoMessage') {
      await sock.sendMessage(myJid(), {
        video: buffer,
        caption: headerCaption,
        mimetype,
      });

    } else if (msgType === 'pttMessage') {
      // Voice note (push-to-talk)
      await sock.sendMessage(myJid(), {
        audio: buffer,
        mimetype: 'audio/ogg; codecs=opus',
        ptt: true,
      });
      await sock.sendMessage(myJid(), { text: `🎤 *Voice note from ${senderDisplay}*\n💾 ${formatBytes(buffer.length)}` });

    } else if (msgType === 'audioMessage') {
      await sock.sendMessage(myJid(), {
        audio: buffer,
        mimetype,
      });
      await sock.sendMessage(myJid(), { text: `🎵 *Audio from ${senderDisplay}*\n💾 ${formatBytes(buffer.length)}` });
    }

    log('success', chalk.green(`Sent view-once to your number (${CONFIG.MY_NUMBER})`));

  } catch (err) {
    log('error', `handleViewOnce error: ${err.message}`);
    await sock.sendMessage(myJid(), { text: `❌ Error: ${err.message}` }).catch(() => {});
  }
}

// ─── Main ─────────────────────────────────────────────────────────────────────
async function startBot() {
  if (CONFIG.MY_NUMBER === 'YOUR_NUMBER_HERE') {
    console.log(chalk.red('\n❌  Please set YOUR_NUMBER_HERE in index.js before running!\n'));
    console.log(chalk.yellow('   Example: MY_NUMBER: "923001234567"  (no + or spaces)\n'));
    process.exit(1);
  }

  console.log(chalk.magenta('\n╔════════════════════════════════════════╗'));
  console.log(chalk.magenta('║  WhatsApp View-Once Saver Bot  👁️     ║'));
  console.log(chalk.magenta(`║  Your number: ${chalk.cyan(CONFIG.MY_NUMBER.padEnd(24))}║`));
  console.log(chalk.magenta(`║  Commands: ${chalk.cyan(CONFIG.COMMANDS.join(', ').padEnd(27))}║`));
  console.log(chalk.magenta('╚════════════════════════════════════════╝\n'));

  const { state, saveCreds } = await useMultiFileAuthState(CONFIG.AUTH_DIR);

  const sock = makeWASocket({
    auth: state,
    logger,
    printQRInTerminal: true,
    browser: ['ViewOnce Bot', 'Chrome', '120.0.0'],
    syncFullHistory: true,   // needed so quoted messages resolve properly
    markOnlineOnConnect: false,
  });

  store.bind(sock.ev);

  sock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
    if (qr) log('info', chalk.cyan('Scan the QR code with WhatsApp → Linked Devices → Link a Device'));

    if (connection === 'open') {
      log('success', chalk.green('Connected! Send vv or getvv as a reply to any view-once message.'));
    }

    if (connection === 'close') {
      const code = new Boom(lastDisconnect?.error)?.output?.statusCode;
      if (code === DisconnectReason.loggedOut) {
        log('warn', 'Logged out. Delete auth_info/ and restart.');
      } else {
        log('warn', `Disconnected (${code}). Reconnecting in 3s...`);
        setTimeout(startBot, 3000);
      }
    }
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;

    for (const msg of messages) {
      if (!msg.message) continue;

      const jid     = msg.key.remoteJid;
      const content = msg.message;
      const textBody = (
        content.conversation ||
        content.extendedTextMessage?.text ||
        content.imageMessage?.caption ||
        ''
      ).trim();

      // ── Command: vv / getvv (must be a reply to a view-once) ────────────────
      if (isCommand(textBody)) {
        const quoted = content.extendedTextMessage?.contextInfo?.quotedMessage;
        const quotedStanzaId = content.extendedTextMessage?.contextInfo?.stanzaId;
        const quotedParticipant = content.extendedTextMessage?.contextInfo?.participant || jid;

        log('info', `Command "${chalk.cyan(textBody)}" from ${chalk.yellow(jid)}`);

        if (!quoted) {
          // No reply — check if they directly sent a view-once before
          await sock.sendMessage(jid, {
            text: `⚠️ Please *reply* to a view-once message with \`vv\` to save it.\n\nExample:\n> [view-once photo]\n> reply: vv`,
          }, { quoted: msg });
          continue;
        }

        if (!isViewOnce(quoted)) {
          await sock.sendMessage(jid, {
            text: `⚠️ That message is not a view-once. Reply to a 👁️ view-once photo/video/audio.`,
          }, { quoted: msg });
          continue;
        }

        // Reconstruct the full message object for downloading
        const fakeMsg = {
          key: {
            remoteJid: jid,
            id: quotedStanzaId,
            participant: quotedParticipant,
          },
          message: quoted,
        };

        await sock.sendMessage(jid, { text: '⏳ Saving & sending view-once to you...' }, { quoted: msg });
        await handleViewOnce(sock, fakeMsg, jid, jid);
        continue;
      }

      // ── Auto-intercept: view-once sent directly to this bot number ───────────
      if (isViewOnce(content) && !msg.key.fromMe) {
        log('info', `Auto-intercepted view-once from ${chalk.yellow(jid)}`);
        await handleViewOnce(sock, msg, jid, jid);
      }

      // ── Help command ─────────────────────────────────────────────────────────
      if (textBody === '!help' || textBody === '/help') {
        await sock.sendMessage(jid, {
          text:
            `👁️ *View-Once Saver Bot*\n\n` +
            `*How to use:*\n` +
            `1. Someone sends you a view-once photo/video/audio\n` +
            `2. Reply to it with: \`vv\` or \`getvv\`\n` +
            `3. Bot sends the media to your number *${CONFIG.MY_NUMBER}*\n\n` +
            `*Commands:* ${CONFIG.COMMANDS.join(', ')}\n\n` +
            `📁 Also saved locally in \`downloads/\``,
        });
      }
    }
  });
}

startBot().catch(err => {
  log('error', `Fatal: ${err.message}`);
  process.exit(1);
});
