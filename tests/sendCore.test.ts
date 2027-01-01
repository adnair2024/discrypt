/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { fromBase64Url } from "../crypto/encoding";
import { deriveConversationKey } from "../crypto/kdf";
import { generateIdentity } from "../crypto/keys";
import { openMessage } from "../crypto/message";
import { DEFAULT_FALLBACK_TEXT, maxPlaintextBytes, parseMessageContent } from "../crypto/wire";
import {
    type Decision, encryptEdit, encryptOutgoing, modeForState, type SendDeps, type SendMode, type SendSession
} from "../discord/sendCore";

const ME = "111111111111111111";
const PEER = "222222222222222222";
const CH = "333333333333333333";

async function fixture(mode: SendMode = { mode: "encrypt" }) {
    const a = await generateIdentity();
    const b = await generateIdentity();
    const key = await deriveConversationKey(a.privateJwk, fromBase64Url(b.publicKey), ME, PEER, CH);
    const peerKey = await deriveConversationKey(b.privateJwk, fromBase64Url(a.publicKey), PEER, ME, CH);
    const session: SendSession = { key, myUserId: ME, myKeyId: a.keyId, peerKeyId: b.keyId };
    const deps: SendDeps = {
        isReady: () => true,
        isDm: () => true,
        getMode: () => mode,
        getSession: async () => session,
        fallbackText: () => DEFAULT_FALLBACK_TEXT
    };
    return { deps, peerKey, session };
}

const outgoing = (content: string, extra: Partial<{ hasAttachments: boolean; hasStickers: boolean; }> = {}) => ({
    channelId: CH, content, hasAttachments: false, hasStickers: false, ...extra
});

function assertCancel(d: Decision) {
    assert.equal(d.action, "cancel", `expected cancel, got ${JSON.stringify(d)}`);
}

test("modeForState maps every state; unknown states are blocked, never off", () => {
    assert.deepEqual(modeForState("KEYED"), { mode: "encrypt" });
    assert.deepEqual(modeForState("VERIFIED"), { mode: "encrypt" });
    assert.equal(modeForState("KEY_CHANGED").mode, "blocked");
    assert.equal(modeForState("PENDING").mode, "blocked");
    assert.deepEqual(modeForState("OFF"), { mode: "off" });
    assert.deepEqual(modeForState("OFFERED"), { mode: "off" });
    assert.deepEqual(modeForState(undefined), { mode: "off" });
    assert.equal(modeForState("SOMETHING_NEW" as never).mode, "blocked");
});

test("send: encryption off passes the message untouched", async () => {
    const { deps } = await fixture({ mode: "off" });
    assert.deepEqual(await encryptOutgoing(deps, outgoing("hello")), { action: "pass" });
});

test("send: encrypting channel replaces content, the peer can decrypt, plaintext is absent", async () => {
    const { deps, peerKey } = await fixture();
    const secret = "the launch code is 12345 🔒";
    const d = await encryptOutgoing(deps, outgoing(secret));
    assert.equal(d.action, "replace");
    if (d.action !== "replace") return;
    assert.ok(!d.content.includes("launch"), "plaintext leaked into wire content");
    const blob = parseMessageContent(d.content);
    assert.ok(blob);
    assert.equal(await openMessage({ key: peerKey, blob, channelId: CH, senderUserId: ME }), secret);
});

test("send: KEY_CHANGED and PENDING cancel", async () => {
    for (const state of ["KEY_CHANGED", "PENDING"] as const) {
        const { deps } = await fixture(modeForState(state));
        assertCancel(await encryptOutgoing(deps, outgoing("hi")));
    }
});

test("FAIL CLOSED: any dependency failure in an encrypting channel cancels, never passes", async () => {
    const failures: Array<[string, (d: SendDeps) => SendDeps]> = [
        ["getSession rejects", d => ({ ...d, getSession: async () => { throw new Error("no key"); } })],
        ["getSession throws synchronously", d => ({ ...d, getSession: () => { throw new Error("no key"); } })],
        ["fallbackText throws", d => ({ ...d, fallbackText: () => { throw new Error("settings"); } })],
        ["getMode throws", d => ({ ...d, getMode: () => { throw new Error("store"); } })],
        ["isReady throws", d => ({ ...d, isReady: () => { throw new Error("state"); } })],
        ["session has a broken key id", d => ({
            ...d,
            getSession: async () => ({ ...(await d.getSession(CH)), myKeyId: "not-a-key-id" })
        })],
        ["session key is not a CryptoKey", d => ({
            ...d,
            getSession: async () => ({ ...(await d.getSession(CH)), key: {} as CryptoKey })
        })]
    ];
    for (const [name, inject] of failures) {
        const { deps } = await fixture();
        const d = await encryptOutgoing(inject(deps), outgoing("secret"));
        assert.equal(d.action, "cancel", `${name}: got ${d.action}`);
        // and the same for edits of an encrypted message
        const e = await encryptEdit(inject(deps), { channelId: CH, content: "secret", originalContent: await encryptedSample(deps) });
        assert.equal(e.action, "cancel", `${name} (edit): got ${e.action}`);
    }
});

