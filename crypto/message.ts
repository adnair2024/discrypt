/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { buildAad, decryptText, encryptText } from "./aead";
import { type Bytes, utf8Encode } from "./encoding";
import { DiscryptError } from "./errors";
import { keyIdToBytes } from "./keys";
import { decodeMessageBlob, encodeMessageBlob, maxPlaintextBytes, TYPE_MESSAGE, WIRE_VERSION } from "./wire";

export interface SealParams {
    key: CryptoKey;
    plaintext: string;
    channelId: string;
    senderUserId: string;
    /** base64url key ids as stored */
    senderKeyId: string;
    recipientKeyId: string;
    /** If set, throws TOO_LONG when the resulting content would not fit. */
    fallbackText?: string;
    limit?: number;
}

/** Encrypt `plaintext` into a wire blob (not yet base64'd / wrapped for Discord). */
export async function sealMessage(p: SealParams): Promise<Bytes> {
    if (p.fallbackText !== undefined) {
        const max = maxPlaintextBytes(p.fallbackText, p.limit);
        const len = utf8Encode(p.plaintext).length;
        if (len > max) throw new DiscryptError("TOO_LONG", `Message too long to encrypt (${len}/${max})`);
    }
    const senderKeyId = keyIdToBytes(p.senderKeyId);
    const recipientKeyId = keyIdToBytes(p.recipientKeyId);
    const aad = buildAad({
        version: WIRE_VERSION,
        type: TYPE_MESSAGE,
        channelId: p.channelId,
        senderUserId: p.senderUserId,
        senderKeyId,
        recipientKeyId
    });
    const { iv, ciphertext } = await encryptText(p.key, p.plaintext, aad);
    return encodeMessageBlob({ senderKeyId, recipientKeyId, iv, ciphertext });
}

export interface OpenParams {
    key: CryptoKey;
    blob: Uint8Array;
    /** From the Discord message itself, never from the blob. */
    channelId: string;
    /** From the Discord message author, never from the blob. */
    senderUserId: string;
}

/**
 * Decrypt a wire blob. The AAD is rebuilt from the real channel and author plus the key ids carried
 * in the blob, so a copy pasted into another channel or reposted by someone else fails with AUTH_FAILED.
 */
export async function openMessage(p: OpenParams): Promise<string> {
    const b = decodeMessageBlob(p.blob);
    const aad = buildAad({
        version: WIRE_VERSION,
        type: TYPE_MESSAGE,
        channelId: p.channelId,
        senderUserId: p.senderUserId,
        senderKeyId: b.senderKeyId,
        recipientKeyId: b.recipientKeyId
    });
    return decryptText(p.key, b.iv, b.ciphertext, aad);
}
