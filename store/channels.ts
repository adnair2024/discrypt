/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { dbGet, dbSet } from "./db";
import { migrate } from "./migrate";

export type ChannelState = "OFF" | "PENDING" | "OFFERED" | "KEYED" | "VERIFIED" | "KEY_CHANGED";

export interface ChannelRecord {
    v: 1;
    state: ChannelState;
    peerUserId: string;
    updatedAt: number;
}

let channels: Record<string, ChannelRecord> = {};

export async function initChannels(): Promise<void> {
    const stored = await dbGet<Record<string, ChannelRecord>>("channels");
    const next: Record<string, ChannelRecord> = {};
    for (const [id, rec] of Object.entries(stored ?? {})) {
        next[id] = migrate("channel", rec);
    }
    channels = next;
}

export function getChannelRecord(channelId: string): ChannelRecord | undefined {
    return channels[channelId];
}

export async function setChannelState(channelId: string, peerUserId: string, state: ChannelState, now: number = Date.now()): Promise<void> {
    const next = { ...channels, [channelId]: { v: 1 as const, state, peerUserId, updatedAt: now } };
    await dbSet("channels", next);
    channels = next;
}

export function clearChannelsCache(): void {
    channels = {};
}
