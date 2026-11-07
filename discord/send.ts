/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import {
    addMessagePreEditListener, addMessagePreSendListener, type MessageEditListener, type MessageSendListener,
    removeMessagePreEditListener, removeMessagePreSendListener
} from "@api/MessageEvents";
import { MessageStore, showToast } from "@webpack/common";

import { settings } from "../settings";
import { getChannelRecord } from "../store/channels";
import { isDmChannel } from "./context";
import { type Decision, encryptEdit, encryptOutgoing, modeForState, type SendDeps } from "./sendCore";
import { getSendSession } from "./session";

// Set by index.tsx: false until the stores have loaded (and again after stop).
let ready = false;
export const setReady = (v: boolean) => void (ready = v);

const deps: SendDeps = {
    isReady: () => ready,
    isDm: isDmChannel,
    getMode: channelId => modeForState(getChannelRecord(channelId)?.state),
    getSession: getSendSession,
    fallbackText: () => settings.store.fallbackText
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
