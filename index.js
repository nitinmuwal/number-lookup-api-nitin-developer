const express = require('express');
const { Redis } = require('@upstash/redis');

const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// ========== CONFIGURATION (change these) ==========
const BOT_TOKEN = "8619536288:AAFLlPuqjVXaXja5NsglziY6yROeOzrA2wg";           // from @BotFather
const ADMIN_CHAT_ID = 8829349225;                  // your Telegram chat ID (number)
const TELEGRAM_SECRET = "zxcvbnm123";        // any random string
const EXTERNAL_API_URL = "https://exploitsindia.site/track/live.php?term=";
// =================================================

// Redis client – automatically reads UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN
const kv = Redis.fromEnv();

async function sendMessage(chatId, text, parseMode = 'Markdown') {
    const url = `https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`;
    await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text, parse_mode: parseMode })
    });
}

// ==================== API ENDPOINT ====================
app.get('/api/phone', async (req, res) => {
    const apiKey = req.query.key;
    const phone = req.query.phone;
    if (!apiKey) return res.status(401).send('❌ Missing API key');
    if (!phone) return res.status(400).send('❌ Missing phone number');

    const keyDataStr = await kv.get(apiKey);
    if (!keyDataStr) return res.status(401).send('❌ Invalid API key');
    const keyData = JSON.parse(keyDataStr);

    if (!keyData.active) return res.status(403).send('⛔ Key disabled');
    if (Date.now() > keyData.expiresAt) return res.status(403).send('⏰ Key expired');

    const today = new Date().toISOString().slice(0,10);
    const usedToday = keyData.usage?.[today] || 0;
    if (usedToday >= keyData.dailyLimit) {
        return res.status(429).send(`📊 Daily limit (${keyData.dailyLimit}) reached.`);
    }

    // Cache check
    const cacheKey = `cache_${phone}`;
    const cached = await kv.get(cacheKey);
    if (cached) {
        keyData.usage = { ...keyData.usage, [today]: usedToday + 1 };
        await kv.set(apiKey, JSON.stringify(keyData));
        return res.send(cached);
    }

    try {
        const externalRes = await fetch(`${EXTERNAL_API_URL}${phone}`);
        let result = await externalRes.text();
        result = result.replace(/@Cyb3rS0ldier/g, '@PremiumApis');
        await kv.set(cacheKey, result, { ex: 3600 }); // cache for 1 hour
        keyData.usage = { ...keyData.usage, [today]: usedToday + 1 };
        await kv.set(apiKey, JSON.stringify(keyData));
        res.send(result);
    } catch (err) {
        res.status(500).send('⚠️ Error fetching data');
    }
});

