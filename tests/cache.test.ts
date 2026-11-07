/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { decryptedCache,LruCache, notifyKeysChanged, onKeysChanged } from "../discord/cache";

test("LRU evicts the least recently used entry", () => {
    const c = new LruCache<number>(2);
    c.set("a", 1);
    c.set("b", 2);
    assert.equal(c.get("a"), 1); // a is now most recent
    c.set("c", 3); // evicts b
    assert.equal(c.get("b"), undefined);
    assert.equal(c.get("a"), 1);
    assert.equal(c.get("c"), 3);
    assert.equal(c.size, 2);
    c.clear();
    assert.equal(c.size, 0);
});

test("LRU overwriting a key does not grow the cache", () => {
    const c = new LruCache<number>(2);
    c.set("a", 1);
    c.set("a", 2);
    assert.equal(c.size, 1);
    assert.equal(c.get("a"), 2);
});

test("notifyKeysChanged clears the decrypted cache and calls subscribers, even if one throws", () => {
    decryptedCache.set("m:1", { text: "secret", verified: false });
    let calls = 0;
    const off1 = onKeysChanged(() => { throw new Error("bad subscriber"); });
    const off2 = onKeysChanged(() => { calls++; });
    notifyKeysChanged();
    assert.equal(calls, 1);
    assert.equal(decryptedCache.get("m:1"), undefined);
    off1();
    off2();
    notifyKeysChanged();
    assert.equal(calls, 1);
});
