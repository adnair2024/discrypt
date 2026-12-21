/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// What goes into a backup file, how it is validated on restore, and how it is merged into the
// current data. Pure (no Vencord imports, no storage access), so it is unit tested.

import { channelKeyId } from "../crypto/channel";
import { fromBase64Url } from "../crypto/encoding";
import { computeKeyId, type IdentityKey, importPublicKey, verifyIdentity } from "../crypto/keys";
import type { IdentityRecord, RetiredIdentityKey } from "./identity";
import type { PeerKey, PeerRecord, PreviousPeerKey } from "./peers";
import type { ChannelSecretKey, ChannelSecretsRecord } from "./secrets";

export const BACKUP_DATA_KIND = "discrypt-data";

export interface BackupData {
    kind: typeof BACKUP_DATA_KIND;
    v: 1;
    identity: IdentityRecord;
    peers: Record<string, PeerRecord>;
    /** Shared channel secrets (server channels). Absent in backups made before they existed. */
    channelSecrets: Record<string, ChannelSecretsRecord>;
}

export function makeBackupData(
    identity: IdentityRecord,
    peers: Record<string, PeerRecord>,
    channelSecrets: Record<string, ChannelSecretsRecord> = {}
): BackupData {
    return { kind: BACKUP_DATA_KIND, v: 1, identity, peers, channelSecrets };
}

// ---------------------------------------------------------------- validation

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const bad = (what: string): never => { throw new Error(`Invalid backup: ${what}`); };
const num = (v: unknown, what: string): number => (typeof v === "number" && Number.isFinite(v) ? v : bad(what));
const str = (v: unknown, what: string): string => (typeof v === "string" && v.length > 0 ? v : bad(what));

async function checkPublic(publicKey: string, keyId: string, what: string) {
    try {
        const raw = fromBase64Url(publicKey);
        await importPublicKey(raw);
        if ((await computeKeyId(raw)) !== keyId) bad(`${what} key id does not match its public key`);
    } catch (e) {
        if (e instanceof Error && e.message.startsWith("Invalid backup")) throw e;
        bad(`${what} has an invalid public key`);
    }
}

async function checkIdentityKey(v: unknown, what: string): Promise<IdentityKey> {
    if (!isObj(v)) return bad(what);
    const jwk = v.privateJwk;
    if (!isObj(jwk) || jwk.kty !== "OKP" || jwk.crv !== "X25519" || typeof jwk.d !== "string" || typeof jwk.x !== "string") {
        bad(`${what} private key`);
    }
    const key: IdentityKey = {
        keyId: str(v.keyId, `${what} keyId`),
        publicKey: str(v.publicKey, `${what} publicKey`),
        privateJwk: jwk as JsonWebKey,
        createdAt: num(v.createdAt, `${what} createdAt`)
    };
    if (!await verifyIdentity(key)) bad(`${what} is inconsistent`);
    return key;
}

async function checkPeerKey(v: unknown, what: string): Promise<PeerKey> {
    if (!isObj(v)) return bad(what);
    const key: PeerKey = {
        keyId: str(v.keyId, `${what} keyId`),
        publicKey: str(v.publicKey, `${what} publicKey`),
        firstSeen: num(v.firstSeen, `${what} firstSeen`),
        verified: typeof v.verified === "boolean" ? v.verified : bad(`${what} verified`)
    };
    if (v.verifiedAt !== undefined) key.verifiedAt = num(v.verifiedAt, `${what} verifiedAt`);
    await checkPublic(key.publicKey, key.keyId, what);
    return key;
}

async function checkPreviousKey(v: unknown, what: string): Promise<PreviousPeerKey> {
    if (!isObj(v)) return bad(what);
    const key: PreviousPeerKey = {
        keyId: str(v.keyId, `${what} keyId`),
        publicKey: str(v.publicKey, `${what} publicKey`),
        firstSeen: num(v.firstSeen, `${what} firstSeen`),
        replacedAt: num(v.replacedAt, `${what} replacedAt`)
    };
    if (v.wasVerified !== undefined) key.wasVerified = typeof v.wasVerified === "boolean" ? v.wasVerified : bad(`${what} wasVerified`);
    await checkPublic(key.publicKey, key.keyId, what);
    return key;
}

async function checkChannelSecretKey(v: unknown): Promise<ChannelSecretKey> {
    if (!isObj(v)) return bad("channel secret");
    const k: ChannelSecretKey = {
        keyId: str(v.keyId, "channel secret keyId"),
        secret: str(v.secret, "channel secret"),
        key: str(v.key, "channel secret key"),
        addedAt: num(v.addedAt, "channel secret addedAt")
    };
    let raw;
    try {
        raw = fromBase64Url(k.key);
    } catch {
        return bad("channel secret key encoding");
    }
    if (raw.length !== 32) return bad("channel secret key length");
    if ((await channelKeyId(raw)) !== k.keyId) return bad("channel secret key id does not match its key");
    return k;
}

