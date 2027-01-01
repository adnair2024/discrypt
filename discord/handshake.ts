/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { MessageStore, showToast, UserStore } from "@webpack/common";

import { ANNOUNCEMENT_MARKER } from "../crypto/wire";
import { debug, logger } from "../log";
import { settings } from "../settings";
import { getChannelRecord, setChannelState } from "../store/channels";
import { getPeer, setPeerKey } from "../store/peers";
import { acceptOffer } from "./actions";
import { notifyKeysChanged } from "./cache";
import { getDmPeerId, getMyUserId } from "./context";
import { findNewestAnnouncement, onPeerAnnouncement, type ScannedMessage } from "./handshakeCore";

// Discord's Flux payloads are untyped, so the raw shapes below are accessed defensively.
// Both raw API messages (LOAD_MESSAGES_SUCCESS / MESSAGE_CREATE) and MessageStore Message objects
// carry `id`, `content`, `author.id` and a timestamp (ISO string or moment).

let ready = false;
export const setHandshakeReady = (v: boolean) => void (ready = v);

function toMs(v: unknown): number {
    const n = typeof v === "string" ? Date.parse(v) : Number(v);
    return Number.isFinite(n) ? n : 0;
}

function toScanned(raw: any): ScannedMessage | null {
    if (!raw || typeof raw.id !== "string" || typeof raw.content !== "string" || typeof raw.author?.id !== "string") return null;
    return { id: raw.id, content: raw.content, authorId: raw.author.id, timestamp: toMs(raw.timestamp) };
}

// One chain per channel so two overlapping scans cannot interleave their reads and writes.
const queues = new Map<string, Promise<void>>();

export function clearHandshakeQueues() {
    queues.clear();
}

function enqueue(channelId: string, job: () => Promise<void>) {
    const prev = queues.get(channelId) ?? Promise.resolve();
    const next: Promise<void> = prev.then(job).catch(e => logger.error("Handshake processing failed", e)).finally(() => {
        // Nothing queued behind this job: drop the entry so the map does not grow with every channel seen.
        if (queues.get(channelId) === next) queues.delete(channelId);
    });
    queues.set(channelId, next);
}

function displayName(userId: string): string {
    const u = UserStore.getUser(userId);
    return u?.globalName ?? u?.username ?? "Your contact";
}

async function processAnnouncements(channelId: string, messages: ScannedMessage[]) {
    if (!ready) return;
    const peerId = getDmPeerId(channelId);
    if (!peerId || !getMyUserId()) return;

    // Newest valid announcement from the DM peer only. Ours and anyone else's are ignored.
    const announcement = await findNewestAnnouncement(messages, peerId);
    if (!announcement) return;

    const rec = getChannelRecord(channelId);
    const peer = getPeer(peerId);
    const t = onPeerAnnouncement({
        state: rec?.state,
        lastAnnouncementTs: rec?.lastAnnouncementTs,
        peer: peer ? { keyId: peer.current.keyId, verified: peer.current.verified } : undefined,
        announcement
    });
    if (!t.handle) return;

    if (t.storeKey) await setPeerKey(peerId, announcement.publicKey);
    await setChannelState(channelId, peerId, t.state, { lastAnnouncementTs: announcement.timestamp });
    notifyKeysChanged();
    debug("announcement handled", channelId, rec?.state ?? "none", "->", t.state, announcement.keyId);

    if (t.state === "OFFERED" && rec?.state !== "OFFERED") {
        if (settings.store.autoReplyHandshake) {
            // Opt-in: reply automatically. Default is off, a prompt is the normal behaviour.
            await acceptOffer(channelId);
        } else {
            showToast({ text: `${displayName(peerId)} wants to encrypt this DM. Click the lock in the chat bar to review.`, variant: "default" });
        }
    } else if (rec?.state === "PENDING" && (t.state === "KEYED" || t.state === "VERIFIED")) {
        // Sending was blocked while we waited, so say when it works again.
        showToast({ text: `${displayName(peerId)}'s key arrived. Messages in this DM are now encrypted.`, variant: "success" });
    } else if (t.state === "KEY_CHANGED" && rec?.state !== "KEY_CHANGED") {
        showToast({ text: `${displayName(peerId)}'s encryption key changed. Sending is paused until you review it.`, variant: "critical" });
    }
}

function scan(channelId: string, raws: unknown[]) {
    // Every message in every channel passes through here. Only ones that could be a key announcement
    // are worth queueing; the full parse happens later in findNewestAnnouncement.
    const messages = raws
        .map(toScanned)
        .filter((m): m is ScannedMessage => m !== null && m.content.includes(ANNOUNCEMENT_MARKER));
    if (messages.length) enqueue(channelId, () => processAnnouncements(channelId, messages));
}

// ---- Flux handlers (wired in index.tsx) ----

export function handleMessageCreate(e: any) {
    if (!ready || e?.optimistic) return;
    const channelId: string | undefined = e?.channelId ?? e?.message?.channel_id;
    if (channelId) scan(channelId, [e.message]);
}

export function handleLoadMessages(e: any) {
    if (!ready || !e?.channelId || !Array.isArray(e.messages)) return;
    scan(e.channelId, e.messages);
}

export function handleChannelSelect(e: any) {
    if (!ready || !e?.channelId) return;
    // History already in memory when a DM is opened. Anything fetched later arrives via LOAD_MESSAGES_SUCCESS.
    const cached = MessageStore.getMessages(e.channelId);
    const list: unknown[] = (cached as any)?._array ?? [];
    scan(e.channelId, list);
}

