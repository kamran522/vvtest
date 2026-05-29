# 👁️ WhatsApp View-Once Saver Bot

Reply to any view-once message with `vv` or `getvv` — the bot downloads it and sends it straight to your WhatsApp number.

---

## 🚀 Setup

### 1. Set your number

Open `index.js` and find this line near the top:

```js
MY_NUMBER: 'YOUR_NUMBER_HERE',
```

Replace it with your number including country code, **no `+` or spaces**:

```js
MY_NUMBER: '923001234567',   // Pakistan example
```

### 2. Install & run

```bash
npm install
npm start
```

### 3. Scan the QR code

> WhatsApp → ⋮ → **Linked Devices** → **Link a Device**

---

## 📖 How to Use

1. Someone sends you a **view-once** photo / video / voice note
2. **Reply** to that message with:
   - `vv`
   - `getvv`
   - `.vv`
   - `!vv`
3. The bot instantly sends the media **to your own number**

That's it! You'll receive it like a normal message you can save anytime.

---

## ⚙️ Config Options (in index.js)

| Option | Default | Description |
|--------|---------|-------------|
| `MY_NUMBER` | (set this!) | Your WhatsApp number — media is sent here |
| `COMMANDS` | `['vv','getvv','.vv','!vv']` | Trigger words |
| `SAVE_DIR` | `./downloads` | Also saves files locally |
| `LOG_LEVEL` | `silent` | Set to `info` to see logs |

---

## 💡 Tips

- Works in **groups and DMs**
- Also auto-saves if someone sends a view-once **directly to the bot number**
- Session saved in `auth_info/` — delete it to log out
- Keep running with PM2: `pm2 start index.js --name vv-bot`
