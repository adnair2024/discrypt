/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { fromBase64Url } from "../crypto/encoding";
import { computeKeyId, importPublicKey } from "../crypto/keys";
import { dbGet, dbSet } from "./backend";
import { migrate } from "./migrate";

export interface PeerKey {
    keyId: string;
    /** base64url raw X25519 public key */
    publicKey: string;
    firstSeen: number;
    verified: boolean;
    verifiedAt?: number;
}

export interface PreviousPeerKey {
    keyId: string;
    publicKey: string;
    firstSeen: number;
    replacedAt: number;
    /** Whether this key had been marked verified when it was replaced. */
    wasVerified?: boolean;
}

export interface PeerRecord {
    v: 1;
    current: PeerKey;
    previous: PreviousPeerKey[];
}

let peers: Record<string, PeerRecord> = {};

export async function initPeers(): Promise<void> {
    const stored = await dbGet<Record<string, PeerRecord>>("peers");
    const next: Record<string, PeerRecord> = {};
    for (const [userId, rec] of Object.entries(stored ?? {})) {
        next[userId] = migrate("peer", rec);
    }
    peers = next;
}

export function getPeer(userId: string): PeerRecord | undefined {
    return peers[userId];
}

/** The peer's current key or any previous key with this id. */
export function findPeerKey(userId: string, keyId: string): { keyId: string; publicKey: string; } | undefined {
    const rec = peers[userId];
    if (!rec) return undefined;
    if (rec.current.keyId === keyId) return rec.current;
    return rec.previous.find(k => k.keyId === keyId);
}

/**
 * Record a peer's public key. A different key replaces the current one (the old one is kept as
 * `previous`) and clears verification. A peer switching back to one of their earlier keys (for
 * example after restoring a backup) moves it out of `previous`, so no key is listed twice. Returns
 * whether anything changed.
 */
export async function setPeerKey(userId: string, publicKey: string, now: number = Date.now()): Promise<{ changed: boolean; keyId: string; }> {
    const raw = fromBase64Url(publicKey);
    await importPublicKey(raw); // validates length
    const keyId = await computeKeyId(raw);

    const existing = peers[userId];
    if (existing?.current.keyId === keyId) return { changed: false, keyId };

    const rec: PeerRecord = {
        v: 1,
        current: { keyId, publicKey, firstSeen: now, verified: false },
        previous: existing
            ? [{
                keyId: existing.current.keyId,
                publicKey: existing.current.publicKey,
                firstSeen: existing.current.firstSeen,
                replacedAt: now,
                wasVerified: existing.current.verified
            }, ...existing.previous.filter(k => k.keyId !== keyId)]
            : []
    };
    const next = { ...peers, [userId]: rec };
    await dbSet("peers", next);
    peers = next;
    return { changed: true, keyId };
}

/**
 * Mark the peer's CURRENT key verified or unverified. Takes the key id the user actually compared:
 * if the peer's key changed in the meantime this returns false and nothing is marked, so a stale
 * comparison can never verify a different key.
 */
export async function setPeerVerified(userId: string, keyId: string, verified: boolean, now: number = Date.now()): Promise<boolean> {
    const rec = peers[userId];
    if (!rec || rec.current.keyId !== keyId) return false;
    if (rec.current.verified === verified) return true;

    const current: PeerKey = { ...rec.current, verified };
    if (verified) current.verifiedAt = now;
    else delete current.verifiedAt;

    const next = { ...peers, [userId]: { ...rec, current } };
    await dbSet("peers", next);
    peers = next;
    return true;
}

/** True if the user ever verified an earlier key of this peer (used to warn when a different key shows up). */
export function hadVerifiedKey(userId: string): boolean {
    return !!peers[userId]?.previous.some(k => k.wasVerified);
}

export function getAllPeers(): Record<string, PeerRecord> {
    return peers;
}

/** Replace all peers (used by backup restore after merging). */
export async function replacePeers(next: Record<string, PeerRecord>): Promise<void> {
    await dbSet("peers", next);
    peers = next;
}

/** Forget a peer entirely. Their old messages become unreadable until their key is received again. */
export async function removePeer(userId: string): Promise<void> {
    if (!peers[userId]) return;
    const { [userId]: _gone, ...rest } = peers;
    void _gone;
    await dbSet("peers", rest);
    peers = rest;
}

export function clearPeersCache(): void {
    peers = {};
}
