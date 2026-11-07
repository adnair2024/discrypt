/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { type Bytes, concatBytes, randomBytes, utf8Decode, utf8Encode } from "./encoding";
import { DiscryptError } from "./errors";
import { KEY_ID_LENGTH } from "./keys";

export const IV_LENGTH = 12;
export const TAG_LENGTH = 16;

export interface AadFields {
    version: number;
    type: number;
    /** Must come from the Discord message / channel, never from the blob. */
    channelId: string;
    /** Must come from the Discord message author, never from the blob. */
    senderUserId: string;
    senderKeyId: Uint8Array;
    recipientKeyId: Uint8Array;
}

/**
 * AAD = "discrypt/v1" 0x00 version type channelId 0x00 senderUserId 0x00 senderKeyId recipientKeyId
 */
export function buildAad(f: AadFields): Bytes {
    if (f.senderKeyId.length !== KEY_ID_LENGTH || f.recipientKeyId.length !== KEY_ID_LENGTH) {
        throw new DiscryptError("INVALID_KEY", "Key ids must be 8 bytes");
    }
    return concatBytes(
        utf8Encode("discrypt/v1"),
        Uint8Array.of(0, f.version, f.type),
        utf8Encode(f.channelId),
        Uint8Array.of(0),
        utf8Encode(f.senderUserId),
        Uint8Array.of(0),
        f.senderKeyId,
        f.recipientKeyId
    );
}

/**
 * AAD for channel-secret messages:
 * "discrypt/v1" 0x00 version type channelId 0x00 senderUserId 0x00 secretId
 * Channel and author come from the Discord message, so a blob reposted in another channel or under
 * another user fails authentication (anyone holding the secret can still only post as themselves).
 */
export function buildChannelAad(f: { version: number; type: number; channelId: string; senderUserId: string; secretId: Uint8Array; }): Bytes {
    if (f.secretId.length !== KEY_ID_LENGTH) {
        throw new DiscryptError("INVALID_KEY", "Secret id must be 8 bytes");
    }
    return concatBytes(
        utf8Encode("discrypt/v1"),
        Uint8Array.of(0, f.version, f.type),
        utf8Encode(f.channelId),
        Uint8Array.of(0),
        utf8Encode(f.senderUserId),
        Uint8Array.of(0),
        f.secretId
    );
}

export async function encrypt(
    key: CryptoKey,
    plaintext: Uint8Array,
    aad: Uint8Array
): Promise<{ iv: Bytes; ciphertext: Bytes; }> {
    const iv = randomBytes(IV_LENGTH);
    const ct = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv, additionalData: aad as Bytes, tagLength: TAG_LENGTH * 8 },
        key,
        plaintext as Bytes
    );
    return { iv, ciphertext: new Uint8Array(ct) };
}

/** Throws AUTH_FAILED on any authentication failure (wrong key, tampering, wrong AAD). */
export async function decrypt(
    key: CryptoKey,
    iv: Uint8Array,
    ciphertext: Uint8Array,
    aad: Uint8Array
): Promise<Bytes> {
    try {
        const pt = await crypto.subtle.decrypt(
            { name: "AES-GCM", iv: iv as Bytes, additionalData: aad as Bytes, tagLength: TAG_LENGTH * 8 },
            key,
            ciphertext as Bytes
        );
        return new Uint8Array(pt);
    } catch {
        throw new DiscryptError("AUTH_FAILED", "Message failed verification");
    }
}

export function encryptText(key: CryptoKey, text: string, aad: Uint8Array) {
    return encrypt(key, utf8Encode(text), aad);
}

export async function decryptText(
    key: CryptoKey,
    iv: Uint8Array,
    ciphertext: Uint8Array,
    aad: Uint8Array
): Promise<string> {
    return utf8Decode(await decrypt(key, iv, ciphertext, aad));
}
