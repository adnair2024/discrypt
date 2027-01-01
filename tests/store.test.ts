/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { generateIdentity } from "../crypto/keys";
import { type Backend, setBackend } from "../store/backend";
import { clearChannelsCache, getChannelRecord, initChannels, setChannelState } from "../store/channels";
import { clearIdentityCache, findMyKey, getIdentity, type IdentityRecord, initIdentity, resetIdentity } from "../store/identity";
import { clearPeersCache, findPeerKey, getPeer, hadVerifiedKey, initPeers, setPeerKey, setPeerVerified } from "../store/peers";

// In-memory backend that clones on the way in and out, like IndexedDB's structured clone, so a test
// cannot pass just because it shares object references with the store.
function memoryBackend() {
    const data = new Map<string, unknown>();
    const backend: Backend = {
        get: async <T>(name: string) => (data.has(name) ? structuredClone(data.get(name)) as T : undefined),
        set: async <T>(name: string, value: T) => void data.set(name, structuredClone(value))
    };
    return { backend, data };
}

let mem: ReturnType<typeof memoryBackend>;

beforeEach(() => {
    mem = memoryBackend();
    setBackend(mem.backend);
    clearIdentityCache();
    clearPeersCache();
    clearChannelsCache();
});

const PEER = "222222222222222222";

async function newKey() {
    return (await generateIdentity()).publicKey;
}

test("identity: created on first run, persisted, and reloaded unchanged", async () => {
    await initIdentity();
    const first = getIdentity().current.keyId;
    assert.ok(mem.data.has("identity"));

    clearIdentityCache();
    await initIdentity();
    assert.equal(getIdentity().current.keyId, first);
});

test("identity: reset retires the old key (still usable for old messages) and creates a new one", async () => {
    await initIdentity();
    const old = getIdentity().current;
    await resetIdentity(1234);

    const now = getIdentity();
    assert.notEqual(now.current.keyId, old.keyId);
    assert.equal(now.retired.length, 1);
    assert.equal(now.retired[0].keyId, old.keyId);
    assert.equal(now.retired[0].retiredAt, 1234);
    assert.equal(findMyKey(old.keyId)?.keyId, old.keyId);
    assert.equal(findMyKey(now.current.keyId)?.keyId, now.current.keyId);
    assert.equal(findMyKey("AAAAAAAAAAA"), undefined);

    // survives a reload
    clearIdentityCache();
    await initIdentity();
    assert.equal(getIdentity().retired.length, 1);
});

test("identity: a damaged stored identity is NOT silently replaced", async () => {
    await initIdentity();
    const stored = structuredClone(getIdentity()) as IdentityRecord;
    stored.current.keyId = "AAAAAAAAAAA"; // no longer matches the public key
    mem.data.set("identity", stored);

    clearIdentityCache();
    await assert.rejects(initIdentity(), /inconsistent/);
    assert.deepEqual((mem.data.get("identity") as IdentityRecord).current.keyId, "AAAAAAAAAAA", "stored record must be left alone");
});

test("stores: a record from a newer version is refused, not guessed at", async () => {
    mem.data.set("peers", { x: { v: 2, current: {}, previous: [] } });
    await assert.rejects(initPeers(), /Unsupported peer record version 2/);
    mem.data.set("channels", { c: { v: 9 } });
    await assert.rejects(initChannels(), /Unsupported channel record version 9/);
});

test("peers: first key is stored unverified; the same key again changes nothing", async () => {
    await initPeers();
    const k = await newKey();
    const a = await setPeerKey(PEER, k, 100);
    assert.equal(a.changed, true);
    assert.equal(getPeer(PEER)?.current.verified, false);
    assert.equal(getPeer(PEER)?.previous.length, 0);

    const b = await setPeerKey(PEER, k, 200);
    assert.equal(b.changed, false);
    assert.equal(getPeer(PEER)?.current.firstSeen, 100);
});

