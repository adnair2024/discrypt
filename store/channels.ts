/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { dbGet, dbSet } from "./backend";
import { migrate } from "./migrate";

export type ChannelState = "OFF" | "PENDING" | "OFFERED" | "KEYED" | "VERIFIED" | "KEY_CHANGED";

export interface ChannelRecord {
    v: 1;
    state: ChannelState;
    peerUserId: string;
    updatedAt: number;
    /**
     * Server timestamp (ms) of the newest peer key announcement already handled in this channel.
     * Announcements that are not newer are ignored, so history is not re-offered on every open.
     * Optional: added after the first v1 draft, absent means "none handled yet".
     */
    lastAnnouncementTs?: number;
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

export async function setChannelState(
    channelId: string,
    peerUserId: string,
    state: ChannelState,
    opts: { lastAnnouncementTs?: number; now?: number; } = {}
): Promise<void> {
    const prev = channels[channelId];
    const lastAnnouncementTs = opts.lastAnnouncementTs ?? prev?.lastAnnouncementTs;
    const rec: ChannelRecord = { v: 1, state, peerUserId, updatedAt: opts.now ?? Date.now() };
    if (lastAnnouncementTs !== undefined) rec.lastAnnouncementTs = lastAnnouncementTs;
    const next = { ...channels, [channelId]: rec };
    await dbSet("channels", next);
    channels = next;
}

export function listChannels(): Array<[string, ChannelRecord]> {
    return Object.entries(channels);
}

export function clearChannelsCache(): void {
    channels = {};
}
