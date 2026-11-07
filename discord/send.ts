/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import {
    addMessagePreEditListener, addMessagePreSendListener, type MessageEditListener, type MessageSendListener,
    removeMessagePreEditListener, removeMessagePreSendListener
} from "@api/MessageEvents";
import { confirmAction } from "@utils/discord";
import { MessageStore, showToast, UserStore } from "@webpack/common";

import { settings } from "../settings";
import { getChannelRecord } from "../store/channels";
import { getChannelSecrets, readEncryptingMirror } from "../store/secrets";
import { isDmChannel } from "./context";
import { type Decision, encryptEdit, encryptOutgoing, modeForChannelSecrets, modeForState, type SendDeps } from "./sendCore";
import { getSendSession } from "./session";

// Set by index.tsx: false until the stores have loaded (and again after stop).
let ready = false;
export const setReady = (v: boolean) => void (ready = v);

const deps: SendDeps = {
    isReady: () => ready,
    isDm: isDmChannel,
    getMode: channelId => (isDmChannel(channelId)
        ? modeForState(getChannelRecord(channelId)?.state)
        : modeForChannelSecrets(getChannelSecrets(channelId))),
    // Only consulted when the stores failed to load: block channels that were encrypting, and everything
    // if we cannot even read that list.
    mayBeEncrypting: channelId => {
        const encrypting = readEncryptingMirror();
        return encrypting === undefined || encrypting.includes(channelId);
    },
    getSession: getSendSession,
    fallbackText: () => settings.store.fallbackText,
    // Nitro (premiumType 2) allows 4000 characters, everyone else 2000.
    messageLimit: () => (UserStore.getCurrentUser()?.premiumType === 2 ? 4000 : 2000),
    plainPrefix: () => settings.store.plainPrefix,
    confirmPlain: async () => {
        if (settings.store.plainConfirmed) return true;
        const ok = await confirmAction({
            title: "Send this message without encryption?",
            subtitle: "Messages that start with the plain-text prefix skip encryption, so Discord and anyone in this chat can read them. You will only be asked this once.",
            confirmText: "Send unencrypted",
            cancelText: "Cancel"
        });
        if (ok) settings.store.plainConfirmed = true;
        return ok;
    }
};

function toast(reason: string) {
    try {
        showToast({ text: `Discrypt: ${reason}`, variant: "critical" });
    } catch {
        // never let a UI failure change the outcome
    }
}

// NOTE: Vencord's MessageEvents catches exceptions thrown by listeners and then SENDS ANYWAY, so a
// throw does not cancel. These listeners therefore never throw: the decision defaults to "cancel"
// and only an explicit pass/replace lets the message go.

const sendListener: MessageSendListener = async (channelId, messageObj, options, props) => {
    let decision: Decision = { action: "cancel", reason: "Unexpected error, message not sent." };
    try {
        decision = await encryptOutgoing(deps, {
            channelId,
            content: messageObj.content,
            hasAttachments: !!props?.hasAttachments,
            hasStickers: !!props?.hasStickers || (options?.stickerIds?.length ?? 0) > 0
        });
    } catch {
        // keep the cancel decision
    }

    if (decision.action === "pass") return;
    if (decision.action === "replace") {
        messageObj.content = decision.content;
        return;
    }
    toast(decision.reason);
    return { cancel: true };
};

const editListener: MessageEditListener = async (channelId, messageId, messageObj) => {
    let decision: Decision = { action: "cancel", reason: "Unexpected error, edit not sent." };
    try {
        decision = await encryptEdit(deps, {
            channelId,
            content: messageObj.content,
            originalContent: MessageStore.getMessage(channelId, messageId)?.content
        });
    } catch {
        // keep the cancel decision
    }

    if (decision.action === "pass") return;
    if (decision.action === "replace") {
        messageObj.content = decision.content;
        return;
    }
    toast(decision.reason);
    return { cancel: true };
};

export function registerSendHooks() {
    addMessagePreSendListener(sendListener);
    addMessagePreEditListener(editListener);
}

export function unregisterSendHooks() {
    removeMessagePreSendListener(sendListener);
    removeMessagePreEditListener(editListener);
}