test("peers: a different key replaces the current one, keeps the old as previous, and CLEARS verification", async () => {
    await initPeers();
    const k1 = await newKey();
    const k2 = await newKey();
    const { keyId: id1 } = await setPeerKey(PEER, k1, 100);
    assert.equal(await setPeerVerified(PEER, id1, true, 150), true);
    assert.equal(getPeer(PEER)?.current.verified, true);

    const { keyId: id2, changed } = await setPeerKey(PEER, k2, 200);
    assert.equal(changed, true);
    const rec = getPeer(PEER)!;
    assert.equal(rec.current.keyId, id2);
    assert.equal(rec.current.verified, false, "the new key must not inherit verification");
    assert.equal(rec.current.verifiedAt, undefined);
    assert.equal(rec.previous.length, 1);
    assert.equal(rec.previous[0].keyId, id1);
    assert.equal(rec.previous[0].wasVerified, true);
    assert.equal(hadVerifiedKey(PEER), true);

    // old messages can still be decrypted: previous keys are findable
    assert.equal(findPeerKey(PEER, id1)?.publicKey, k1);
    assert.equal(findPeerKey(PEER, id2)?.publicKey, k2);
    assert.equal(findPeerKey(PEER, "AAAAAAAAAAA"), undefined);
});

test("peers: verifying only ever applies to the key that was actually shown", async () => {
    await initPeers();
    const { keyId: id1 } = await setPeerKey(PEER, await newKey(), 100);
    const { keyId: id2 } = await setPeerKey(PEER, await newKey(), 200); // key changed while the user compared id1

    assert.equal(await setPeerVerified(PEER, id1, true), false, "stale comparison must not verify anything");
    assert.equal(getPeer(PEER)?.current.verified, false);

    assert.equal(await setPeerVerified(PEER, id2, true, 300), true);
    assert.equal(getPeer(PEER)?.current.verifiedAt, 300);
    assert.equal(await setPeerVerified(PEER, id2, false), true);
    assert.equal(getPeer(PEER)?.current.verified, false);
    assert.equal(getPeer(PEER)?.current.verifiedAt, undefined);

    assert.equal(await setPeerVerified("999", id2, true), false, "unknown peer");
});

test("peers: switching back to an earlier key does not list it twice and stays unverified", async () => {
    await initPeers();
    const k1 = await newKey();
    const { keyId: id1 } = await setPeerKey(PEER, k1, 100);
    await setPeerVerified(PEER, id1, true, 150);
    const { keyId: id2 } = await setPeerKey(PEER, await newKey(), 200);

    const back = await setPeerKey(PEER, k1, 300);
    assert.equal(back.changed, true);
    const rec = getPeer(PEER)!;
    assert.equal(rec.current.keyId, id1);
    assert.equal(rec.current.verified, false, "a key that comes back must be verified again");
    assert.deepEqual(rec.previous.map(k => k.keyId), [id2], "the current key must not also be a previous key");
    assert.equal(findPeerKey(PEER, id2)?.keyId, id2, "the key in between stays readable");
});

test("peers: hadVerifiedKey is false when no earlier key was verified", async () => {
    await initPeers();
    await setPeerKey(PEER, await newKey());
    await setPeerKey(PEER, await newKey());
    assert.equal(hadVerifiedKey(PEER), false);
    assert.equal(hadVerifiedKey("nobody"), false);
});

test("peers: invalid public keys are rejected and nothing is stored", async () => {
    await initPeers();
    await assert.rejects(setPeerKey(PEER, "AAAA")); // wrong length
    await assert.rejects(setPeerKey(PEER, "not base64!!")); // bad encoding
    assert.equal(getPeer(PEER), undefined);
    assert.equal(mem.data.has("peers"), false);
});

test("peers: state survives a reload", async () => {
    await initPeers();
    const { keyId } = await setPeerKey(PEER, await newKey(), 100);
    await setPeerVerified(PEER, keyId, true, 150);
    clearPeersCache();
    await initPeers();
    assert.equal(getPeer(PEER)?.current.verified, true);
});

test("channels: lastAnnouncementTs is kept across state changes unless replaced", async () => {
    await initChannels();
    await setChannelState("c1", PEER, "OFFERED", { lastAnnouncementTs: 500, now: 1 });
    assert.equal(getChannelRecord("c1")?.lastAnnouncementTs, 500);

    await setChannelState("c1", PEER, "KEYED", { now: 2 });
    assert.equal(getChannelRecord("c1")?.state, "KEYED");
    assert.equal(getChannelRecord("c1")?.lastAnnouncementTs, 500, "dedupe marker must survive user actions");

    await setChannelState("c1", PEER, "KEY_CHANGED", { lastAnnouncementTs: 900 });
    assert.equal(getChannelRecord("c1")?.lastAnnouncementTs, 900);

    clearChannelsCache();
    await initChannels();
    assert.equal(getChannelRecord("c1")?.lastAnnouncementTs, 900);
    assert.equal(getChannelRecord("other"), undefined);
});
