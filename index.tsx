/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import definePlugin from "@utils/types";
import { showToast } from "@webpack/common";

import { decryptedCache } from "./discord/cache";
import { DecryptedAccessory } from "./discord/render";
import { registerSendHooks, setReady, unregisterSendHooks } from "./discord/send";
import { keyCache } from "./discord/session";
import { debug, logger } from "./log";
import { settings } from "./settings";
import { clearChannelsCache, initChannels } from "./store/channels";
import { clearIdentityCache, initIdentity } from "./store/identity";
import { clearPeersCache, initPeers } from "./store/peers";

export default definePlugin({
    name: "Discrypt",
    description: "End-to-end encrypted 1:1 DMs. Encrypts on your machine before Discord sees the message and decrypts when you read it.",
    authors: [{ name: "Ashwin Nair", id: 0n }],
    dependencies: ["MessageEventsAPI", "ChatInputButtonAPI", "MessageAccessoriesAPI"],
    settings,

    renderMessageAccessory: props => <DecryptedAccessory message={props.message} />,

    async start() {
        // Register the send/edit hooks FIRST. Until the stores load, they block DM sends instead of
        // letting plaintext through, so a failed init cannot leak messages.
        registerSendHooks();
        try {
            await Promise.all([initIdentity(), initPeers(), initChannels()]);
            setReady(true);
            debug("Discrypt ready");
        } catch (e) {
            logger.error("Failed to load Discrypt state; DM sending is blocked until this is fixed", e);
            showToast({ text: "Discrypt failed to load its keys. DM sending is blocked; see the console.", variant: "critical" });
        }
    },

    stop() {
        unregisterSendHooks();
        setReady(false);
        decryptedCache.clear();
        keyCache.clear();
        clearIdentityCache();
        clearPeersCache();
        clearChannelsCache();
    }
});