// ==================== TELEGRAM BOT WEBHOOK ====================
app.post('/webhook', async (req, res) => {
    const token = req.headers['x-telegram-bot-api-secret-token'];
    if (token !== TELEGRAM_SECRET) return res.status(401).send('Unauthorized');

    const update = req.body;
    const msg = update.message;
    if (!msg) return res.sendStatus(200);
    const chatId = msg.chat.id;
    if (chatId !== ADMIN_CHAT_ID) {
        await sendMessage(chatId, "❌ Unauthorized");
        return res.sendStatus(200);
    }

    const text = msg.text.trim();
    const parts = text.split(/\s+/);
    const cmd = parts[0].toLowerCase();
    let reply = '';

    try {
        if (cmd === '/start') {
            reply = `🤖 *Phone Lookup API Manager*\n\nCommands:\n/createkey <name> <days> <daily_limit>\n/keys\n/status <key>\n/on <key>\n/off <key>\n/expiry <key> <days>\n/delkey <key>\n/stats`;
        } else if (cmd === '/createkey') {
            const keyName = parts[1];
            const days = parseInt(parts[2]);
            const dailyLimit = parseInt(parts[3]);
            if (!keyName || isNaN(days) || days <= 0 || isNaN(dailyLimit) || dailyLimit <= 0) {
                reply = "Usage: /createkey <name> <days> <daily_limit>";
            } else {
                const existing = await kv.get(keyName);
                if (existing) reply = `❌ Key "${keyName}" already exists.`;
                else {
                    const expiresAt = Date.now() + days * 86400000;
                    await kv.set(keyName, JSON.stringify({
                        name: keyName, active: true, expiresAt, dailyLimit,
                        usage: {}, createdAt: Date.now()
                    }));
                    reply = `✅ Key "${keyName}" created.\n📅 Expires in ${days} days.\n📊 Daily limit: ${dailyLimit}`;
                }
            }
        } else if (cmd === '/keys') {
            const keys = await kv.keys('*');
            const filtered = keys.filter(k => !k.startsWith('cache_'));
            reply = filtered.length ? `📋 *Keys:*\n${filtered.join('\n')}` : "No keys found.";
        } else if (cmd === '/status') {
            const keyName = parts[1];
            if (!keyName) reply = "Usage: /status <key>";
            else {
                const keyDataStr = await kv.get(keyName);
                if (!keyDataStr) reply = `Key "${keyName}" not found.`;
                else {
                    const key = JSON.parse(keyDataStr);
                    const status = key.active ? "✅ Active" : "❌ Disabled";
                    const expires = new Date(key.expiresAt).toLocaleString();
                    const today = new Date().toISOString().slice(0,10);
                    const usedToday = key.usage?.[today] || 0;
                    reply = `*${keyName}*\nStatus: ${status}\nExpires: ${expires}\nDaily Limit: ${key.dailyLimit}\nUsed Today: ${usedToday}\nCreated: ${new Date(key.createdAt).toLocaleString()}`;
                }
            }
        } else if (cmd === '/on' || cmd === '/off') {
            const keyName = parts[1];
            if (!keyName) reply = `Usage: /${cmd} <key>`;
            else {
                const keyDataStr = await kv.get(keyName);
                if (!keyDataStr) reply = `Key "${keyName}" not found.`;
                else {
                    const key = JSON.parse(keyDataStr);
                    key.active = (cmd === '/on');
                    await kv.set(keyName, JSON.stringify(key));
                    reply = `${cmd === '/on' ? '✅ Enabled' : '❌ Disabled'} ${keyName}.`;
                }
            }
        } else if (cmd === '/expiry') {
            const keyName = parts[1];
            const days = parseInt(parts[2]);
            if (!keyName || isNaN(days) || days <= 0) reply = "Usage: /expiry <key> <days>";
            else {
                const keyDataStr = await kv.get(keyName);
                if (!keyDataStr) reply = `Key "${keyName}" not found.`;
                else {
                    const key = JSON.parse(keyDataStr);
                    key.expiresAt = Date.now() + days * 86400000;
                    await kv.set(keyName, JSON.stringify(key));
                    reply = `⏰ Expiry of "${keyName}" extended by ${days} days.\nNew expiry: ${new Date(key.expiresAt).toLocaleString()}`;
                }
            }
        } else if (cmd === '/delkey') {
            const keyName = parts[1];
            if (!keyName) reply = "Usage: /delkey <key>";
            else {
                await kv.del(keyName);
                reply = `🗑️ Key "${keyName}" deleted.`;
            }
        } else if (cmd === '/stats') {
            const keys = await kv.keys('*');
            const keyList = keys.filter(k => !k.startsWith('cache_'));
            let total = keyList.length, active = 0;
            for (const k of keyList) {
                const d = JSON.parse(await kv.get(k));
                if (d.active) active++;
            }
            reply = `📊 *Stats*\nTotal keys: ${total}\nActive keys: ${active}`;
        } else {
            reply = "❓ Unknown command. Use /start";
        }
    } catch (err) {
        reply = `⚠️ Error: ${err.message}`;
    }
    if (reply) await sendMessage(chatId, reply);
    res.sendStatus(200);
});

app.get('/', (req, res) => res.send('API is running. Use /api/phone?key=...&phone=...'));

module.exports = app;