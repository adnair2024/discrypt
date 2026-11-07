/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { fromBase64Url } from "../crypto/encoding";
import { generateIdentity } from "../crypto/keys";
import { computeSafetyNumber, EMOJI_TABLE, formatDigits, formatEmoji } from "../crypto/safetyNumber";

const ALICE = "111111111111111111";
const BOB = "222222222222222222";

test("emoji table: exactly 256 distinct non-empty entries", () => {
    assert.equal(EMOJI_TABLE.length, 256);
    assert.equal(new Set(EMOJI_TABLE).size, 256);
    for (const e of EMOJI_TABLE) {
        assert.ok(e.length > 0);
        assert.equal([...e].length, 1, `${e} is not a single code point`);
    }
});

test("safety numbers are identical from both sides", async () => {
    const a = await generateIdentity();
    const b = await generateIdentity();
    const pa = fromBase64Url(a.publicKey);
    const pb = fromBase64Url(b.publicKey);
    const fromA = await computeSafetyNumber({ userId: ALICE, publicKey: pa }, { userId: BOB, publicKey: pb });
    const fromB = await computeSafetyNumber({ userId: BOB, publicKey: pb }, { userId: ALICE, publicKey: pa });
    assert.deepEqual(fromA.groups, fromB.groups);
    assert.deepEqual(fromA.emoji, fromB.emoji);
    assert.equal(formatDigits(fromA), formatDigits(fromB));
    assert.equal(formatEmoji(fromA), formatEmoji(fromB));
});

test("safety number format: 6 groups of 5 digits, 8 emoji", async () => {
    const a = await generateIdentity();
    const b = await generateIdentity();
    const sn = await computeSafetyNumber(
        { userId: ALICE, publicKey: fromBase64Url(a.publicKey) },
        { userId: BOB, publicKey: fromBase64Url(b.publicKey) }
    );
    assert.equal(sn.groups.length, 6);
    for (const g of sn.groups) assert.match(g, /^\d{5}$/);
    assert.match(formatDigits(sn), /^\d{5}( \d{5}){5}$/);
    assert.equal(sn.emoji.length, 8);
    for (const e of sn.emoji) assert.ok(EMOJI_TABLE.includes(e));
});

test("safety number is deterministic and matches a fixed vector", async () => {
    const pa = new Uint8Array(32).fill(0xaa);
    const pb = new Uint8Array(32).fill(0xbb);
    const x = await computeSafetyNumber({ userId: ALICE, publicKey: pa }, { userId: BOB, publicKey: pb });
    const y = await computeSafetyNumber({ userId: ALICE, publicKey: pa }, { userId: BOB, publicKey: pb });
    assert.deepEqual(x.groups, y.groups);

    // Independent recomputation of the digest per spec.
    const enc = new TextEncoder();
    const input = new Uint8Array([
        ...enc.encode("discrypt-safety-v1"), ...enc.encode(ALICE), ...pa, ...enc.encode(BOB), ...pb
    ]);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", input));
    assert.deepEqual([...x.digest], [...digest]);
    const first = ((((digest[0] * 256 + digest[1]) * 256 + digest[2]) * 256 + digest[3]) * 256 + digest[4]) % 100000;
    assert.equal(x.groups[0], String(first).padStart(5, "0"));
    assert.equal(x.emoji[0], EMOJI_TABLE[digest[0]]);
});

test("safety number changes when either key changes", async () => {
    const a = await generateIdentity();
    const b = await generateIdentity();
    const b2 = await generateIdentity();
    const pa = fromBase64Url(a.publicKey);
    const base = await computeSafetyNumber({ userId: ALICE, publicKey: pa }, { userId: BOB, publicKey: fromBase64Url(b.publicKey) });
    const changedPeer = await computeSafetyNumber({ userId: ALICE, publicKey: pa }, { userId: BOB, publicKey: fromBase64Url(b2.publicKey) });
    const a2 = await generateIdentity();
    const changedMine = await computeSafetyNumber({ userId: ALICE, publicKey: fromBase64Url(a2.publicKey) }, { userId: BOB, publicKey: fromBase64Url(b.publicKey) });
    assert.notDeepEqual(base.groups, changedPeer.groups);
    assert.notDeepEqual(base.groups, changedMine.groups);
});

test("safety number changes when a user id changes", async () => {
    const pa = new Uint8Array(32).fill(1);
    const pb = new Uint8Array(32).fill(2);
    const x = await computeSafetyNumber({ userId: ALICE, publicKey: pa }, { userId: BOB, publicKey: pb });
    const y = await computeSafetyNumber({ userId: ALICE, publicKey: pa }, { userId: "333333333333333333", publicKey: pb });
    assert.notDeepEqual(x.groups, y.groups);
});
