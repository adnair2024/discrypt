/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { fromBase64Url } from "../crypto/encoding";
import { DiscryptError, UnsupportedVersionError } from "../crypto/errors";
import { ConversationKeyCache, deriveConversationKey } from "../crypto/kdf";
import { generateIdentity, verifyIdentity } from "../crypto/keys";
import { openMessage, sealMessage } from "../crypto/message";
import { DEFAULT_FALLBACK_TEXT, formatMessageContent,maxPlaintextBytes } from "../crypto/wire";

const ALICE = "111111111111111111";
const BOB = "222222222222222222";
const CHANNEL = "333333333333333333";

async function setup() {
    const a = await generateIdentity();
    const b = await generateIdentity();
    const keyA = await deriveConversationKey(a.privateJwk, fromBase64Url(b.publicKey), ALICE, BOB, CHANNEL);
    const keyB = await deriveConversationKey(b.privateJwk, fromBase64Url(a.publicKey), BOB, ALICE, CHANNEL);
    return { a, b, keyA, keyB };
}

async function sealFromAlice(s: Awaited<ReturnType<typeof setup>>, plaintext: string) {
    return sealMessage({
        key: s.keyA, plaintext, channelId: CHANNEL, senderUserId: ALICE,
        senderKeyId: s.a.keyId, recipientKeyId: s.b.keyId
    });
}

test("identity: generated key is self-consistent", async () => {
    const id = await generateIdentity();
    assert.equal(fromBase64Url(id.publicKey).length, 32);
    assert.equal(fromBase64Url(id.keyId).length, 8);
    assert.equal(await verifyIdentity(id), true);
    assert.equal(await verifyIdentity({ ...id, keyId: "AAAAAAAAAAA" }), false);
});

test("round trip: empty, ASCII, emoji/multi-byte, max length", async () => {
    const s = await setup();
    const max = maxPlaintextBytes(DEFAULT_FALLBACK_TEXT);
    const cases = ["", "hello world", "héllo wörld 日本語 🔒🔑👩‍💻", "x".repeat(max)];
    for (const text of cases) {
        const blob = await sealFromAlice(s, text);
        const out = await openMessage({ key: s.keyB, blob, channelId: CHANNEL, senderUserId: ALICE });
        assert.equal(out, text);
    }
});

test("both parties derive the same conversation key", async () => {
    const s = await setup();
    // Keys are non-extractable, so prove equality functionally in both directions.
    const blob = await sealFromAlice(s, "from alice");
    assert.equal(await openMessage({ key: s.keyB, blob, channelId: CHANNEL, senderUserId: ALICE }), "from alice");
    const blob2 = await sealMessage({
        key: s.keyB, plaintext: "from bob", channelId: CHANNEL, senderUserId: BOB,
        senderKeyId: s.b.keyId, recipientKeyId: s.a.keyId
    });
    assert.equal(await openMessage({ key: s.keyA, blob: blob2, channelId: CHANNEL, senderUserId: BOB }), "from bob");
});

test("derived keys are non-extractable", async () => {
    const s = await setup();
    assert.equal(s.keyA.extractable, false);
    await assert.rejects(crypto.subtle.exportKey("raw", s.keyA));
});

test("sender can decrypt their own message", async () => {
    const s = await setup();
    const blob = await sealFromAlice(s, "note to self");
    assert.equal(await openMessage({ key: s.keyA, blob, channelId: CHANNEL, senderUserId: ALICE }), "note to self");
});

test("different channel produces a different key (HKDF info binding)", async () => {
    const s = await setup();
    const other = await deriveConversationKey(s.a.privateJwk, fromBase64Url(s.b.publicKey), ALICE, BOB, "444444444444444444");
    const blob = await sealFromAlice(s, "secret");
    await assert.rejects(openMessage({ key: other, blob, channelId: CHANNEL, senderUserId: ALICE }), { code: "AUTH_FAILED" });
});

test("wrong channelId in AAD fails", async () => {
    const s = await setup();
    const blob = await sealFromAlice(s, "secret");
    await assert.rejects(
        openMessage({ key: s.keyB, blob, channelId: "999999999999999999", senderUserId: ALICE }),
        { code: "AUTH_FAILED" }
    );
});

test("wrong senderUserId in AAD fails", async () => {
    const s = await setup();
    const blob = await sealFromAlice(s, "secret");
    await assert.rejects(
        openMessage({ key: s.keyB, blob, channelId: CHANNEL, senderUserId: BOB }),
        { code: "AUTH_FAILED" }
    );
});

