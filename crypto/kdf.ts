/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { type Bytes, utf8Encode } from "./encoding";
import { DiscryptError } from "./errors";
import { importPrivateKey, importPublicKey } from "./keys";

const HKDF_SALT = utf8Encode("discrypt-v1-salt");

/** HKDF `info` string: binds the key to both users and the channel. */
export function conversationInfo(userIdA: string, userIdB: string, channelId: string): string {
    const ids = [userIdA, userIdB].sort().join(":");
    return `discrypt/v1/dm/${ids}/${channelId}`;
}

/**
 * Derive the AES-256-GCM conversation key. The X25519 shared secret is symmetric, so both
 * parties (and the sender when reading their own history) derive the same key.
 *
 * AES-GCM with random 96-bit IVs is safe up to roughly 2^32 messages per key before IV collision
 * risk matters. A single DM never gets near that.
 *
 * The returned key is non-extractable.
 */
export async function deriveConversationKey(
    myPrivateJwk: JsonWebKey,
    peerPublicKey: Uint8Array,
    myUserId: string,
    peerUserId: string,
    channelId: string
): Promise<CryptoKey> {
    const priv = await importPrivateKey(myPrivateJwk);
    const pub = await importPublicKey(peerPublicKey);

    const shared = new Uint8Array(
        await crypto.subtle.deriveBits({ name: "X25519", public: pub }, priv, 256)
    );
    try {
        // Reject the all-zero output produced by low-order peer points.
        if (shared.every(b => b === 0)) {
            throw new DiscryptError("INVALID_KEY", "Invalid peer public key");
        }

        const hkdfKey = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
        return await crypto.subtle.deriveKey(
            {
                name: "HKDF",
                hash: "SHA-256",
                salt: HKDF_SALT,
                info: utf8Encode(conversationInfo(myUserId, peerUserId, channelId))
            },
            hkdfKey,
            { name: "AES-GCM", length: 256 },
            false,
            ["encrypt", "decrypt"]
        );
    } finally {
        shared.fill(0);
    }
}

/** In-memory cache of derived keys, keyed by (myKeyId, peerKeyId, channelId). Never persisted. */
export class ConversationKeyCache {
    private readonly keys = new Map<string, Promise<CryptoKey>>();

    private static id(myKeyId: string, peerKeyId: string, channelId: string) {
        return `${myKeyId}|${peerKeyId}|${channelId}`;
    }

    get(
        myKeyId: string,
        peerKeyId: string,
        channelId: string,
        derive: () => Promise<CryptoKey>
    ): Promise<CryptoKey> {
        const id = ConversationKeyCache.id(myKeyId, peerKeyId, channelId);
        let entry = this.keys.get(id);
        if (!entry) {
            entry = derive();
            this.keys.set(id, entry);
            // Do not cache failures.
            entry.catch(() => this.keys.delete(id));
        }
        return entry;
    }

    clear() {
        this.keys.clear();
    }
}

export type { Bytes };
