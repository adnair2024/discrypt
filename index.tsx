/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { addChatBarButton, removeChatBarButton } from "@api/ChatButtons";
import definePlugin from "@utils/types";
import { showToast } from "@webpack/common";

import { decryptedCache } from "./discord/cache";
import { clearHandshakeQueues, handleChannelSelect, handleLoadMessages, handleMessageCreate, setHandshakeReady } from "./discord/handshake";
import { DecryptedAccessory, VIEW_CLASS } from "./discord/render";
import { registerSendHooks, setReady, unregisterSendHooks } from "./discord/send";
import { keyCache } from "./discord/session";
import { debug, logger } from "./log";
import { settings } from "./settings";
import { setBackend } from "./store/backend";
import { clearChannelsCache, initChannels } from "./store/channels";
import { dataStoreBackend } from "./store/db";
import { clearIdentityCache, initIdentity } from "./store/identity";
import { clearPeersCache, initPeers } from "./store/peers";
import { LockButton, LockIcon } from "./ui/LockButton";

const BUTTON_ID = "Discrypt";

// Hides the original content (fallback line + spoiler with the ciphertext) of a message, but ONLY while
// Discrypt is rendering its own view of that message. If decryption is off, fails to render, or the
// plugin is stopped, this rule does not match and the original message is shown. Enabled and disabled
// automatically with the plugin (managedStyle), and needs no patch on Discord's code.
const HIDE_CIPHERTEXT_CSS = `
li[id^="chat-messages-"]:has(.${VIEW_CLASS}) div[id^="message-content-"] {
    display: none;
}`;

export default definePlugin({
    name: "Discrypt",
    description: "End-to-end encrypted 1:1 DMs. Encrypts on your machine before Discord sees the message and decrypts when you read it.",
    authors: [{ name: "Ashwin Nair", id: 0n }],
    dependencies: ["MessageEventsAPI", "ChatInputButtonAPI", "MessageAccessoriesAPI"],
    settings,
    managedStyle: HIDE_CIPHERTEXT_CSS,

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
        addChatBarButton(BUTTON_ID, LockButton, LockIcon);
        setBackend(dataStoreBackend);
        try {
            await Promise.all([initIdentity(), initPeers(), initChannels()]);
            setReady(true);
            setHandshakeReady(true);
            debug("Discrypt ready");
        } catch (e) {
            logger.error("Failed to load Discrypt state; DM sending is blocked until this is fixed", e);
            showToast({ text: "Discrypt failed to load its keys. DM sending is blocked; see the console.", variant: "critical" });
        }
    },

    stop() {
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
    }
});
