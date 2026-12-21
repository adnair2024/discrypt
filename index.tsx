/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { addChatBarButton, removeChatBarButton } from "@api/ChatButtons";
import { accessories } from "@api/MessageAccessories";
import definePlugin from "@utils/types";
import { showToast } from "@webpack/common";

import { decryptedCache } from "./discord/cache";
import { clearHandshakeQueues, handleChannelSelect, handleLoadMessages, handleMessageCreate, setHandshakeReady } from "./discord/handshake";
import { DecryptedAccessory } from "./discord/render";
import { registerSendHooks, setReady, unregisterSendHooks } from "./discord/send";
import { keyCache } from "./discord/session";
import { debug, logger } from "./log";
import { settings } from "./settings";
import { setBackend } from "./store/backend";
import { clearChannelsCache, initChannels } from "./store/channels";
import { dataStoreBackend } from "./store/db";
import { clearIdentityCache, initIdentity } from "./store/identity";
import { clearPeersCache, initPeers } from "./store/peers";
import { clearSecretsCache, initSecrets } from "./store/secrets";
import hideCiphertextStyle from "./style.css?managed";
import { LockButton } from "./ui/LockButton";
import { LockIcon } from "./ui/LockIcon";

const BUTTON_ID = "Discrypt";

// Pending check that the message accessory was registered. Cleared on stop so turning the plugin off
// right after turning it on does not raise a false "could not register" toast.
let accessoryCheck: ReturnType<typeof setTimeout> | undefined;

export default definePlugin({
    name: "Discrypt",
    description: "End-to-end encrypted 1:1 DMs, and server channels with a shared secret. Encrypts on your machine before Discord sees the message and decrypts when you read it.",
    authors: [{ name: "Ashwin Nair", id: 0n }],
    dependencies: ["MessageEventsAPI", "ChatInputButtonAPI", "MessageAccessoriesAPI"],
    settings,
    // Hides the ciphertext next to Discrypt's own decrypted view. NOTE: managedStyle is the NAME of a
    // stylesheet registered by the `?managed` import, not CSS text: anything else makes startPlugin throw
    // and silently skip the registrations after it (including the message accessory).
    managedStyle: hideCiphertextStyle,

    renderMessageAccessory: props => <DecryptedAccessory message={props.message} />,

    // Handshake: peer key announcements are picked up live and from history when a DM is opened.
    flux: {
        MESSAGE_CREATE: handleMessageCreate,
        LOAD_MESSAGES_SUCCESS: handleLoadMessages,
        CHANNEL_SELECT: handleChannelSelect
    },

    async start() {
        // Register the send/edit hooks FIRST. Until the stores load, they block DM sends instead of
        // letting plaintext through, so a failed init cannot leak messages.
        registerSendHooks();
        // Registrations after ours in Vencord's startPlugin (the message accessory) fail silently if anything
        // before them throws, so verify them once startPlugin has finished.
        clearTimeout(accessoryCheck);
        accessoryCheck = setTimeout(() => {
            accessoryCheck = undefined;
            if (accessories.has("Discrypt")) return;
            logger.error("Message accessory was not registered, decrypted messages will not show");
            showToast({ text: "Discrypt could not register message rendering. Decrypted text will not show; see the console.", variant: "critical" });
        }, 1500);
        addChatBarButton(BUTTON_ID, LockButton, LockIcon);
        setBackend(dataStoreBackend);
        try {
            await Promise.all([initIdentity(), initPeers(), initChannels(), initSecrets()]);
            setReady(true);
            setHandshakeReady(true);
            debug("Discrypt ready");
        } catch (e) {
            logger.error("Failed to load Discrypt state; DM sending is blocked until this is fixed", e);
            showToast({ text: "Discrypt failed to load its keys. DM sending is blocked; see the console.", variant: "critical" });
        }
    },

    stop() {
        clearTimeout(accessoryCheck);
        accessoryCheck = undefined;
        unregisterSendHooks();
        removeChatBarButton(BUTTON_ID);
        setReady(false);
        setHandshakeReady(false);
        clearHandshakeQueues();
        decryptedCache.clear();
        keyCache.clear();
        clearIdentityCache();
        clearPeersCache();
        clearChannelsCache();
        clearSecretsCache();
    }
});
