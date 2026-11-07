/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { bytesEqual, fromBase64Url, toBase64Url } from "../crypto/encoding";
import { DiscryptError, UnsupportedVersionError } from "../crypto/errors";
import {
    decodeAnnouncement, decodeMessageBlob, DEFAULT_FALLBACK_TEXT, encodeAnnouncement, encodeMessageBlob, formatAnnouncementContent,
    formatMessageContent, MESSAGE_OVERHEAD,
normalizeFallbackText, parseAnnouncementContent, parseMessageContent } from "../crypto/wire";

function sampleBlob(ctLen = 20) {
    return encodeMessageBlob({
        senderKeyId: new Uint8Array(8).fill(1),
        recipientKeyId: new Uint8Array(8).fill(2),
        iv: new Uint8Array(12).fill(3),
        ciphertext: new Uint8Array(16 + ctLen).fill(4)
    });
}

test("base64url: round trip, no padding, URL alphabet", () => {
    for (let n = 0; n < 40; n++) {
        const bytes = crypto.getRandomValues(new Uint8Array(n));
        const s = toBase64Url(bytes);
        assert.match(s, /^[A-Za-z0-9_-]*$/);
        assert.ok(bytesEqual(fromBase64Url(s), bytes));
    }
    assert.equal(toBase64Url(Uint8Array.of(0xfb, 0xff)), "-_8");
});

test("base64url: rejects bad alphabet, padding, impossible length, non-canonical", () => {
    for (const bad of ["a+b/", "ab==", "A", "AAAAA", "AB", "!!!!", "ab cd"]) {
        assert.throws(() => fromBase64Url(bad), { code: "MALFORMED" }, bad);
    }
});

test("wire: message blob round trip and layout", () => {
    const blob = sampleBlob();
    assert.equal(blob[0], 0x01);
    assert.equal(blob[1], 0x01);
    assert.equal(blob.length, MESSAGE_OVERHEAD + 20);
    const d = decodeMessageBlob(blob);
    assert.ok(bytesEqual(d.senderKeyId, new Uint8Array(8).fill(1)));
    assert.ok(bytesEqual(d.recipientKeyId, new Uint8Array(8).fill(2)));
    assert.ok(bytesEqual(d.iv, new Uint8Array(12).fill(3)));
    assert.equal(d.ciphertext.length, 36);
});

test("wire parse: valid message content", () => {
    const blob = sampleBlob();
    const content = formatMessageContent(DEFAULT_FALLBACK_TEXT, blob);
    assert.equal(content.split("\n")[0], "-# 🔒 Encrypted with Discrypt");
    assert.ok(content.endsWith("||"));
    const parsed = parseMessageContent(content);
    assert.ok(parsed && bytesEqual(parsed, blob));
});

test("wire parse: accepts spoiler-only content and surrounding whitespace", () => {
    const blob = sampleBlob();
    const spoiler = `||DC1:${toBase64Url(blob)}||`;
    assert.ok(parseMessageContent(spoiler));
    assert.ok(parseMessageContent(`\n  ${formatMessageContent("custom text", blob)}  \n`));
});

test("wire parse: truncated blob decodes to a MALFORMED error, not a crash", () => {
    const blob = sampleBlob();
    const truncated = blob.slice(0, 20);
    const content = formatMessageContent(DEFAULT_FALLBACK_TEXT, truncated);
    const parsed = parseMessageContent(content);
    assert.ok(parsed);
    assert.throws(() => decodeMessageBlob(parsed), (e: unknown) => e instanceof DiscryptError && e.code === "MALFORMED");
    assert.throws(() => decodeMessageBlob(new Uint8Array(0)), { code: "MALFORMED" });
});

test("wire parse: bad base64 is treated as a normal message (null)", () => {
    for (const body of ["!!!!", "ab=", "A", "AAAAA"]) {
        assert.equal(parseMessageContent(`||DC1:${body}||`), null, body);
    }
    assert.equal(parseMessageContent("||DC1:||"), null);
});

test("wire parse: marker inside a code block or other text is ignored", () => {
    const blob = sampleBlob();
    const b64 = toBase64Url(blob);
    assert.equal(parseMessageContent("```\n||DC1:" + b64 + "||\n```"), null);
    assert.equal(parseMessageContent("`||DC1:" + b64 + "||`"), null);
    assert.equal(parseMessageContent("hey look: ||DC1:" + b64 + "||"), null);
    assert.equal(parseMessageContent("||DC1:" + b64 + "|| and more"), null);
    assert.equal(parseMessageContent("just a normal message"), null);
    assert.equal(parseMessageContent(""), null);
});

test("wire parse: spoiler is not mistaken for an announcement and vice versa", () => {
    const blob = sampleBlob();
    assert.equal(parseAnnouncementContent(formatMessageContent("x", blob)), null);
    const ann = formatAnnouncementContent(encodeAnnouncement({ publicKey: new Uint8Array(32), isReply: false }));
    assert.equal(parseMessageContent(ann), null);
});

test("wire: unknown version is reported as unsupported, never parsed", () => {
    const blob = sampleBlob();
    blob[0] = 0x07;
    assert.throws(() => decodeMessageBlob(blob), (e: unknown) => e instanceof UnsupportedVersionError && e.version === 7);
    // Even a 1-byte blob with an unknown version is "unsupported", not "malformed".
    assert.throws(() => decodeMessageBlob(Uint8Array.of(9)), UnsupportedVersionError);
    const ann = encodeAnnouncement({ publicKey: new Uint8Array(32), isReply: false });
    ann[0] = 9;
    assert.throws(() => decodeAnnouncement(ann), UnsupportedVersionError);
});

test("wire: wrong type byte is malformed", () => {
    const blob = sampleBlob();
    blob[1] = 0x02;
    assert.throws(() => decodeMessageBlob(blob), { code: "MALFORMED" });
});

test("announcement: round trip with reply flag", () => {
    const pub = crypto.getRandomValues(new Uint8Array(32));
    for (const isReply of [false, true]) {
        const bytes = encodeAnnouncement({ publicKey: pub, isReply });
        assert.equal(bytes.length, 35);
        const content = formatAnnouncementContent(bytes);
        assert.match(content, /^-# 🔑 Discrypt key exchange — install Discrypt to chat encrypted\n\|\|DCK1:[A-Za-z0-9_-]+\|\|$/);
        const parsed = parseAnnouncementContent(content);
        assert.ok(parsed);
        const d = decodeAnnouncement(parsed);
        assert.equal(d.isReply, isReply);
        assert.ok(bytesEqual(d.publicKey, pub));
    }
    assert.throws(() => encodeAnnouncement({ publicKey: new Uint8Array(31), isReply: false }));
    assert.throws(() => decodeAnnouncement(new Uint8Array(10).fill(1)), { code: "MALFORMED" });
});

test("fallback text is normalised to a single line", () => {
    assert.equal(normalizeFallbackText("a\nb\r\n  c"), "a b c");
    assert.equal(normalizeFallbackText("   "), DEFAULT_FALLBACK_TEXT);
    const content = formatMessageContent("line1\n||DC1:evil||", sampleBlob());
    // Injected newline cannot add a second line before the spoiler.
    assert.equal(content.split("\n").length, 2);
});
