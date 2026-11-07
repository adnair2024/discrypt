/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { sendMessage } from "@utils/discord";

import { fromBase64Url } from "../crypto/encoding";
import { encodeAnnouncement, formatAnnouncementContent } from "../crypto/wire";
import { getChannelRecord, setChannelState } from "../store/channels";
import { getIdentity } from "../store/identity";
import { getPeer } from "../store/peers";
import { notifyKeysChanged } from "./cache";
import { getDmPeerId } from "./context";
import { stateOnAccept, stateOnEnable } from "./handshakeCore";

// Everything in this file runs ONLY in response to an explicit user action (a click, or the opt-in
// autoReplyHandshake setting). Incoming announcements never send anything on their own.

function peerOf(channelId: string): string {
    const peerId = getDmPeerId(channelId);
    if (!peerId) throw new Error("Encryption is only available in 1:1 DMs");
    return peerId;
}

/** Post our public key. Sent before any state change so a failed send leaves the state untouched. */
async function announce(channelId: string, isReply: boolean): Promise<void> {
    const mine = getIdentity().current;
    const content = formatAnnouncementContent(
        encodeAnnouncement({ publicKey: fromBase64Url(mine.publicKey), isReply })
    );
    // Goes through MessageActions, not the chat input, so our own pre-send hook does not see it.
    await sendMessage(channelId, { content });
}

async function setState(channelId: string, peerId: string, state: Parameters<typeof setChannelState>[2]) {
    await setChannelState(channelId, peerId, state);
    notifyKeysChanged();
}

/** OFF -> PENDING (or straight to KEYED/VERIFIED when we already know their key). */
export async function enableEncryption(channelId: string): Promise<void> {
    const peerId = peerOf(channelId);
    await announce(channelId, false);
    await setState(channelId, peerId, stateOnEnable(getPeer(peerId)?.current));
}

/** OFFERED -> KEYED, replying with our own key. */
export async function acceptOffer(channelId: string): Promise<void> {
    const peerId = peerOf(channelId);
    const peer = getPeer(peerId);
    if (!peer) throw new Error("No key to accept");
    await announce(channelId, true);
    await setState(channelId, peerId, stateOnAccept(peer.current));
}

/** OFFERED -> OFF. The announcement stays recorded as handled, so it is not offered again. */
export async function declineOffer(channelId: string): Promise<void> {
    await setState(channelId, peerOf(channelId), "OFF");
}

/** any -> OFF. Keys are retained. */
export async function disableEncryption(channelId: string): Promise<void> {
    await setState(channelId, peerOf(channelId), "OFF");
}

/** Post our key again (e.g. the peer says they never got it). */
export async function resendKey(channelId: string): Promise<void> {
    peerOf(channelId);
    await announce(channelId, getChannelRecord(channelId)?.state !== "PENDING");
}

/** KEY_CHANGED -> KEYED. The new key is already stored unverified; the user has reviewed the change. */
export async function acknowledgeKeyChange(channelId: string): Promise<void> {
    const peerId = peerOf(channelId);
    if (getChannelRecord(channelId)?.state !== "KEY_CHANGED") return;
    await setState(channelId, peerId, "KEYED");
}
