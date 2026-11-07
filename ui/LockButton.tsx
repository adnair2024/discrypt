/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { ChatBarButton, type ChatBarButtonFactory } from "@api/ChatButtons";
import { useEffect, UserStore, useState } from "@webpack/common";

import { disableEncryption, enableEncryption, resendKey } from "../discord/actions";
import { onKeysChanged } from "../discord/cache";
import { getDmPeerId, isSecretChannel } from "../discord/context";
import { type ChannelState,getChannelRecord } from "../store/channels";
import { ChannelLockButton } from "./ChannelLockButton";
import { reportError } from "./errors";
import { openKeyChangedReview } from "./KeyChangedModal";
import { LockIcon } from "./LockIcon";
import { openMenu } from "./menu";
import { openOfferDialog } from "./OfferDialog";
import { openVerifyModal } from "./VerifyModal";

function tooltipFor(state: ChannelState, peer: string): string {
    switch (state) {
        case "OFF": return "Encryption off";
        case "PENDING": return `Waiting for ${peer}'s key`;
        case "OFFERED": return `${peer} sent a key`;
        case "KEYED": return "Encrypted — not verified";
        case "VERIFIED": return "Encrypted — verified";
        case "KEY_CHANGED": return "Key changed — review";
    }
}

export const LockButton: ChatBarButtonFactory = ({ channel, isMainChat }) => {
    // Re-render whenever keys or channel state change.
    const [, rerender] = useState(0);
    useEffect(() => onKeysChanged(() => rerender(n => n + 1)), []);

    if (!isMainChat) return null;
    const peerId = getDmPeerId(channel.id);
    // Server channels use a shared secret instead of a key exchange.
    if (!peerId) return isSecretChannel(channel.id) ? <ChannelLockButton channelId={channel.id} /> : null;

    const state: ChannelState = getChannelRecord(channel.id)?.state ?? "OFF";
    const peerUser = UserStore.getUser(peerId);
    const peerName = peerUser?.globalName ?? peerUser?.username ?? "your contact";

    const run = (fn: () => Promise<void>) => fn().catch(reportError);
    const turnOff = { id: "discrypt-off", label: "Turn off encryption", danger: true, action: () => run(() => disableEncryption(channel.id)) };
    const resend = { id: "discrypt-resend", label: "Re-send my key", action: () => run(() => resendKey(channel.id)) };

    const onClick = (e: React.MouseEvent) => {
        switch (state) {
            case "OFF":
                return void run(() => enableEncryption(channel.id));
            case "OFFERED":
                return void openOfferDialog(channel.id, peerId, peerName, reportError);
            case "KEY_CHANGED":
                return void openKeyChangedReview(channel.id, peerId, peerName, reportError);
            case "KEYED":
                return void openVerifyModal(channel.id, peerId, peerName, reportError);
            case "VERIFIED":
                return openMenu(e, [
                    { id: "discrypt-show", label: "Show safety number", action: () => void openVerifyModal(channel.id, peerId, peerName, reportError) },
                    resend,
                    turnOff
                ]);
            case "PENDING":
                return openMenu(e, [resend, turnOff]);
        }
    };

    return (
        <ChatBarButton tooltip={tooltipFor(state, peerName)} onClick={onClick}>
            <LockIcon state={state} />
        </ChatBarButton>
    );
};