test("flipping any single byte of the blob makes decrypt fail", async () => {
    const s = await setup();
    const blob = await sealFromAlice(s, "tamper me");
    for (let i = 0; i < blob.length; i++) {
        const bad = blob.slice();
        bad[i] ^= 0x01;
        await assert.rejects(
            openMessage({ key: s.keyB, blob: bad, channelId: CHANNEL, senderUserId: ALICE }),
            (e: unknown) => e instanceof DiscryptError,
            `byte ${i} flip was accepted`
        );
    }
});

test("unknown version byte gives a specific unsupported error", async () => {
    const s = await setup();
    const blob = await sealFromAlice(s, "hi");
    blob[0] = 0x02;
    await assert.rejects(
        openMessage({ key: s.keyB, blob, channelId: CHANNEL, senderUserId: ALICE }),
        (e: unknown) => e instanceof UnsupportedVersionError && e.code === "UNSUPPORTED_VERSION" && e.version === 2
    );
});

test("unrelated peer key cannot decrypt", async () => {
    const s = await setup();
    const eve = await generateIdentity();
    const eveKey = await deriveConversationKey(eve.privateJwk, fromBase64Url(s.a.publicKey), "555", ALICE, CHANNEL);
    const blob = await sealFromAlice(s, "private");
    await assert.rejects(openMessage({ key: eveKey, blob, channelId: CHANNEL, senderUserId: ALICE }), { code: "AUTH_FAILED" });
});

test("low-order peer public key is rejected", async () => {
    const a = await generateIdentity();
    const zero = new Uint8Array(32); // u = 0 is a low-order point, DH output is all zeros
    await assert.rejects(deriveConversationKey(a.privateJwk, zero, ALICE, BOB, CHANNEL));
});

test("too-long plaintext is rejected before encryption", async () => {
    const s = await setup();
    const max = maxPlaintextBytes(DEFAULT_FALLBACK_TEXT);
    await assert.rejects(
        sealMessage({
            key: s.keyA, plaintext: "x".repeat(max + 3), channelId: CHANNEL, senderUserId: ALICE,
            senderKeyId: s.a.keyId, recipientKeyId: s.b.keyId, fallbackText: DEFAULT_FALLBACK_TEXT
        }),
        { code: "TOO_LONG" }
    );
});

test("max-plaintext calculation fits under 2000 chars with the default fallback line", async () => {
    const s = await setup();
    const max = maxPlaintextBytes(DEFAULT_FALLBACK_TEXT);
    assert.ok(max > 1300 && max < 1500, `unexpected max ${max}`);
    const blob = await sealMessage({
        key: s.keyA, plaintext: "x".repeat(max), channelId: CHANNEL, senderUserId: ALICE,
        senderKeyId: s.a.keyId, recipientKeyId: s.b.keyId, fallbackText: DEFAULT_FALLBACK_TEXT
    });
    assert.ok(formatMessageContent(DEFAULT_FALLBACK_TEXT, blob).length <= 2000);
    // And a bit more would not fit.
    const over = await sealMessage({
        key: s.keyA, plaintext: "x".repeat(max + 3), channelId: CHANNEL, senderUserId: ALICE,
        senderKeyId: s.a.keyId, recipientKeyId: s.b.keyId
    });
    assert.ok(formatMessageContent(DEFAULT_FALLBACK_TEXT, over).length > 2000);
});

test("max-plaintext counts multi-byte fallback text and respects a custom limit", async () => {
    assert.ok(maxPlaintextBytes("a very long fallback ".repeat(10)) < maxPlaintextBytes("x"));
    assert.equal(maxPlaintextBytes("x", 20), 0);
    assert.ok(maxPlaintextBytes(DEFAULT_FALLBACK_TEXT, 4000) > maxPlaintextBytes(DEFAULT_FALLBACK_TEXT, 2000));
});

test("ConversationKeyCache derives once per (myKeyId, peerKeyId, channelId) and drops failures", async () => {
    const cache = new ConversationKeyCache();
    const s = await setup();
    let calls = 0;
    const derive = async () => { calls++; return s.keyA; };
    await cache.get("m", "p", "c", derive);
    await cache.get("m", "p", "c", derive);
    assert.equal(calls, 1);
    await cache.get("m", "p", "other", derive);
    assert.equal(calls, 2);

    await assert.rejects(cache.get("m", "p", "bad", async () => { throw new Error("boom"); }));
    await new Promise(r => setTimeout(r, 0));
    await cache.get("m", "p", "bad", derive);
    assert.equal(calls, 3);
    cache.clear();
    await cache.get("m", "p", "c", derive);
    assert.equal(calls, 4);
});
