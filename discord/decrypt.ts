/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { openChannelMessage } from "../crypto/channel";
import { DiscryptError, UnsupportedVersionError } from "../crypto/errors";
import { keyIdFromBytes } from "../crypto/keys";
import { openMessage } from "../crypto/message";
import { blobType, decodeChannelBlob, decodeMessageBlob, parseMessageContent, TYPE_CHANNEL_MESSAGE, TYPE_MESSAGE } from "../crypto/wire";
import { findMyKey } from "../store/identity";
import { findPeerKey, getPeer } from "../store/peers";
import { findChannelKey } from "../store/secrets";
import { channelSecretKey, conversationKey } from "./session";

export type DecryptOutcome =
    | { ok: true; text: string; verified: boolean; shared?: boolean; }
    | { ok: false; label: string; };

export const LABELS = {
    noKey: "🔒 Encrypted message — key unavailable",
    oldKey: "🔒 Encrypted with an older key you don't have",
    authFailed: "⚠️ Message failed verification (tampered or wrong channel)",
    unsupported: "🔒 Unsupported Discrypt version — update the plugin",
    noSecret: "🔒 Encrypted with a channel secret you don't have"
} as const;

export interface DecryptInput {
    content: string;
    /** From the Discord message, never from the blob. */
    channelId: string;
    authorId: string;
    myUserId: string;
    /** The other participant of the DM. */
    peerUserId: string | undefined;
}

/** Messages encrypted with a shared channel secret (server channels). */
async function decryptChannel(i: DecryptInput, bytes: Uint8Array): Promise<DecryptOutcome | null> {
    let blob;
    try {
        blob = decodeChannelBlob(bytes);
    } catch {
        return null; // malformed: show the original message
    }
    const secretId = keyIdFromBytes(blob.secretId);
    const stored = findChannelKey(i.channelId, secretId);
    if (!stored) return { ok: false, label: LABELS.noSecret };

    const key = await channelSecretKey(i.channelId, stored.keyId, stored.key);
    // Channel and author come from the Discord message, so a copy posted elsewhere or by someone else fails.
    const text = await openChannelMessage({ key, blob: bytes, channelId: i.channelId, senderUserId: i.authorId });
    return { ok: true, text, verified: false, shared: true };
}

/**
 * Decrypt a message's content. Returns null if it is not a Discrypt message (or is malformed), in
 * which case the original message is shown untouched. Never throws.
 */
export async function decryptContent(i: DecryptInput): Promise<DecryptOutcome | null> {
    try {
        const bytes = parseMessageContent(i.content);
        if (!bytes) return null;

        let type;
        try {
            type = blobType(bytes);
        } catch (e) {
            if (e instanceof UnsupportedVersionError) return { ok: false, label: LABELS.unsupported };
            return null; // malformed: show the original message
        }
        if (type === TYPE_CHANNEL_MESSAGE) return await decryptChannel(i, bytes);
        if (type !== TYPE_MESSAGE) return null; // a type we do not know: leave the message alone

        let blob;
        try {
            blob = decodeMessageBlob(bytes);
        } catch {
            return null; // malformed: show the original message
        }

        const senderKeyId = keyIdFromBytes(blob.senderKeyId);
        const recipientKeyId = keyIdFromBytes(blob.recipientKeyId);
        const iAmSender = i.authorId === i.myUserId;
        const myKeyId = iAmSender ? senderKeyId : recipientKeyId;
        const peerKeyId = iAmSender ? recipientKeyId : senderKeyId;

        // In a 1:1 DM the author is either me or the peer. Anything else is not ours to decrypt.
        if (!i.peerUserId || (!iAmSender && i.authorId !== i.peerUserId)) {
            return { ok: false, label: LABELS.noKey };
        }

        const myKey = findMyKey(myKeyId);
        if (!myKey) return { ok: false, label: LABELS.oldKey };
        const peerKey = findPeerKey(i.peerUserId, peerKeyId);
        if (!peerKey) return { ok: false, label: LABELS.noKey };

        const key = await conversationKey(myKey, peerKey, i.myUserId, i.peerUserId, i.channelId);
        const text = await openMessage({ key, blob: bytes, channelId: i.channelId, senderUserId: i.authorId });

        const peer = getPeer(i.peerUserId);
        const verified = !!peer && peer.current.keyId === peerKeyId && peer.current.verified;
        return { ok: true, text, verified };
    } catch (e) {
        if (e instanceof DiscryptError && e.code === "AUTH_FAILED") {
            return { ok: false, label: LABELS.authFailed };
        }
        return { ok: false, label: LABELS.noKey };
    }
}
