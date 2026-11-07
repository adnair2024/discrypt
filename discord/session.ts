/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { importChannelKey } from "../crypto/channel";
import { fromBase64Url } from "../crypto/encoding";
import { ConversationKeyCache, deriveConversationKey } from "../crypto/kdf";
import type { IdentityKey } from "../crypto/keys";
import { getChannelRecord } from "../store/channels";
import { getIdentity } from "../store/identity";
import { getPeer } from "../store/peers";
import { currentChannelKey } from "../store/secrets";
import { getMyUserId, isDmChannel } from "./context";
import type { SendSession } from "./sendCore";

/** Derived conversation keys, in memory only, cleared on stop and when keys change. */
export const keyCache = new ConversationKeyCache();

export function conversationKey(
    myKey: IdentityKey,
    peerKey: { keyId: string; publicKey: string; },
    myUserId: string,
    peerUserId: string,
    channelId: string
): Promise<CryptoKey> {
    return keyCache.get(myKey.keyId, peerKey.keyId, channelId, () =>
        deriveConversationKey(myKey.privateJwk, fromBase64Url(peerKey.publicKey), myUserId, peerUserId, channelId)
    );
}

/** AES key for a channel secret, derived once per (secret, channel) and cached in memory. */
export function channelSecretKey(channelId: string, keyId: string, keyB64: string): Promise<CryptoKey> {
    return keyCache.get(keyId, "channel", channelId, () => importChannelKey(fromBase64Url(keyB64)));
}

/** Session for sending. DMs use our key and the peer's; server channels use the shared channel secret. */
export async function getSendSession(channelId: string): Promise<SendSession> {
    if (!isDmChannel(channelId)) {
        const cur = currentChannelKey(channelId);
        const myUserId = getMyUserId();
        if (!cur || !myUserId) throw new Error("No secret for channel");
        return { kind: "channel", key: await channelSecretKey(channelId, cur.keyId, cur.key), myUserId, secretId: cur.keyId };
    }
    const rec = getChannelRecord(channelId);
    const myUserId = getMyUserId();
    if (!rec || !myUserId) throw new Error("No session for channel");
    const peer = getPeer(rec.peerUserId);
    if (!peer) throw new Error("No peer key for channel");

    const mine = getIdentity().current;
    const key = await conversationKey(mine, peer.current, myUserId, rec.peerUserId, channelId);
    return { key, myUserId, myKeyId: mine.keyId, peerKeyId: peer.current.keyId };
}
