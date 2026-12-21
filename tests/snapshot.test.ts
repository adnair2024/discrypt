/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { exportBackup, importBackup } from "../crypto/backup";
import { channelKeyId, deriveChannelKey } from "../crypto/channel";
import { fromBase64Url, toBase64Url } from "../crypto/encoding";
import { computeFingerprint, generateIdentity } from "../crypto/keys";
import type { IdentityRecord } from "../store/identity";
import type { PeerRecord } from "../store/peers";
import type { ChannelSecretsRecord } from "../store/secrets";
import { makeBackupData, mergeChannelSecrets, mergeIdentity, mergePeers, validateBackupData } from "../store/snapshot";

async function identityRecord(retiredCount = 0): Promise<IdentityRecord> {
    const retired: IdentityRecord["retired"] = [];
    for (let i = 0; i < retiredCount; i++) retired.push({ ...await generateIdentity(), retiredAt: 10 + i });
    return { v: 1, current: await generateIdentity(), retired };
}

async function peerRecord(verified = false, previousCount = 0): Promise<PeerRecord> {
    const cur = await generateIdentity();
    const previous: PeerRecord["previous"] = [];
    for (let i = 0; i < previousCount; i++) {
        const p = await generateIdentity();
        previous.push({ keyId: p.keyId, publicKey: p.publicKey, firstSeen: 1, replacedAt: 2, wasVerified: true });
    }
    return { v: 1, current: { keyId: cur.keyId, publicKey: cur.publicKey, firstSeen: 5, verified }, previous };
}

test("fingerprint: 8 groups of 8 hex, stable for the same key", async () => {
    const id = await generateIdentity();
    const fp = await computeFingerprint(fromBase64Url(id.publicKey));
    assert.match(fp, /^[0-9a-f]{8}( [0-9a-f]{8}){7}$/);
    assert.equal(fp, await computeFingerprint(fromBase64Url(id.publicKey)));
    assert.notEqual(fp, await computeFingerprint(fromBase64Url((await generateIdentity()).publicKey)));
});

test("backup data: full round trip through encrypt + decrypt + validate", async () => {
    const data = makeBackupData(await identityRecord(2), { "222": await peerRecord(true, 1), "333": await peerRecord() });
    const file = await exportBackup(data, "correct horse battery");
    const restored = await validateBackupData(await importBackup<unknown>(file, "correct horse battery"));
    assert.deepEqual(restored, data);
});

test("validate: rejects tampered or malformed contents", async () => {
    const good = makeBackupData(await identityRecord(1), { "222": await peerRecord(true) });
    const clone = () => structuredClone(good) as Record<string, any>;

    await assert.rejects(validateBackupData(null));
    await assert.rejects(validateBackupData({}));
    await assert.rejects(validateBackupData({ ...clone(), kind: "other" }));
    await assert.rejects(validateBackupData({ ...clone(), v: 2 }), /version/);

    const wrongKeyId = clone();
    wrongKeyId.identity.current.keyId = "AAAAAAAAAAA";
    await assert.rejects(validateBackupData(wrongKeyId), /inconsistent/);

    const noPrivate = clone();
    delete noPrivate.identity.current.privateJwk.d;
    await assert.rejects(validateBackupData(noPrivate), /private key/);

    const badPeerKey = clone();
    badPeerKey.peers["222"].current.publicKey = "AAAA";
    await assert.rejects(validateBackupData(badPeerKey), /public key/);

    const peerIdMismatch = clone();
    peerIdMismatch.peers["222"].current.keyId = "AAAAAAAAAAA";
    await assert.rejects(validateBackupData(peerIdMismatch), /does not match/);

    const badVerified = clone();
    badVerified.peers["222"].current.verified = "yes";
    await assert.rejects(validateBackupData(badVerified));

    const badRetired = clone();
    badRetired.identity.retired[0].retiredAt = "x";
    await assert.rejects(validateBackupData(badRetired));
});

test("validate: unknown extra fields are dropped, not carried into the store", async () => {
    const good = makeBackupData(await identityRecord(), { "222": await peerRecord() }) as unknown as Record<string, any>;
    good.identity.current.evil = "x";
    good.peers["222"].extra = 1;
    const out = await validateBackupData(good);
    assert.equal("evil" in out.identity.current, false);
    assert.equal("extra" in out.peers["222"], false);
});

test("mergeIdentity: keeping the current key retires the backup's key, nothing is lost", async () => {
    const local = await identityRecord(1);
    const imported = await identityRecord(2);
    const merged = mergeIdentity(local, imported, false, 999);

    assert.equal(merged.current.keyId, local.current.keyId);
    const ids = new Set(merged.retired.map(k => k.keyId));
    for (const k of [...local.retired, ...imported.retired, imported.current]) assert.ok(ids.has(k.keyId), "kept " + k.keyId);
    assert.equal(ids.has(local.current.keyId), false, "current must not also be retired");
    assert.equal(merged.retired.length, 4);
    assert.equal(merged.retired.find(k => k.keyId === imported.current.keyId)?.retiredAt, 999);
});

