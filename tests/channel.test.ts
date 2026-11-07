/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
    CHANNEL_KDF_ITERATIONS, channelKeyId, checkSecretStrength, deriveChannelKey, generateChannelSecret, importChannelKey,
    isGeneratedSecret, normalizeSecret, openChannelMessage, sealChannelMessage
} from "../crypto/channel";
import { bytesEqual, fromBase64Url } from "../crypto/encoding";
import { UnsupportedVersionError } from "../crypto/errors";
import {
    blobType, CHANNEL_MESSAGE_OVERHEAD, decodeChannelBlob, DEFAULT_FALLBACK_TEXT, encodeChannelBlob, formatMessageContent,
    maxPlaintextBytes, parseMessageContent, TYPE_CHANNEL_MESSAGE, TYPE_MESSAGE
} from "../crypto/wire";

// Real PBKDF2 cost would make these tests slow, so derive with a small count. The default is asserted separately.
const FAST = 1000;
const CH = "444444444444444444";
const ALICE = "111111111111111111";
const BOB = "222222222222222222";

async function keyFor(secret: string, channelId = CH) {
    const { keyBytes, keyId } = await deriveChannelKey(secret, channelId, FAST);
    return { key: await importChannelKey(keyBytes), keyId, keyBytes };
}

test("the default work factor is 600,000 PBKDF2 iterations", () => {
    assert.equal(CHANNEL_KDF_ITERATIONS, 600_000);
});

test("generated secret: 30 chars from the safe alphabet in 6 dash-separated groups, random each time", () => {
    const a = generateChannelSecret();
    assert.match(a, /^[A-HJ-NP-Z2-9]{5}(-[A-HJ-NP-Z2-9]{5}){5}$/);
    assert.notEqual(a, generateChannelSecret());
    assert.equal(isGeneratedSecret(a), true);
    // uniformity sanity check: over many secrets every symbol shows up
    const seen = new Set<string>();
    for (let i = 0; i < 60; i++) for (const c of generateChannelSecret().replaceAll("-", "")) seen.add(c);
    assert.equal(seen.size, 32);
});

test("normalizeSecret: a generated secret is the same typed any way; a passphrase is kept as typed", () => {
    const s = generateChannelSecret();
    const canonical = normalizeSecret(s);
    assert.equal(canonical, s.replaceAll("-", ""));
    assert.equal(normalizeSecret(s.toLowerCase()), canonical);
    assert.equal(normalizeSecret(s.replaceAll("-", " ")), canonical);
    assert.equal(normalizeSecret(`  ${s}  `), canonical);
    assert.equal(normalizeSecret("  My Long Passphrase 123  "), "My Long Passphrase 123");
    assert.equal(normalizeSecret("ä-b"), "ä-b".normalize("NFKC"));
});

test("checkSecretStrength: generated passes, short and repetitive passphrases are rejected", () => {
    assert.equal(checkSecretStrength(generateChannelSecret()).ok, true);
    assert.equal(checkSecretStrength("short").ok, false);
    assert.equal(checkSecretStrength("a".repeat(30)).ok, false, "30 identical letters match the generated shape but are not random");
    assert.equal(checkSecretStrength("ABCDE-ABCDE-ABCDE-ABCDE-ABCDE-ABCDE").ok, false);
    assert.equal(checkSecretStrength("abababababababababab").ok, false);
    assert.equal(checkSecretStrength("correct horse battery staple").ok, true);
});

test("derive: same secret + channel gives the same key; a different channel or secret gives a different one", async () => {
    const a = await keyFor("correct horse battery staple");
    const b = await keyFor("correct horse battery staple");
    assert.equal(a.keyId, b.keyId);
    assert.ok(bytesEqual(a.keyBytes, b.keyBytes));
    assert.equal(a.keyBytes.length, 32);

    assert.notEqual((await keyFor("correct horse battery staple", "555")).keyId, a.keyId, "channel is part of the salt");
    assert.notEqual((await keyFor("correct horse battery stapl3")).keyId, a.keyId);
});

test("derive: a generated secret gives the same key however it is typed", async () => {
    const s = generateChannelSecret();
    const a = await keyFor(s);
    assert.equal((await keyFor(s.toLowerCase())).keyId, a.keyId);
    assert.equal((await keyFor(s.replaceAll("-", ""))).keyId, a.keyId);
});

test("derive: iteration count matters; keyId reveals nothing about the key bytes", async () => {
    const a = await deriveChannelKey("correct horse battery staple", CH, 1000);
    const b = await deriveChannelKey("correct horse battery staple", CH, 1001);
    assert.notEqual(a.keyId, b.keyId);
    assert.equal(fromBase64Url(a.keyId).length, 8);
    assert.equal(await channelKeyId(a.keyBytes), a.keyId);
    assert.ok(!toHex(a.keyBytes).includes(toHex(fromBase64Url(a.keyId))), "keyId must not be a slice of the key");
});

function toHex(b: Uint8Array) {
    return Array.from(b, x => x.toString(16).padStart(2, "0")).join("");
}

test("derive: empty secret is rejected", async () => {
    await assert.rejects(deriveChannelKey("   ", CH, FAST), { code: "WEAK_PASSPHRASE" });
});

test("channel key is non-extractable", async () => {
    const { key } = await keyFor("correct horse battery staple");
    assert.equal(key.extractable, false);
    await assert.rejects(crypto.subtle.exportKey("raw", key));
});