async function encryptedSample(deps: SendDeps): Promise<string> {
    const d = await encryptOutgoing(deps, outgoing("original"));
    assert.equal(d.action, "replace");
    return d.action === "replace" ? d.content : "";
}

test("FAIL CLOSED: stores not loaded blocks DM sends and edits, but not other channels", async () => {
    const { deps } = await fixture({ mode: "off" });
    const notReadyDm = { ...deps, isReady: () => false, isDm: () => true };
    assertCancel(await encryptOutgoing(notReadyDm, outgoing("hi")));
    assertCancel(await encryptEdit(notReadyDm, { channelId: CH, content: "hi", originalContent: "x" }));

    const notReadyServer = { ...deps, isReady: () => false, isDm: () => false };
    assert.equal((await encryptOutgoing(notReadyServer, outgoing("hi"))).action, "pass");
});

test("send: too-long message is cancelled with a length reason", async () => {
    const { deps } = await fixture();
    const max = maxPlaintextBytes(DEFAULT_FALLBACK_TEXT);
    assert.equal((await encryptOutgoing(deps, outgoing("x".repeat(max)))).action, "replace");
    const d = await encryptOutgoing(deps, outgoing("x".repeat(max + 10)));
    assertCancel(d);
    if (d.action === "cancel") assert.match(d.reason, /too long/i);
});

test("send: attachments and stickers are blocked when encrypting", async () => {
    const { deps } = await fixture();
    assertCancel(await encryptOutgoing(deps, outgoing("hi", { hasAttachments: true })));
    assertCancel(await encryptOutgoing(deps, outgoing("hi", { hasStickers: true })));
    // but fine when encryption is off
    const off = await fixture({ mode: "off" });
    assert.equal((await encryptOutgoing(off.deps, outgoing("hi", { hasAttachments: true }))).action, "pass");
});

test("send: cancel reasons never contain the plaintext", async () => {
    const { deps } = await fixture();
    const secret = "TOP-SECRET-PLAINTEXT";
    const broken = { ...deps, getSession: async () => { throw new Error(`boom ${secret}`); } };
    const d = await encryptOutgoing(broken, outgoing(secret));
    assertCancel(d);
    if (d.action === "cancel") assert.ok(!d.reason.includes(secret));
});

test("edit: editing an encrypted message re-encrypts it", async () => {
    const { deps, peerKey } = await fixture();
    const original = await encryptedSample(deps);
    const d = await encryptEdit(deps, { channelId: CH, content: "edited text", originalContent: original });
    assert.equal(d.action, "replace");
    if (d.action !== "replace") return;
    assert.ok(!d.content.includes("edited text"));
    const blob = parseMessageContent(d.content);
    assert.ok(blob);
    assert.equal(await openMessage({ key: peerKey, blob, channelId: CH, senderUserId: ME }), "edited text");
});

test("edit: unknown original in an encrypting channel cancels", async () => {
    const { deps } = await fixture();
    assertCancel(await encryptEdit(deps, { channelId: CH, content: "x", originalContent: undefined }));
});

test("edit: old plain-text message in an encrypting channel passes unchanged", async () => {
    const { deps } = await fixture();
    assert.equal((await encryptEdit(deps, { channelId: CH, content: "x", originalContent: "an old plain message" })).action, "pass");
});

test("edit: encrypted message cannot be edited to plaintext while encryption is off or blocked", async () => {
    const enc = await fixture();
    const original = await encryptedSample(enc.deps);
    const off = { ...enc.deps, getMode: () => ({ mode: "off" } as SendMode) };
    assertCancel(await encryptEdit(off, { channelId: CH, content: "plain", originalContent: original }));
    const blocked = { ...enc.deps, getMode: () => modeForState("KEY_CHANGED") };
    assertCancel(await encryptEdit(blocked, { channelId: CH, content: "plain", originalContent: original }));
    // editing a plain message while off is fine
    assert.equal((await encryptEdit(off, { channelId: CH, content: "plain", originalContent: "plain old" })).action, "pass");
});