test("mergeIdentity: making the backup current retires the local current key", async () => {
    const local = await identityRecord(1);
    const imported = await identityRecord(1);
    const merged = mergeIdentity(local, imported, true, 999);
    assert.equal(merged.current.keyId, imported.current.keyId);
    assert.ok(merged.retired.some(k => k.keyId === local.current.keyId && k.retiredAt === 999));
    assert.equal(merged.retired.length, 3);
});

test("mergeIdentity: the same identity restored twice is unchanged (idempotent, no duplicates)", async () => {
    const local = await identityRecord(2);
    const merged = mergeIdentity(local, structuredClone(local), false);
    assert.equal(merged.current.keyId, local.current.keyId);
    assert.deepEqual(merged.retired.map(k => k.keyId).sort(), local.retired.map(k => k.keyId).sort());
});

test("mergePeers: new peers are added, local current key and verification win, old keys are kept", async () => {
    const mine = await peerRecord(true, 1);
    const theirs = await peerRecord(false, 1); // a different current key for the same user
    const fresh = await peerRecord(true);

    const merged = mergePeers({ "222": mine }, { "222": theirs, "333": fresh }, 777);
    assert.equal(merged["333"], fresh);

    const m = merged["222"];
    assert.equal(m.current.keyId, mine.current.keyId);
    assert.equal(m.current.verified, true, "local verification must not be overwritten");
    const prev = new Set(m.previous.map(k => k.keyId));
    assert.ok(prev.has(mine.previous[0].keyId));
    assert.ok(prev.has(theirs.previous[0].keyId));
    assert.ok(prev.has(theirs.current.keyId), "backup's current key stays readable as previous");
    assert.equal(prev.has(mine.current.keyId), false);
});

test("mergePeers: peers that exist only locally are untouched; same data twice is idempotent", async () => {
    const onlyLocal = await peerRecord(true, 1);
    const both = await peerRecord(false, 1);
    const merged = mergePeers({ a: onlyLocal, b: both }, { b: structuredClone(both) });
    assert.equal(merged.a, onlyLocal);
    assert.deepEqual(merged.b.current, both.current);
    assert.equal(merged.b.previous.length, both.previous.length);
});

// ---------------------------------------------------------------- channel secrets in backups


async function secretRecord(secret: string, channelId: string, enabled = true): Promise<ChannelSecretsRecord> {
    const { keyBytes, keyId } = await deriveChannelKey(secret, channelId, 1000);
    return { v: 1, enabled, current: keyId, keys: [{ keyId, secret, key: toBase64Url(keyBytes), addedAt: 5 }], updatedAt: 6 };
}

test("backup data: channel secrets round trip, and old backups without them still restore", async () => {
    const withSecrets = makeBackupData(await identityRecord(), {}, { c1: await secretRecord("correct horse battery staple", "c1") });
    const file = await exportBackup(withSecrets, "correct horse battery");
    assert.deepEqual(await validateBackupData(await importBackup<unknown>(file, "correct horse battery")), withSecrets);

    // a backup made before channel secrets existed has no such field
    const old = structuredClone(makeBackupData(await identityRecord(), {})) as unknown as Record<string, unknown>;
    delete old.channelSecrets;
    const restored = await validateBackupData(old);
    assert.deepEqual(restored.channelSecrets, {});
});

test("validate: tampered channel secrets are rejected", async () => {
    const good = makeBackupData(await identityRecord(), {}, { c1: await secretRecord("correct horse battery staple", "c1") });
    const clone = () => structuredClone(good) as Record<string, any>;

    const wrongId = clone();
    wrongId.channelSecrets.c1.keys[0].keyId = "AAAAAAAAAAA";
    wrongId.channelSecrets.c1.current = "AAAAAAAAAAA";
    await assert.rejects(validateBackupData(wrongId), /does not match/);

    const shortKey = clone();
    shortKey.channelSecrets.c1.keys[0].key = "AAAA";
    await assert.rejects(validateBackupData(shortKey), /key length/);

    const dangling = clone();
    dangling.channelSecrets.c1.current = "someOtherId";
    await assert.rejects(validateBackupData(dangling), /not among/);

    const noKeys = clone();
    noKeys.channelSecrets.c1.keys = [];
    await assert.rejects(validateBackupData(noKeys), /has no secrets/);

    const badFlag = clone();
    badFlag.channelSecrets.c1.enabled = "yes";
    await assert.rejects(validateBackupData(badFlag));
    await assert.rejects(validateBackupData({ ...clone(), channelSecrets: [] }));
    assert.equal(await channelKeyId(new Uint8Array(32)) !== "", true);
});

test("mergeChannelSecrets: local current and on/off win, every secret from both sides is kept", async () => {
    const local = { c1: await secretRecord("correct horse battery staple", "c1", false) };
    const theirs = await secretRecord("a different long passphrase", "c1", true);
    const fresh = await secretRecord("yet another long passphrase", "c2");

    const merged = mergeChannelSecrets(local, { c1: theirs, c2: fresh });
    assert.equal(merged.c1.current, local.c1.current, "local current secret wins");
    assert.equal(merged.c1.enabled, false, "restoring must not switch encryption on");
    assert.deepEqual(merged.c1.keys.map(k => k.keyId).sort(), [local.c1.current, theirs.current].sort());
    assert.equal(merged.c2, fresh);
    assert.deepEqual(mergeChannelSecrets(merged, merged).c1.keys.length, 2, "idempotent");
});
