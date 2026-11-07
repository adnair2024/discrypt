/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { confirmAction } from "@utils/discord";

import { acceptOffer, declineOffer } from "../discord/actions";

/**
 * "<peer> wants to encrypt — enable?" Accepting sends our key to them (an explicit user action).
 * Closing the dialog without choosing keeps the offer pending.
 */
export function openOfferDialog(channelId: string, peerName: string, onError: (e: unknown) => void) {
    return confirmAction({
        title: `${peerName} wants to chat with end-to-end encryption`,
        subtitle: "If you accept, your Discrypt key is posted in this DM and messages here are encrypted on your device. " +
            "The chat starts out unverified. Compare safety numbers with them to be sure nobody is in the middle.",
        confirmText: "Enable encryption",
        cancelText: "Decline",
        onConfirm: () => acceptOffer(channelId).catch(onError),
        onCancel: () => declineOffer(channelId).catch(onError)
    });
}
