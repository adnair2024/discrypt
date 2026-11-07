<div align="center">

# 🔒 Discrypt

**End-to-end encrypted Discord messages, as a [Vencord](https://vencord.dev) plugin.**

Your message is encrypted on your computer before Discord ever sees it, and decrypted on your friend's
computer when they read it. Discord only stores scrambled text.

[Install](#install) · [Use it](#use-it) · [What it protects](#what-it-protects) · [Troubleshooting](#troubleshooting) · [How it works](#how-it-works)

</div>

> [!WARNING]
> - Client mods such as Vencord and Vesktop are **against Discord's Terms of Service**. You install and use this
>   at your own risk.
> - This is a hobby project and has **not been security audited**. Don't rely on it for anything where a
>   mistake would be dangerous.

## Highlights

- **One-click lock** in the chat bar. Key exchange happens automatically, and only when you click.
- **Safety numbers** (digits or emoji) to prove nobody is sitting in the middle.
- **Clear lock colours** for every state: off, waiting, encrypted, verified, key changed.
- **Readable fallback**: people without the plugin just see "🔒 Encrypted with Discrypt" and a hidden blob.
- **Fails closed**: if anything goes wrong while sending in an encrypted chat, **nothing is sent**.
- **Key backups** protected by a passphrase, and **server channels** via a shared secret.
- No dependencies: it only uses the browser's built-in Web Crypto.

## What it protects

| | |
|---|---|
| ✅ Message **content** from Discord, its servers, logs and breaches | Encrypted on your device |
| ✅ Anyone watching the network | On top of normal HTTPS |
| ✅ Someone reading the chat **without** the plugin | They only see a short line and a hidden blob |
| ✅ A message copied into another chat, or reposted as someone else | Fails verification |
| ✅ Someone swapping keys to sit in the middle | **Only if you verify safety numbers** |
| ❌ **Metadata**: who you talk to, when, how often, message sizes | Discord still sees this |
| ❌ **Malware**, or anyone with access to your computer or Discord session | Out of scope |
| ❌ Attachments, images, stickers, voice | Text only |
| ❌ Group DMs | Not supported |
| ❌ Forward secrecy | If your key is ever stolen, past messages can be read |

Things that behave differently in an encrypted chat:

- **Notifications** show the "Encrypted with Discrypt" line, not your message.
- **`@mentions` inside an encrypted message don't ping anyone**, because Discord can't read them.
- Messages are limited to about **1,400 characters** (about 2,900 with Nitro). Longer ones are blocked with a
  message instead of being sent.

## Install

Discrypt is a Vencord *userplugin*: you build Vencord from source with Discrypt inside it, then point
[Vesktop](https://vesktop.dev) at your build.

> Tested on **Linux with Vesktop**. The Windows and macOS commands follow the same process but I haven't run them
> on those systems. Regular Discord with Vencord should work too (it only uses shared plugin APIs) but is untested.

### 1. Install the tools

You need **Git**, **Node.js 22 or newer** and **pnpm**, plus **Vesktop** from <https://vesktop.dev>.

| OS | Command |
|---|---|
| Linux | Arch: `sudo pacman -S git nodejs npm` · Debian/Ubuntu: `sudo apt install git nodejs npm` (use a recent Node), then `npm install -g pnpm` |
| macOS | `brew install git node`, then `npm install -g pnpm` |
| Windows | In PowerShell: `winget install Git.Git OpenJS.NodeJS`, reopen PowerShell, then `npm install -g pnpm` |

### 2. Build Vencord with Discrypt

**Linux / macOS**
```sh
git clone https://github.com/Vendicated/Vencord.git
cd Vencord
pnpm install --frozen-lockfile
mkdir -p src/userplugins
git clone https://github.com/adnair2024/discrypt.git src/userplugins/discrypt
pnpm build
echo '{}' > dist/package.json
```

**Windows (PowerShell)**
```powershell
git clone https://github.com/Vendicated/Vencord.git
cd Vencord
pnpm install --frozen-lockfile
New-Item -ItemType Directory -Force src\userplugins
git clone https://github.com/adnair2024/discrypt.git src\userplugins\discrypt
pnpm build
Set-Content -Path dist\package.json -Value '{}'
```

> [!IMPORTANT]
> Don't skip the last line. Vesktop treats a folder without `dist/package.json` as incomplete and **replaces your
> build with stock Vencord**, which silently removes Discrypt.

### 3. Point Vesktop at your build

1. Open Vesktop → **User Settings → Vesktop Settings**.
2. Scroll to the bottom: **Developer Options → Open Developer Settings**.
3. Under **Vencord Location**, choose the `dist` folder inside the `Vencord` folder you just built.
4. **Fully quit Vesktop** (right-click the tray icon → Quit, because closing the window isn't enough) and start it again.
5. Open **Vencord → Plugins**, search for **Discrypt** and switch it on.

### Updating

```sh
cd Vencord/src/userplugins/discrypt && git pull && cd ../../.. && pnpm build
```
Then press **Ctrl+R** in Vesktop.

## Use it

Both people need Discrypt.

### Encrypt a DM

1. Open the DM. Next to the emoji and gift buttons there is a **lock**. Click the **grey open lock**. Discrypt posts a
   short "key exchange" message. (It only does this when you click.)
2. Your friend gets a notification and a **blue lock with a dot**. They click it and choose **Enable encryption**.
3. Both locks turn **yellow**: encrypted, but **not verified yet**. Everything you type is now encrypted.

| Lock | Meaning |
|---|---|
| ⚪ Grey, open | Encryption is off |
| ⚪ Grey, closed, dots | Waiting for your friend's key. Normal sending is paused until they answer |
| 🔵 Blue with a dot | Your friend offered to encrypt. Click to accept or decline |
| 🟡 Yellow | Encrypted, **not verified** |
| 🟢 Green | Encrypted and **verified** |
| 🔴 Red with `!` | Their key changed. Sending is paused until you review it |

Decrypted messages appear in green with a small lock. To send one message **without** encryption, start it with
`!plain ` (you're asked to confirm the first time).

### Verify safety numbers

A yellow lock means "encrypted", not "encrypted to the right person". Someone in the middle could have swapped keys
during the exchange. Verifying rules that out:

1. Click the yellow lock to see your **safety number** (digits, or emoji if you prefer).
2. Compare it with your friend **somewhere other than this chat**, such as a voice call or in person.
3. If every part is identical, click **They match, mark as verified**. Your friend does the same.

The lock turns green. You only need to do this once per person, unless their key changes.

### If a friend's key changes

The lock turns **red** and sending is blocked. Usually it's harmless: they reset Discrypt, reinstalled Discord or
moved to a new computer. But it is also **exactly what an interception looks like**, so don't just click through.

1. Click the red lock and read the warning.
2. Ask your friend, another way, whether they reset Discrypt.
3. Compare the **new** safety number with them.
4. If it matches, choose **Numbers match, accept and verify**. If they changed nothing, choose **Keep blocked**.

Messages you already have keep working: old keys are kept for reading history.

### Server channels (shared secret)

In a server there's no single person to exchange keys with, so Discrypt uses **one secret that everyone who should
read the channel enters**. Click the lock in a server channel:

- **Create a secret** gives you a random one to copy. Share it **privately** (for example in an encrypted DM), never in
  the channel itself.
- **I was given a secret** is where the others paste it. Capitals and dashes don't matter.

The lock turns **blue**. This is **weaker than a DM**, so know what you're getting:

- **Anyone with the secret can read everything**, including old messages. If it leaks, so does the history.
- There are **no safety numbers**, and no way to tell who has the secret. Treat it like a shared password.
- **Anyone in the server can see the encrypted text.** A weak secret can be guessed, so use the generated one or a long
  passphrase (16+ characters).
- **`@mentions` don't ping**, and bots and moderators see only scrambled text.
- To lock someone out of *new* messages, pick **Change secret** and share the new one. They keep what they already have.

### Back up your keys

Your keys live only in your Discord's local data. **If you lose them, you lose the ability to read your encrypted
history.** In the plugin settings, under **Identity**:

- **Export backup** saves a `.discrypt-backup` file protected by a passphrase of at least 12 characters. Keep it safe:
  anyone with the file *and* the passphrase can read your encrypted chats.
- **Import backup** adds the keys to what you already have. It **never silently replaces** your current identity: it asks.
- **Reset identity** gives you a new key and keeps the old ones so history stays readable. Encryption is switched off in
  your chats until you turn it back on, and your friends are asked to review the change.

**Peers** lists everyone you've exchanged keys with and their verification status. **Channel secrets** lists your
server channels.

### Settings

| Setting | Default | What it does |
|---|---|---|
| `fallbackText` | `🔒 Encrypted with Discrypt` | The line people without the plugin see |
| `plainPrefix` | `!plain ` | Start a message with this to send it unencrypted (asks once) |
| `autoReplyHandshake` | off | Reply to key offers automatically. This **sends a message without asking**, so it's off |
| `showBadges` | on | Lock badge next to decrypted messages |
| `greenText` | on | Show decrypted messages in green |
| `safetyNumberStyle` | digits | Default view for safety numbers |
| `showRawCiphertext` | off | Show the raw text instead of decrypting (debugging) |
| `debug` | off | Debug logging (never logs messages or keys) |

## Troubleshooting

| Problem | Fix |
|---|---|
| **Discrypt isn't in the plugin list** | Vesktop may have replaced your build with stock Vencord. Check `dist/package.json` exists, run `pnpm build` again, then fully quit and restart Vesktop |
| **No lock icon in the chat bar** | Make sure Discrypt is on and you reloaded with **Ctrl+R**. The lock appears in DMs and server text channels only, not in voice or group DMs |
| **I see the raw ciphertext, not the message** | Reload with Ctrl+R. If it persists, check `showRawCiphertext` is off and look in the console (Ctrl+Shift+I) for red `Discrypt` lines |
| **"Key unavailable"** | You don't have the key for that message, for example it came from a device whose keys you never restored. Import a backup |
| **Sending is blocked in a DM** | Hover the lock: it's waiting for a key, or their key changed and needs review |
| **A toast says Discrypt failed to load** | Sending in encrypted chats is blocked on purpose. Reload Discord; if it keeps happening, check the console |

## How it works

Everything below uses the browser's built-in Web Crypto, with no third-party crypto code.

- **Keys**: each install makes an **X25519** identity key. Two people derive a shared key with ECDH, then **HKDF-SHA-256**
  (bound to both user IDs and the channel) gives an **AES-256-GCM** key.
- **Messages**: AES-256-GCM with a random 96-bit IV. The channel ID, the sender's Discord user ID and the key IDs are
  authenticated, so a message copied into another chat or posted under another name **fails to decrypt**.
- **Safety numbers**: a SHA-256 digest over both user IDs and public keys, shown as 30 digits or 8 emoji. Both sides
  compute the same value.
- **Server channels**: AES-256-GCM with a key from **PBKDF2-HMAC-SHA-256** (600,000 iterations, per-channel salt).
- **Backups**: PBKDF2 (600,000 iterations) plus AES-256-GCM, in a versioned file.
- **Wire format**: a versioned binary blob, base64url, posted as `-# 🔒 …` followed by a `||spoiler||`. Unknown versions
  show "update the plugin" instead of being guessed at.
- **Fail closed**: Vencord ignores errors thrown by message listeners and sends anyway, so Discrypt catches everything
  and cancels explicitly. If its keys fail to load, DMs and previously encrypted channels are blocked, not sent in plain text.
- **Your private key** is stored in Discord's local data (needed for backups). Malware on your machine could read it,
  which is outside what Discrypt protects against.

## Development

```sh
# from this repo, using the tsx already installed in your Vencord checkout
../Vencord/node_modules/.bin/tsx --test tests/*.test.ts
```

- `crypto/`: pure TypeScript with no Discord imports. `store/`: typed storage behind a swappable backend.
  `discord/`: Vencord integration, with the send and handshake logic kept in pure, unit-tested modules.
  `ui/`: the lock button, dialogs and settings sections.
- If you **symlink** this repo into `src/userplugins` instead of cloning it there, the build can't resolve Vencord's
  import aliases. Add a local, git-ignored `tsconfig.json` containing `{ "extends": "/path/to/Vencord/tsconfig.json" }`
  and don't commit it.
- Lint and type-check from the Vencord checkout:
  `node node_modules/eslint/bin/eslint.js src/userplugins/discrypt` and `node node_modules/typescript/bin/tsc --noEmit`.

## License

GPL-3.0-or-later, to match Vencord. See [LICENSE](LICENSE).