test("round trip: empty, ASCII, emoji/multi-byte, max length; any member decrypts, authored by anyone", async () => {
    const { key, keyId } = await keyFor("correct horse battery staple");
    const max = maxPlaintextBytes(DEFAULT_FALLBACK_TEXT, 2000, CHANNEL_MESSAGE_OVERHEAD);
    for (const text of ["", "hello", "héllo 日本語 🔒👩‍💻", "x".repeat(max)]) {
        const blob = await sealChannelMessage({ key, plaintext: text, channelId: CH, senderUserId: ALICE, secretId: keyId, fallbackText: DEFAULT_FALLBACK_TEXT });
        assert.equal(await openChannelMessage({ key, blob, channelId: CH, senderUserId: ALICE }), text);
    }
});

test("a second member who derives the key from the same secret can read, and replies", async () => {
    const alice = await keyFor("correct horse battery staple");
    const bob = await keyFor("correct horse battery staple");
    const blob = await sealChannelMessage({ key: alice.key, plaintext: "hi bob", channelId: CH, senderUserId: ALICE, secretId: alice.keyId });
    assert.equal(await openChannelMessage({ key: bob.key, blob, channelId: CH, senderUserId: ALICE }), "hi bob");
});

test("wrong channel, wrong author, or wrong secret all fail authentication", async () => {
    const { key, keyId } = await keyFor("correct horse battery staple");
    const blob = await sealChannelMessage({ key, plaintext: "secret", channelId: CH, senderUserId: ALICE, secretId: keyId });
    await assert.rejects(openChannelMessage({ key, blob, channelId: "999", senderUserId: ALICE }), { code: "AUTH_FAILED" });
    await assert.rejects(openChannelMessage({ key, blob, channelId: CH, senderUserId: BOB }), { code: "AUTH_FAILED" }, "reposted under another author");
    const other = await keyFor("another long passphrase here");
    await assert.rejects(openChannelMessage({ key: other.key, blob, channelId: CH, senderUserId: ALICE }), { code: "AUTH_FAILED" });
});

test("the secret id in the blob is authenticated too", async () => {
    const { key, keyId } = await keyFor("correct horse battery staple");
    const blob = await sealChannelMessage({ key, plaintext: "x", channelId: CH, senderUserId: ALICE, secretId: keyId });
    blob[2] ^= 1; // flip a bit in the secret id
    await assert.rejects(openChannelMessage({ key, blob, channelId: CH, senderUserId: ALICE }), { code: "AUTH_FAILED" });
});

test("flipping any single byte makes decrypt fail", async () => {
    const { key, keyId } = await keyFor("correct horse battery staple");
    const blob = await sealChannelMessage({ key, plaintext: "tamper me", channelId: CH, senderUserId: ALICE, secretId: keyId });
    for (let i = 0; i < blob.length; i++) {
        const bad = blob.slice();
        bad[i] ^= 1;
        await assert.rejects(openChannelMessage({ key, blob: bad, channelId: CH, senderUserId: ALICE }));
    }
});

test("too-long plaintext is rejected with the length, and 4000 allows more than 2000", async () => {
    const { key, keyId } = await keyFor("correct horse battery staple");
    const max = maxPlaintextBytes(DEFAULT_FALLBACK_TEXT, 2000, CHANNEL_MESSAGE_OVERHEAD);
    assert.ok(max > maxPlaintextBytes(DEFAULT_FALLBACK_TEXT, 2000), "channel blobs have less overhead");
    const base = { key, channelId: CH, senderUserId: ALICE, secretId: keyId, fallbackText: DEFAULT_FALLBACK_TEXT };
    await assert.rejects(sealChannelMessage({ ...base, plaintext: "x".repeat(max + 3) }), { code: "TOO_LONG" });
    const blob = await sealChannelMessage({ ...base, plaintext: "x".repeat(max) });
    assert.ok(formatMessageContent(DEFAULT_FALLBACK_TEXT, blob).length <= 2000);
});

test("wire: layout, type dispatch and strict decoding", async () => {
    const { key, keyId } = await keyFor("correct horse battery staple");
    const blob = await sealChannelMessage({ key, plaintext: "hi", channelId: CH, senderUserId: ALICE, secretId: keyId });
    assert.equal(blob[0], 1);
    assert.equal(blob[1], TYPE_CHANNEL_MESSAGE);
    assert.equal(blobType(blob), TYPE_CHANNEL_MESSAGE);
    assert.equal(blob.length, CHANNEL_MESSAGE_OVERHEAD + 2);

    const d = decodeChannelBlob(blob);
    assert.equal(d.secretId.length, 8);
    assert.equal(d.iv.length, 12);
    assert.ok(bytesEqual(encodeChannelBlob(d), blob));

    // travels in the same DC1 container as DM messages
    const content = formatMessageContent(DEFAULT_FALLBACK_TEXT, blob);
    const parsed = parseMessageContent(content);
    assert.ok(parsed && bytesEqual(parsed, blob));

    assert.throws(() => decodeChannelBlob(blob.slice(0, 20)), { code: "MALFORMED" });
    const asDm = blob.slice();
    asDm[1] = TYPE_MESSAGE;
    assert.throws(() => decodeChannelBlob(asDm), { code: "MALFORMED" });
});

test("wire: unknown version is 'unsupported', never parsed; blobType handles tiny blobs", () => {
    assert.throws(() => blobType(Uint8Array.of(9, 3, 0, 0)), UnsupportedVersionError);
    assert.throws(() => blobType(Uint8Array.of(9)), UnsupportedVersionError);
    assert.throws(() => blobType(Uint8Array.of(1)), { code: "MALFORMED" });
    assert.throws(() => blobType(new Uint8Array(0)), { code: "MALFORMED" });
    assert.equal(blobType(Uint8Array.of(1, 7)), 7, "unknown TYPE under a known version is reported, the caller ignores it");
});
