/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { fromBase64Url } from "../crypto/encoding";
import { computeKeyId, importPublicKey } from "../crypto/keys";
import { dbGet, dbSet } from "./db";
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
 * `previous`) and clears verification. Returns whether anything changed.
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
            ? [{ keyId: existing.current.keyId, publicKey: existing.current.publicKey, firstSeen: existing.current.firstSeen, replacedAt: now }, ...existing.previous]
            : []
    };
    const next = { ...peers, [userId]: rec };
    await dbSet("peers", next);
    peers = next;
    return { changed: true, keyId };
}

export function clearPeersCache(): void {
    peers = {};
}
