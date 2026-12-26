# 🔥 File Sweep

A local, swipe-style web app for triaging desktop files one at a time. Zero dependencies — just Node.

## Run

```bash
node server.js
```

Then open **http://localhost:4321**.

## How it works

1. Pick a folder (quick picks for Desktop/Downloads/Documents, or browse).
2. Each file appears as a card with a preview (images, video, audio, PDF, text) and metadata (size, type, dates).
3. Decide its fate:
   - 🗑️ **Delete** — moves to the macOS Trash (recoverable), swipe left or `←`
   - ✅ **Keep** — swipe right or `→`
   - ✏️ **Rename** — `R`, edit inline, `Enter` to confirm
   - 📁 **Destiny folders** — registered below the buttons; click a chip or press `1`–`9` to move the file there. Destinations persist in `config.json` and are created if missing.
4. `U` undoes one action, including Delete. Open History during review or on the final screen to undo several actions through the selected entry. History resets on reload or when starting another session. Deleted files must still be in the Trash. Combo counter rewards fast streaks; end screen shows kept/deleted/moved and disk space freed.

Files never bypass the Trash; nothing is permanently destroyed by the app.
