/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { confirmAction } from "@utils/discord";

import { acknowledgeKeyChange } from "../discord/actions";

/**
 * Minimal review step for Phase 3 so a KEY_CHANGED chat is never a dead end. Phase 4 replaces this
 * with the full review modal (old vs new safety numbers).
 */
export function openKeyChangedReview(channelId: string, peerName: string, onError: (e: unknown) => void) {
    return confirmAction({
        title: `${peerName}'s encryption key changed`,
        subtitle: "This can happen when they reinstall Discord or reset Discrypt, but it can also mean someone is intercepting this chat. " +
            "Before you continue, check with them another way (a call, in person) and compare safety numbers. " +
            "Accepting trusts the new key and clears any earlier verification.",
        confirmText: "Accept new key",
        cancelText: "Keep blocked",
        onConfirm: () => acknowledgeKeyChange(channelId).catch(onError)
    });
}