async function checkChannelSecrets(raw: unknown): Promise<Record<string, ChannelSecretsRecord>> {
    if (raw === undefined) return {}; // backups made before channel secrets existed
    if (!isObj(raw)) return bad("channel secrets");
    const out: Record<string, ChannelSecretsRecord> = {};
    for (const [channelId, rec] of Object.entries(raw)) {
        if (!isObj(rec) || rec.v !== 1 || typeof rec.enabled !== "boolean" || !Array.isArray(rec.keys)) return bad(`channel ${channelId}`);
        const keys: ChannelSecretKey[] = [];
        for (const k of rec.keys) keys.push(await checkChannelSecretKey(k));
        // Discrypt never stores a channel record without a secret. One with none (and encryption on)
        // would only block sending in that channel after a restore.
        if (keys.length === 0) return bad(`channel ${channelId} has no secrets`);
        const current = str(rec.current, "channel current secret");
        if (!keys.some(k => k.keyId === current)) return bad("current secret is not among the channel's secrets");
        out[channelId] = { v: 1, enabled: rec.enabled, current, keys, updatedAt: num(rec.updatedAt, "channel updatedAt") };
    }
    return out;
}

/** Strictly validate decrypted backup contents. Returns clean, re-built objects (unknown fields are dropped). */
export async function validateBackupData(raw: unknown): Promise<BackupData> {
    if (!isObj(raw) || raw.kind !== BACKUP_DATA_KIND) return bad("not Discrypt data");
    if (raw.v !== 1) return bad(`unsupported data version ${String(raw.v)}`);

    const id = raw.identity;
    if (!isObj(id) || id.v !== 1 || !Array.isArray(id.retired)) return bad("identity");
    const retired: RetiredIdentityKey[] = [];
    for (const r of id.retired) {
        const key = await checkIdentityKey(r, "retired identity");
        retired.push({ ...key, retiredAt: num((r as Record<string, unknown>).retiredAt, "retiredAt") });
    }
    const identity: IdentityRecord = { v: 1, current: await checkIdentityKey(id.current, "identity"), retired };

    if (!isObj(raw.peers)) return bad("peers");
    const peers: Record<string, PeerRecord> = {};
    for (const [userId, rec] of Object.entries(raw.peers)) {
        if (!isObj(rec) || rec.v !== 1 || !Array.isArray(rec.previous)) return bad(`peer ${userId}`);
        const previous: PreviousPeerKey[] = [];
        for (const p of rec.previous) previous.push(await checkPreviousKey(p, "previous peer key"));
        peers[userId] = { v: 1, current: await checkPeerKey(rec.current, "peer key"), previous };
    }
    return makeBackupData(identity, peers, await checkChannelSecrets(raw.channelSecrets));
}

// ---------------------------------------------------------------- merging

/**
 * Merge a restored identity into the current one. Every key from both sides is kept (as retired
 * unless it is the new current one) so no history becomes unreadable.
 * `useImportedAsCurrent` decides which key is active: false keeps the current one (the safe default).
 */
export function mergeIdentity(local: IdentityRecord, imported: IdentityRecord, useImportedAsCurrent: boolean, now: number = Date.now()): IdentityRecord {
    const current = useImportedAsCurrent ? imported.current : local.current;
    const retired = new Map<string, RetiredIdentityKey>();

    const add = (k: IdentityKey, retiredAt: number | undefined) => {
        if (k.keyId === current.keyId || retired.has(k.keyId)) return;
        retired.set(k.keyId, { ...k, retiredAt: retiredAt ?? now });
    };
    for (const k of local.retired) add(k, k.retiredAt);
    for (const k of imported.retired) add(k, k.retiredAt);
    add(useImportedAsCurrent ? local.current : imported.current, undefined);

    return { v: 1, current, retired: [...retired.values()] };
}

/**
 * Merge restored peers into the current ones. Local data wins for each peer's current key; keys
 * only present in the backup become `previous` so old messages can be read.
 */
export function mergePeers(local: Record<string, PeerRecord>, imported: Record<string, PeerRecord>, now: number = Date.now()): Record<string, PeerRecord> {
    const out: Record<string, PeerRecord> = { ...local };
    for (const [userId, theirs] of Object.entries(imported)) {
        const mine = local[userId];
        if (!mine) {
            out[userId] = theirs;
            continue;
        }
        const previous = new Map<string, PreviousPeerKey>();
        const add = (k: PreviousPeerKey) => {
            if (k.keyId !== mine.current.keyId && !previous.has(k.keyId)) previous.set(k.keyId, k);
        };
        for (const k of mine.previous) add(k);
        for (const k of theirs.previous) add(k);
        if (theirs.current.keyId !== mine.current.keyId) {
            add({
                keyId: theirs.current.keyId,
                publicKey: theirs.current.publicKey,
                firstSeen: theirs.current.firstSeen,
                replacedAt: now,
                wasVerified: theirs.current.verified
            });
        }
        out[userId] = { v: 1, current: mine.current, previous: [...previous.values()] };
    }
    return out;
}

/**
 * Merge restored channel secrets. Local data wins for which secret is current and whether encryption
 * is on; secrets only present in the backup are kept so older messages can be read.
 */
export function mergeChannelSecrets(
    local: Record<string, ChannelSecretsRecord>,
    imported: Record<string, ChannelSecretsRecord>
): Record<string, ChannelSecretsRecord> {
    const out: Record<string, ChannelSecretsRecord> = { ...local };
    for (const [channelId, theirs] of Object.entries(imported)) {
        const mine = local[channelId];
        if (!mine) {
            out[channelId] = theirs;
            continue;
        }
        const keys = new Map<string, ChannelSecretKey>();
        for (const k of [...mine.keys, ...theirs.keys]) if (!keys.has(k.keyId)) keys.set(k.keyId, k);
        out[channelId] = { ...mine, keys: [...keys.values()] };
    }
    return out;
}
