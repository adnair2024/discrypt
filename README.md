# Discrypt

End-to-end encrypted Discord DMs, as a [Vencord](https://vencord.dev) userplugin.

Discrypt encrypts your message on **your** computer before Discord ever sees it, and decrypts it on your
friend's computer when they read it. Discord only stores and relays scrambled text. You each need the plugin.

> **Read this first**
>
> - Using a client mod such as Vencord or Vesktop is **against Discord's Terms of Service**. Accounts can,
>   in principle, be actioned for it. You install and use this at your own risk.
> - This is a hobby project. It has not been audited by a security professional.

## What it protects (and what it doesn't)

| | |
|---|---|
| ✅ Message **content** from Discord, its servers, logs and breaches | Encrypted on your device |
| ✅ Anyone watching the network | On top of normal HTTPS |
| ✅ Someone reading the DM **without** the plugin | They only see a small "Encrypted with Discrypt" line and a hidden blob |
| ✅ Someone swapping keys to sit in the middle | **Only if you verify safety numbers** (see below) |
| ✅ A message copied into another chat or reposted as someone else | Fails verification |
| ❌ **Metadata**: who you talk to, when, how often, message sizes | Discord can still see this |
| ❌ **Malware** or anyone with access to your computer or Discord session | Out of scope |
| ❌ Attachments, images, stickers, voice | Text only for now |
| ⚠️ Server channels | Supported with a **shared secret**, which is much weaker than a DM: see "Server channels" below |
| ❌ Group DMs | Not supported |
| ❌ Forward secrecy | If your key is ever stolen, past messages can be read |

Things that behave differently in an encrypted chat:

- **Notifications** show the "Encrypted with Discrypt" line, not your message.
- **`@mentions` inside an encrypted message don't ping anyone**, because Discord can't read them.
- Encrypted messages are limited to about **1,400 characters** (about 2,900 with Nitro). Longer ones are blocked with a message instead of being sent.

## Install

Discrypt is a Vencord *userplugin*, so you build Vencord from source with Discrypt inside it, then point
[Vesktop](https://vesktop.dev) at your build.

I tested the steps below on **Linux with Vesktop**. The Windows and macOS commands follow the same
process but I have not run them on those systems.

### 1. Install the tools

You need **Git**, **Node.js 22 or newer**, and **pnpm**.

- **Linux** (Arch: `sudo pacman -S git nodejs npm`, Debian/Ubuntu: `sudo apt install git nodejs npm`, then use a recent Node if your distro's is older), then `npm install -g pnpm`
- **macOS**: `brew install git node`, then `npm install -g pnpm`
- **Windows** (PowerShell): `winget install Git.Git OpenJS.NodeJS`, reopen PowerShell, then `npm install -g pnpm`

Also install **Vesktop** from <https://vesktop.dev>.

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

The last line (`dist/package.json`) matters: Vesktop treats a folder without it as incomplete and
**replaces your build with the stock Vencord**, which silently removes Discrypt.

### 3. Point Vesktop at your build

1. Open Vesktop and go to **User Settings → Vesktop Settings**.
2. Scroll to the bottom, **Developer Options → Open Developer Settings**.
3. Under **Vencord Location**, choose the `dist` folder inside the `Vencord` folder you just built.
4. **Fully quit Vesktop** (right-click its tray icon → Quit; closing the window is not enough) and start it again.
5. Open **Vencord → Plugins**, search for **Discrypt**, and switch it on.

If Discrypt isn't in the list, Vesktop is loading a different Vencord. Run `pnpm build` again and make sure
`dist/package.json` exists.

### Updating

```sh
cd Vencord/src/userplugins/discrypt && git pull && cd ../../.. && pnpm build
```
then press **Ctrl+R** in Vesktop.

### Using regular Discord with Vencord instead of Vesktop

Discrypt only uses shared Vencord plugin APIs, so it should work there too, but I have **not tested it**.
Build as above, then follow Vencord's own instructions to install your build into Discord
(`pnpm inject`, see <https://docs.vencord.dev>).

## Start an encrypted chat

Both of you need Discrypt.

1. Open the DM. Next to the emoji and gift buttons there is a **lock** icon. Click the **grey open lock**.
   Discrypt posts a short "key exchange" message in the chat. (It only ever does this when you click.)
2. Your friend sees a notification and a **blue lock with a dot**. They click it and choose **Enable encryption**.
3. Both locks turn **yellow**: encrypted, but **not verified yet**. Everything you type from now on is encrypted.

| Lock | Meaning |
|---|---|
| Grey, open | Encryption off |
| Grey, closed, dots | Waiting for your friend's key. You can't send normally until they answer |
| Blue with a dot | Your friend offered to encrypt. Click to accept or decline |
| Yellow | Encrypted, **not verified** |
| Green | Encrypted and **verified** |
| Red with `!` | Their key changed. Sending is paused until you review it |

To send one message **without** encryption, start it with `!plain ` (you'll be asked to confirm the first time).
You can change the prefix in the plugin settings.

## Server channels (shared secret)

In a server channel there is no single person to exchange keys with, so Discrypt uses **one secret that everyone
who should read the channel enters**. Click the lock in a server channel:

- **Create a secret** gives you a random one to copy. Share it **privately** (for example in an encrypted Discrypt
  DM), never in the channel itself.
- **I was given a secret** is where the others paste it. Capitals and dashes don't matter.

The lock turns **blue**. Be clear about what that means, because it is *weaker* than a DM:

- **Anyone with the secret can read everything**, including old messages. If the secret leaks, so does the history.
- There are **no safety numbers** and no way to tell who has the secret. Treat it like a shared password.
- **Anyone in the server can see the encrypted text.** A weak secret can be guessed offline, so use the generated
  one, or a long passphrase (16+ characters).
- **`@mentions` inside encrypted messages don't ping anyone**, and bots and moderators only see scrambled text.
- To lock someone out of *new* messages, pick **Change secret** and share the new one. They can still read what
  they already have, and nothing here can take that back.
- People without Discrypt just see a line saying the message is encrypted.

The same `!plain ` prefix, edits and length limit work as in DMs. Channel secrets appear under **Channel secrets** in
the plugin settings, and are included in your key backups.

## Verify safety numbers (do this!)

A yellow lock means "encrypted", but not "encrypted to the right person". Someone in the middle could have
swapped keys during the exchange. Verifying rules that out:

1. Click the yellow lock. You'll see a **safety number** (digits, or emoji if you prefer).
2. Compare it with your friend **somewhere other than this chat**: a voice call or in person.
3. If every part is identical, click **They match, mark as verified**. Your friend does the same.

The lock turns green. You only need to do this once per person, unless their key changes.

## "Key changed" and what to do

If a friend's key changes, the lock turns **red** and sending is blocked. Usually it's harmless: they reset
Discrypt, reinstalled Discord, or restored on a new computer. But it is also **exactly what an interception
looks like**, so don't just click through.

1. Click the red lock and read the warning.
2. Contact your friend another way and ask whether they reset Discrypt.
3. Compare the **new** safety number with them, as above.
4. If it matches, choose **Numbers match, accept and verify**. If they didn't change anything, choose **Keep blocked**.

Messages you already have keep working: the old key is kept for reading history.

## Back up your keys

Your keys live only in your Discord's local data. **If you lose them, you lose the ability to read your
encrypted history.** In the plugin settings, under **Identity**:

- **Export backup** saves a `.discrypt-backup` file protected by a passphrase you choose (at least 12 characters).
  Keep the file safe: anyone with the file *and* the passphrase can read your encrypted chats.
- **Import backup** restores it. It adds keys to what you already have and **never silently replaces** your current
  identity: it asks first.
- **Reset identity** gives you a new key and keeps the old ones so history stays readable. Encryption is switched
  off in your chats until you turn it back on, and your friends will be asked to review the change.

The **Peers** section lists everyone you've exchanged keys with, with their verification status.

## For developers

```sh
# from this repo; uses the tsx already installed in your Vencord checkout
../Vencord/node_modules/.bin/tsx --test tests/*.test.ts
```

- `crypto/` is pure TypeScript on Web Crypto (X25519, HKDF-SHA-256, AES-256-GCM, PBKDF2) with no Discord imports.
- Every encrypted message is bound to its channel and author, so it can't be replayed elsewhere.
- If anything goes wrong while sending in an encrypted chat, **nothing is sent**: Vencord ignores errors thrown by
  message listeners, so the plugin catches everything and cancels explicitly.
- If you symlink this repo into `src/userplugins` instead of cloning it there, the build can't resolve Vencord's
  import aliases. Add a local, git-ignored `tsconfig.json` containing
  `{ "extends": "/path/to/Vencord/tsconfig.json" }`, and don't commit it.

## License

GPL-3.0-or-later, to match Vencord. See [LICENSE](LICENSE).
