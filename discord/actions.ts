/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { sendMessage } from "@utils/discord";

import { checkSecretStrength, deriveChannelKey, displaySecret } from "../crypto/channel";
import { fromBase64Url, toBase64Url } from "../crypto/encoding";
import { encodeAnnouncement, formatAnnouncementContent } from "../crypto/wire";
import { getChannelRecord, listChannels, setChannelState } from "../store/channels";
import { getIdentity, replaceIdentity, resetIdentity } from "../store/identity";
import { getAllPeers, getPeer, removePeer, replacePeers, setPeerVerified } from "../store/peers";
import { addChannelSecret, getAllChannelSecrets, getChannelSecrets, removeChannelSecrets, replaceChannelSecrets, setChannelEncryption } from "../store/secrets";
import { type BackupData, mergeChannelSecrets, mergeIdentity, mergePeers } from "../store/snapshot";
import { notifyKeysChanged } from "./cache";
import { getDmPeerId, isSecretChannel } from "./context";
import { canVerify, stateOnAccept, stateOnEnable, stateOnRemoveVerification, stateOnVerify } from "./handshakeCore";
import { keyCache } from "./session";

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

/**
 * The user compared safety numbers and they matched. `keyId` is the key whose number was shown:
 * if the peer's key changed since, nothing is verified.
 */
export async function confirmVerified(channelId: string, keyId: string): Promise<void> {
    const peerId = peerOf(channelId);
    const state = getChannelRecord(channelId)?.state;
    if (!canVerify(state)) throw new Error("Turn encryption on and review any key change before verifying");
    if (!await setPeerVerified(peerId, keyId, true)) {
        throw new Error("Their key changed while you were verifying. Open the lock and review it again.");
    }
    await setState(channelId, peerId, stateOnVerify(state) ?? "KEYED");
}

/** VERIFIED -> KEYED, clearing the verified flag on their current key. */
export async function removeVerification(channelId: string): Promise<void> {
    const peerId = peerOf(channelId);
    const peer = getPeer(peerId);
    const state = getChannelRecord(channelId)?.state;
    if (peer) await setPeerVerified(peerId, peer.current.keyId, false);
    await setState(channelId, peerId, stateOnRemoveVerification(state) ?? "OFF");
}

/** KEY_CHANGED review: the user trusts the new key AND has compared its safety number. */
export async function acceptKeyChangeAndVerify(channelId: string): Promise<void> {
    const peerId = peerOf(channelId);
    const peer = getPeer(peerId);
    if (!peer) throw new Error("No key to verify");
    await acknowledgeKeyChange(channelId);
    await confirmVerified(channelId, peer.current.keyId);
}

/**
 * Turn encryption off in every chat that was using it. Their keys are kept; the user re-enables each chat.
 * Pending offers are left alone unless `includeOffers` is set (an offer is useless once its key is gone).
 */
async function switchOffActiveChannels(only?: (peerUserId: string) => boolean, includeOffers = false) {
    for (const [channelId, rec] of listChannels()) {
        if (rec.state === "OFF" || (rec.state === "OFFERED" && !includeOffers)) continue;
        if (only && !only(rec.peerUserId)) continue;
        await setChannelState(channelId, rec.peerUserId, "OFF");
    }
}

/**
 * Reset identity: a new key becomes current and the old one is retired (kept, so old messages stay
 * readable). Encryption is switched off in active chats because contacts do not have the new key
 * yet; the user re-enables each chat, which posts the new key (an explicit action).
 */
export async function resetMyIdentity(): Promise<void> {
    await resetIdentity();
    keyCache.clear();
    await switchOffActiveChannels();
    notifyKeysChanged();
}

/**
 * Forget a peer. Their old messages show "key unavailable" until their key is received again. A pending
 * offer from them is cleared too, since accepting it would fail without their key.
 */
export async function forgetPeer(userId: string): Promise<void> {
    await removePeer(userId);
    keyCache.clear();
    await switchOffActiveChannels(id => id === userId, true);
    notifyKeysChanged();
}

/**
 * Apply a validated backup. `useImportedAsCurrent` is only true after the user explicitly agreed to
 * replace their current identity; otherwise the current key stays and the backup only restores history.
 */
export async function applyBackup(data: BackupData, useImportedAsCurrent: boolean): Promise<void> {
    const identity = mergeIdentity(getIdentity(), data.identity, useImportedAsCurrent);
    const peers = mergePeers(getAllPeers(), data.peers);
    const channelSecrets = mergeChannelSecrets(getAllChannelSecrets(), data.channelSecrets);
    await replaceIdentity(identity);
    await replacePeers(peers);
    await replaceChannelSecrets(channelSecrets);
    keyCache.clear();
    if (useImportedAsCurrent) await switchOffActiveChannels();
    notifyKeysChanged();
}

// ---------------------------------------------------------------- shared channel secrets (server channels)

/**
 * Use this secret for a server channel and turn encryption on. The secret is checked for strength
 * (anyone in a public server can read the ciphertext and guess offline), then the key is derived with
 * PBKDF2, which takes a moment. Older secrets for the channel are kept so old messages stay readable.
 */
export async function setChannelSecret(channelId: string, secret: string): Promise<void> {
    if (!isSecretChannel(channelId)) throw new Error("Shared secrets are only available in server channels");
    const check = checkSecretStrength(secret);
    if (!check.ok) throw new Error(check.reason ?? "That secret is too weak");

    const { keyBytes, keyId } = await deriveChannelKey(secret, channelId);
    await addChannelSecret(channelId, { keyId, secret: displaySecret(secret), key: toBase64Url(keyBytes) });
    notifyKeysChanged();
}

/** Turn encryption back on with the secret the channel already has. */
export async function enableChannelEncryption(channelId: string): Promise<void> {
    if (!getChannelSecrets(channelId)) throw new Error("This channel has no secret yet");
    await setChannelEncryption(channelId, true);
    notifyKeysChanged();
}

/** Stop encrypting new messages. The secrets are kept, so history stays readable. */
export async function disableChannelEncryption(channelId: string): Promise<void> {
    await setChannelEncryption(channelId, false);
    notifyKeysChanged();
}

/** Forget a channel's secrets entirely. Its encrypted messages become unreadable until a secret is entered again. */
export async function forgetChannelSecrets(channelId: string): Promise<void> {
    await removeChannelSecrets(channelId);
    keyCache.clear();
    notifyKeysChanged();
}