test("plain prefix: sends the rest unencrypted after confirmation, only in an encrypting channel", async () => {
    const { deps } = await fixture();
    let asked = 0;
    const withPlain = { ...deps, plainPrefix: () => "!plain ", confirmPlain: async () => { asked++; return true; } };

    const d = await encryptOutgoing(withPlain, outgoing("!plain hello in the clear"));
    assert.deepEqual(d, { action: "replace", content: "hello in the clear" });
    assert.equal(asked, 1);

    // normal messages still get encrypted
    assert.equal((await encryptOutgoing(withPlain, outgoing("secret"))).action, "replace");
    const enc = await encryptOutgoing(withPlain, outgoing("secret"));
    assert.ok(enc.action === "replace" && enc.content.includes("DC1:"));
    // prefix not at the start is just text and gets encrypted
    const mid = await encryptOutgoing(withPlain, outgoing("say !plain hi"));
    assert.ok(mid.action === "replace" && mid.content.includes("DC1:"));
});

test("plain prefix: declined confirmation, empty body, and missing confirm all cancel (never leak)", async () => {
    const { deps } = await fixture();
    const base = { ...deps, plainPrefix: () => "!plain " };
    assertCancel(await encryptOutgoing({ ...base, confirmPlain: async () => false }, outgoing("!plain secret")));
    assertCancel(await encryptOutgoing({ ...base, confirmPlain: async () => true }, outgoing("!plain    ")));
    assertCancel(await encryptOutgoing(base, outgoing("!plain secret"))); // no confirm hook
    assertCancel(await encryptOutgoing({ ...base, confirmPlain: async () => { throw new Error("ui"); } }, outgoing("!plain secret")));
});

test("plain prefix: disabled when empty, and never bypasses a blocked channel", async () => {
    const { deps } = await fixture();
    const sealed = await encryptOutgoing({ ...deps, plainPrefix: () => "", confirmPlain: async () => true }, outgoing("!plain x"));
    assert.ok(sealed.action === "replace" && sealed.content.includes("DC1:"), "empty prefix must not match everything");

    const blocked = { ...deps, getMode: () => modeForState("KEY_CHANGED"), plainPrefix: () => "!plain ", confirmPlain: async () => true };
    assertCancel(await encryptOutgoing(blocked, outgoing("!plain x")));
});

test("plain prefix: attachments with a plain message are allowed (explicit choice)", async () => {
    const { deps } = await fixture();
    const withPlain = { ...deps, plainPrefix: () => "!plain ", confirmPlain: async () => true };
    assert.deepEqual(
        await encryptOutgoing(withPlain, outgoing("!plain look", { hasAttachments: true })),
        { action: "replace", content: "look" }
    );
});

test("message limit: a 4000 limit allows what 2000 rejects", async () => {
    const { deps } = await fixture();
    const big = "x".repeat(maxPlaintextBytes(DEFAULT_FALLBACK_TEXT) + 500);
    assertCancel(await encryptOutgoing({ ...deps, messageLimit: () => 2000 }, outgoing(big)));
    assert.equal((await encryptOutgoing({ ...deps, messageLimit: () => 4000 }, outgoing(big))).action, "replace");
});

test("edits and the plain prefix: an encrypted message is never edited into plain text", async () => {
    const { deps } = await fixture();
    const withPlain = { ...deps, plainPrefix: () => "!plain ", confirmPlain: async () => true };
    const original = await encryptedSample(withPlain);
    const d = await encryptEdit(withPlain, { channelId: CH, content: "!plain now plaintext", originalContent: original });
    assertCancel(d);
    assert.ok(d.action === "cancel" && !d.reason.includes("now plaintext"), "cancel reason leaked the edit");
    // Without the prefix the edit is encrypted as usual.
    const ok = await encryptEdit(withPlain, { channelId: CH, content: "now fixed", originalContent: original });
    assert.ok(ok.action === "replace" && ok.content.includes("DC1:") && !ok.content.includes("now fixed"));
});

test("edits and the plain prefix: an old plain message drops the prefix and stays plain", async () => {
    const { deps } = await fixture();
    const withPlain = { ...deps, plainPrefix: () => "!plain ", confirmPlain: async () => true };
    const d = await encryptEdit(withPlain, { channelId: CH, content: "!plain fixed typo", originalContent: "old plain message" });
    assert.deepEqual(d, { action: "replace", content: "fixed typo" });
    assertCancel(await encryptEdit(withPlain, { channelId: CH, content: "!plain   ", originalContent: "old plain message" }));
    // An empty prefix setting matches nothing.
    const none = await encryptEdit({ ...deps, plainPrefix: () => "" }, { channelId: CH, content: "!plain x", originalContent: "old plain message" });
    assert.deepEqual(none, { action: "pass" });
});

// ---------------------------------------------------------------- server channels (shared secret)

