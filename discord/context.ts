/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { ChannelStore, UserStore } from "@webpack/common";

// Discord channel type for a 1:1 DM (ChannelType.DM). Group DMs (3) are out of scope for v1.
const CHANNEL_TYPE_DM = 1;

export function getMyUserId(): string | undefined {
    return UserStore.getCurrentUser()?.id;
}

export function isDmChannel(channelId: string): boolean {
    return ChannelStore.getChannel(channelId)?.type === CHANNEL_TYPE_DM;
}

/** The other participant of a 1:1 DM, or undefined for anything else. */
export function getDmPeerId(channelId: string): string | undefined {
    const channel = ChannelStore.getChannel(channelId);
    if (!channel || channel.type !== CHANNEL_TYPE_DM) return undefined;
    const recipients: string[] = channel.recipients ?? [];
    return recipients.length === 1 ? recipients[0] : undefined;
}
