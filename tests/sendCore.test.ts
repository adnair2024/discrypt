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