async function channelFixture(mode: SendMode = { mode: "encrypt" }) {
    const { deriveChannelKey, importChannelKey } = await import("../crypto/channel");
    const { keyBytes, keyId } = await deriveChannelKey("correct horse battery staple", CH, 1000);
    const key = await importChannelKey(keyBytes);
    const session: SendSession = { kind: "channel", key, myUserId: ME, secretId: keyId };
    const deps: SendDeps = {
        isReady: () => true,
        isDm: () => false,
        getMode: () => mode,
        getSession: async () => session,
        fallbackText: () => DEFAULT_FALLBACK_TEXT
    };
    return { deps, key };
}

test("channel: a message is sealed with the channel secret and a member can open it", async () => {
    const { openChannelMessage } = await import("../crypto/channel");
    const { deps, key } = await channelFixture();
    const d = await encryptOutgoing(deps, outgoing("meet at 5 :)"));
    assert.equal(d.action, "replace");
    if (d.action !== "replace") return;
    assert.ok(!d.content.includes("meet at"), "plaintext leaked");
    const blob = parseMessageContent(d.content);
    assert.ok(blob);
    assert.equal(blob[1], 3, "channel messages use type 0x03");
    assert.equal(await openChannelMessage({ key, blob, channelId: CH, senderUserId: ME }), "meet at 5 :)");
});

test("channel: encryption off passes untouched; a missing current secret is blocked, never plaintext", async () => {
    const { modeForChannelSecrets } = await import("../discord/sendCore");
    assert.deepEqual(modeForChannelSecrets(undefined), { mode: "off" });
    assert.deepEqual(modeForChannelSecrets({ enabled: false, current: "a", keys: [] }), { mode: "off" });
    const k = { keyId: "a", secret: "s", key: "k", addedAt: 1 };
    assert.deepEqual(modeForChannelSecrets({ enabled: true, current: "a", keys: [k] }), { mode: "encrypt" });
    assert.equal(modeForChannelSecrets({ enabled: true, current: "gone", keys: [k] }).mode, "blocked");
    assert.equal(modeForChannelSecrets({ enabled: true, current: "a", keys: [] }).mode, "blocked");

    const { deps } = await channelFixture({ mode: "off" });
    assert.deepEqual(await encryptOutgoing(deps, outgoing("hi")), { action: "pass" });
});

test("channel FAIL CLOSED: any dependency failing cancels, never passes", async () => {
    const { deps } = await channelFixture();
    const broken: SendDeps[] = [
        { ...deps, getSession: async () => { throw new Error("no secret"); } },
        { ...deps, getSession: async () => ({ ...(await deps.getSession(CH)), secretId: "not-an-id" }) },
        { ...deps, getSession: async () => ({ ...(await deps.getSession(CH)), key: {} as CryptoKey }) },
        { ...deps, getMode: () => { throw new Error("store"); } }
    ];
    for (const d of broken) assertCancel(await encryptOutgoing(d, outgoing("secret")));
});

test("channel: stores not loaded blocks channels that may be encrypting, lets others through", async () => {
    const { deps } = await channelFixture({ mode: "off" });
    const notReady = { ...deps, isReady: () => false };

    // (send.ts always supplies the hint, and it answers "yes" whenever the mirror cannot be read, see the
    // mirror tests in secrets.test.ts; without any hint function a non-DM channel simply passes.)
    // hint says this channel is encrypting: block
    assertCancel(await encryptOutgoing({ ...notReady, mayBeEncrypting: () => true }, outgoing("hi")));
    // hint says it is not: pass
    assert.equal((await encryptOutgoing({ ...notReady, mayBeEncrypting: () => false }, outgoing("hi"))).action, "pass");
    // the hint itself failing is a cancel
    assertCancel(await encryptOutgoing({ ...notReady, mayBeEncrypting: () => { throw new Error("storage"); } }, outgoing("hi")));
    // edits behave the same
    assertCancel(await encryptEdit({ ...notReady, mayBeEncrypting: () => true }, { channelId: CH, content: "x", originalContent: "y" }));
    assert.equal((await encryptEdit({ ...notReady, mayBeEncrypting: () => false }, { channelId: CH, content: "x", originalContent: "y" })).action, "pass");
});

test("channel: editing an encrypted channel message re-encrypts it; attachments are blocked; !plain works", async () => {
    const { deps } = await channelFixture();
    const sealed = await encryptOutgoing(deps, outgoing("original"));
    assert.equal(sealed.action, "replace");
    const original = sealed.action === "replace" ? sealed.content : "";

    const edit = await encryptEdit(deps, { channelId: CH, content: "edited", originalContent: original });
    assert.ok(edit.action === "replace" && edit.content.includes("DC1:") && !edit.content.includes("edited"));

    assertCancel(await encryptOutgoing(deps, outgoing("hi", { hasAttachments: true })));
    const plain = await encryptOutgoing({ ...deps, plainPrefix: () => "!plain ", confirmPlain: async () => true }, outgoing("!plain hello all"));
    assert.deepEqual(plain, { action: "replace", content: "hello all" });
});
