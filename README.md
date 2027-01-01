# Discrypt

End-to-end encrypted Discord messages, as a [Vencord](https://vencord.dev) plugin.

Discrypt encrypts your message on your computer before Discord sees it, and your friend's copy of Discrypt decrypts
it when they read it. Discord only ever stores unreadable text. It works in 1:1 DMs, and in server channels with a
shared secret. Both people need the plugin.

**Before you install:** client mods like Vencord and Vesktop are against Discord's Terms of Service, so you use this at
your own risk. It is also a hobby project that has not been security audited.

## Install

Discrypt is a Vencord userplugin. You build Vencord from source with Discrypt inside it, then point
[Vesktop](https://vesktop.dev) at your build. I tested these steps on Linux with Vesktop. The Windows and macOS
commands follow the same process but I haven't run them there. Regular Discord with Vencord should also work, but I
haven't tested it.

### 1. Install the tools

You need Git, Node.js 22 or newer, pnpm, and Vesktop (<https://vesktop.dev>).

| OS | Command |
|---|---|
| Linux | Arch: `sudo pacman -S git nodejs npm`. Debian/Ubuntu: `sudo apt install git nodejs npm` (make sure Node is recent). Then `npm install -g pnpm` |
| macOS | `brew install git node`, then `npm install -g pnpm` |
| Windows | In PowerShell: `winget install Git.Git OpenJS.NodeJS`, reopen PowerShell, then `npm install -g pnpm` |

### 2. Build Vencord with Discrypt

Linux and macOS:

```sh
git clone https://github.com/Vendicated/Vencord.git
cd Vencord
pnpm install --frozen-lockfile
mkdir -p src/userplugins
git clone https://github.com/adnair2024/discrypt.git src/userplugins/discrypt
pnpm build
echo '{}' > dist/package.json
```

Windows (PowerShell):

```powershell
git clone https://github.com/Vendicated/Vencord.git
cd Vencord
pnpm install --frozen-lockfile
New-Item -ItemType Directory -Force src\userplugins
git clone https://github.com/adnair2024/discrypt.git src\userplugins\discrypt
pnpm build
Set-Content -Path dist\package.json -Value '{}'
```

Don't skip the last line. If `dist/package.json` is missing, Vesktop treats the folder as incomplete and replaces your
build with stock Vencord, which removes Discrypt without any warning.

### 3. Point Vesktop at your build

1. In Vesktop, open User Settings, then Vesktop Settings.
2. Scroll to the bottom, to Developer Options, and click Open Developer Settings.
3. Under Vencord Location, choose the `dist` folder inside the `Vencord` folder you built.
4. Fully quit Vesktop (right-click its tray icon and choose Quit, since closing the window leaves it running) and start it again.
5. Go to Vencord, then Plugins, search for Discrypt, and turn it on.

### Updating

```sh
cd Vencord/src/userplugins/discrypt && git pull && cd ../../.. && pnpm build
```

Then press Ctrl+R in Vesktop.

## Using it

### Encrypting a DM

1. Open the DM. There is a lock icon in the chat bar, next to the emoji and gift buttons. Click the grey open lock.
   Discrypt posts a short key-exchange message in the chat. It only does this when you click.
2. Your friend sees a notification and a blue lock with a red dot. They click it and choose Enable encryption.
3. Both locks turn yellow, meaning encrypted but not yet verified, and you get a notice when their key arrives.
   Everything you type is now encrypted.

| Lock | Meaning |
|---|---|
| Grey, open | Encryption is off |
| Grey, open, with dots | Waiting for your friend's key. Normal sending is paused until they answer |
| Blue with a red dot | Your friend offered to encrypt. Click to accept or decline |
| Yellow | Encrypted, not verified |
| Green | Encrypted and verified |
| Red with `!` | Their key changed. Sending is paused until you review it |

Decrypted messages show in green with a small lock. To send one message without encryption, start it with `!plain `
(you are asked to confirm the first time).

Edits follow the message. Editing an encrypted message keeps it encrypted, so the prefix can't be used there and the
edit is not sent until you remove it. An older plain-text message stays plain when you edit it.

### Verifying a friend

A yellow lock means your messages are encrypted, but not that they are encrypted to the right person. Verifying checks
that nobody swapped the keys during the exchange.

1. Click the yellow lock to see your safety number (digits, or emoji if you prefer).
2. Compare it with your friend somewhere other than this chat, such as a voice call or in person.
3. If it is identical on both sides, click "They match, mark as verified". Your friend does the same.

The lock turns green. You only need to do this once per person, unless their key changes.

### If a friend's key changes

The lock turns red and sending is blocked. Most of the time this is harmless: they reset Discrypt, reinstalled Discord,
or moved to a new computer. It is also what an interception looks like, so check before accepting.

1. Click the red lock and read the warning.
2. Ask your friend, by another route, whether they reset Discrypt.
3. Compare the new safety number with them.
4. If it matches, choose "Numbers match, accept and verify". If they didn't change anything, choose "Keep blocked".

Messages you already have still decrypt, because old keys are kept.

### Server channels

A server has no single person to swap keys with, so Discrypt uses one shared secret that everyone who should read the
channel enters. Click the lock in a server channel, then either create a secret (a random one you copy and share
privately, never in the channel) or enter one you were given. The lock turns blue.

This is weaker than a DM:

- Anyone with the secret can read everything encrypted with it, including old messages. If it leaks, so does the history.
- There are no safety numbers, and no way to see who has the secret. Treat it like a shared password.
- Anyone in the server can see the encrypted text, so a weak secret can be guessed. Use the generated one, or a long
  passphrase (at least 16 characters).
- `@mentions` inside encrypted messages don't notify anyone, and bots and moderators only see scrambled text.
- To cut someone off from new messages, choose Change secret and share the new one. They keep what they already have.

### Backing up your keys

Your keys are stored only in Discord's local data. If you lose them, you can't read your encrypted history. In the
plugin settings, under Identity:

- Export backup saves a `.discrypt-backup` file, protected by a passphrase of at least 12 characters. Anyone with the
  file and the passphrase can read your encrypted chats, so store it somewhere safe.
- Import backup adds the keys from a backup to what you have. It asks before replacing your current identity.
- Reset identity gives you a new key and keeps the old ones so history stays readable. Encryption is switched off in
  your chats until you turn it back on, and your friends are asked to review the change.

The settings page also lists your Peers (everyone you've exchanged keys with) and your Channel secrets.

### Settings

| Setting | Default | What it does |
|---|---|---|
| `fallbackText` | `🔒 Encrypted with Discrypt` | The line people without the plugin see |
| `plainPrefix` | `!plain ` | Start a message with this to send it unencrypted (asks once) |
| `autoReplyHandshake` | off | Reply to key offers automatically. This sends a message without asking you first |
| `showBadges` | on | Small lock next to decrypted messages |
| `greenText` | on | Show decrypted messages in green |
| `safetyNumberStyle` | digits | Whether safety numbers show as digits or emoji by default |
| `showRawCiphertext` | off | Show the raw text instead of decrypting (for debugging) |
| `debug` | off | Debug logging. It never logs messages or keys |

## What it protects, and what it doesn't

| | |
|---|---|
| Message content, from Discord and anyone who gets into its servers or logs | Protected |
| Someone watching your network traffic | Protected (on top of HTTPS) |
| Someone reading the chat without the plugin | Protected: they see a short line and a hidden blob |
| A message copied into another chat, or reposted under another name | Protected: it fails to decrypt |
| Someone swapping keys to sit in the middle | Protected only if you verify safety numbers |
| Metadata: who you talk to, when, how often, message sizes | Not protected. Discord still sees it |
| Malware, or anyone with access to your computer or Discord session | Not protected |
| Attachments, images, stickers, voice | Not supported. Text only |
| Group DMs | Not supported |
| Forward secrecy | None. If your key is stolen, past messages can be read |

In an encrypted chat, notifications show the "Encrypted with Discrypt" line instead of your message. Messages are limited
to about 1,400 characters (about 2,900 with Nitro), and longer ones are blocked rather than sent.

## How it works

Each install of Discrypt creates a key pair: a private key that never leaves your computer, and a public key that is
safe to share.

When two people turn on encryption in a DM, each posts their public key as a short message in the chat. Each side then
combines its own private key with the other's public key and gets the same secret key, without that key ever being
sent anywhere. Every message is encrypted with it before Discord receives it, so Discord only stores unreadable text.
The message is also tied to the channel and to the sender's account, so a copy pasted somewhere else, or posted under
someone else's name, fails to decrypt.

The weak point is the first exchange: if someone could swap the public keys on the way, they could sit in the middle.
That is what safety numbers are for. The number is a fingerprint of both people's keys, so if you both see the same
one over a voice call, nobody swapped anything.

Server channels skip the key swap. Everyone enters the same secret, and each person's copy of Discrypt turns it into the
same key.

If anything goes wrong while sending in an encrypted chat, the message is not sent. Vencord ignores errors thrown by
message listeners and sends the message anyway, so Discrypt catches every error itself and cancels the send.

For the details: keys are X25519, the shared key is derived with HKDF-SHA-256, and messages use AES-256-GCM with the
channel, sender and key IDs authenticated. Safety numbers are a SHA-256 digest. Server channel keys and backups use
PBKDF2-HMAC-SHA-256 with 600,000 iterations. It all uses the browser's built-in Web Crypto, with no third-party crypto
code. Your private key is stored in Discord's local data (so it can be backed up), which means malware on your computer
could read it.

## Troubleshooting

| Problem | What to try |
|---|---|
| Discrypt isn't in the plugin list | Vesktop may have replaced your build with stock Vencord. Check that `dist/package.json` exists, run `pnpm build` again, then fully quit and restart Vesktop |
| No lock icon in the chat bar | Make sure Discrypt is on and you reloaded with Ctrl+R. The lock only appears in DMs and server text channels |
| I see the raw ciphertext instead of the message | Reload with Ctrl+R. If it persists, check that `showRawCiphertext` is off and look for red `Discrypt` lines in the console (Ctrl+Shift+I) |
| "Key unavailable" on a message | You don't have the key for it, for example it came from a device whose keys you never restored. Import a backup |
| Sending is blocked in a DM | Hover the lock. It is either waiting for a key, or their key changed and needs review |
| A toast says Discrypt failed to load | Sending in encrypted chats is blocked on purpose. Reload Discord, and check the console if it keeps happening |

## Development

Run the tests from this repo, using the `tsx` already installed in your Vencord checkout:

```sh
../Vencord/node_modules/.bin/tsx --test tests/*.test.ts
```

Without a Vencord checkout, `npx --yes tsx@4 --test tests/*.test.ts` does the same. CI runs that on Node 22 and 24
for every push to `main` and every pull request.

- `crypto/` is plain TypeScript with no Discord imports. `store/` is typed storage behind a swappable backend.
  `discord/` is the Vencord integration, with the send and handshake logic kept in pure modules that are unit tested.
  `ui/` holds the lock button, dialogs and settings sections.
- If you symlink this repo into `src/userplugins` instead of cloning it there, the build can't resolve Vencord's import
  aliases. Add a local, git-ignored `tsconfig.json` containing `{ "extends": "/path/to/Vencord/tsconfig.json" }`, and
  don't commit it.
- To lint and type-check, run these from the Vencord checkout:
  `node node_modules/eslint/bin/eslint.js src/userplugins/discrypt` and `node node_modules/typescript/bin/tsc --noEmit`.

## License

GPL-3.0-or-later, to match Vencord. See [LICENSE](LICENSE).
