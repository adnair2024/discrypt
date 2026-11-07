/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { DiscryptError, UnsupportedVersionError } from "../crypto/errors";
import { keyIdFromBytes } from "../crypto/keys";
import { openMessage } from "../crypto/message";
import { decodeMessageBlob, parseMessageContent } from "../crypto/wire";
import { findMyKey } from "../store/identity";
import { findPeerKey, getPeer } from "../store/peers";
import { conversationKey } from "./session";

export type DecryptOutcome =
    | { ok: true; text: string; verified: boolean; }
    | { ok: false; label: string; };

export const LABELS = {
    noKey: "🔒 Encrypted message — key unavailable",
    oldKey: "🔒 Encrypted with an older key you don't have",
    authFailed: "⚠️ Message failed verification (tampered or wrong channel)",
    unsupported: "🔒 Unsupported Discrypt version — update the plugin"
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

/**
 * Decrypt a message's content. Returns null if it is not a Discrypt message (or is malformed), in
 * which case the original message is shown untouched. Never throws.
 */
export async function decryptContent(i: DecryptInput): Promise<DecryptOutcome | null> {
    try {
        const bytes = parseMessageContent(i.content);
        if (!bytes) return null;

        let blob;
        try {
            blob = decodeMessageBlob(bytes);
        } catch (e) {
            if (e instanceof UnsupportedVersionError) return { ok: false, label: LABELS.unsupported };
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
