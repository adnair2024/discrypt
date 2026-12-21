/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Pure handshake / state machine logic. No Vencord imports, so it is unit tested in plain Node.
//
//   OFF ──enable──▶ PENDING (or KEYED/VERIFIED if we already know their key)
//   PENDING ──peer key──▶ KEYED
//   OFF/OFFERED ──peer key──▶ OFFERED ──accept──▶ KEYED
//   KEYED/VERIFIED ──peer announces a DIFFERENT key──▶ KEY_CHANGED ──acknowledge──▶ KEYED
//   any ──disable──▶ OFF   (keys are retained)

import { toBase64Url } from "../crypto/encoding";
import { computeKeyId } from "../crypto/keys";
import { decodeAnnouncement, parseAnnouncementContent } from "../crypto/wire";
import type { ChannelState } from "../store/channels";

export interface ScannedMessage {
    id: string;
    authorId: string;
    content: string;
    /** Server timestamp in ms. */
    timestamp: number;
}

export interface ParsedAnnouncement {
    /** base64url raw X25519 public key */
    publicKey: string;
    keyId: string;
    isReply: boolean;
    timestamp: number;
    messageId: string;
}

/** Parse the content of one message as a key announcement. Null for anything that is not a valid one. Never throws. */
export async function parseAnnouncement(m: ScannedMessage): Promise<ParsedAnnouncement | null> {
    try {
        const bytes = parseAnnouncementContent(m.content);
        if (!bytes) return null;
        const a = decodeAnnouncement(bytes); // unknown versions / bad lengths throw -> ignored
        return {
            publicKey: toBase64Url(a.publicKey),
            keyId: await computeKeyId(a.publicKey),
            isReply: a.isReply,
            timestamp: m.timestamp,
            messageId: m.id
        };
    } catch {
        return null;
    }
}

function isNewer(a: ParsedAnnouncement, b: ParsedAnnouncement): boolean {
    if (a.timestamp !== b.timestamp) return a.timestamp > b.timestamp;
    try {
        return BigInt(a.messageId) > BigInt(b.messageId); // snowflakes are ordered
    } catch {
        return false;
    }
}

/**
 * Newest valid announcement authored by the DM peer. Announcements from ourselves or anyone else are
 * ignored, as is anything malformed.
 */
export async function findNewestAnnouncement(
    messages: ScannedMessage[],
    peerUserId: string
): Promise<ParsedAnnouncement | null> {
    let best: ParsedAnnouncement | null = null;
    for (const m of messages) {
        if (m.authorId !== peerUserId) continue;
        const a = await parseAnnouncement(m);
        if (a && (!best || isNewer(a, best))) best = a;
    }
    return best;
}

export interface AnnouncementInput {
    state: ChannelState | undefined;
    lastAnnouncementTs: number | undefined;
    /** What we currently know about the peer's key, if anything. */
    peer: { keyId: string; verified: boolean; } | undefined;
    announcement: ParsedAnnouncement;
}

export type Transition =
    | { handle: false; }
    | { handle: true; state: ChannelState; /** replace/insert the peer's key */ storeKey: boolean; };

/** What should happen when the peer's (newest) announcement is seen. Never sends anything by itself. */
export function onPeerAnnouncement(i: AnnouncementInput): Transition {
    const { state, lastAnnouncementTs, peer, announcement: a } = i;

    // Already handled (or older than something handled): ignore. Keeps history scans idempotent.
    if (lastAnnouncementTs !== undefined && a.timestamp <= lastAnnouncementTs) return { handle: false };

    const sameKey = peer?.keyId === a.keyId;
    const storeKey = !sameKey;

    switch (state) {
        case undefined:
        case "OFF":
        case "OFFERED":
            // A prompt, never an automatic reply.
            return { handle: true, state: "OFFERED", storeKey };
        case "PENDING":
            return { handle: true, state: sameKey && peer.verified ? "VERIFIED" : "KEYED", storeKey };
        case "KEYED":
        case "VERIFIED":
            return sameKey
                ? { handle: true, state, storeKey: false }
                : { handle: true, state: "KEY_CHANGED", storeKey: true };
        case "KEY_CHANGED":
            return { handle: true, state: "KEY_CHANGED", storeKey };
        default: {
            const _never: never = state;
            void _never;
            return { handle: false };
        }
    }
}

/** State after the user turns encryption on. We announce either way. */
export function stateOnEnable(peer: { verified: boolean; } | undefined): ChannelState {
    if (!peer) return "PENDING";
    return peer.verified ? "VERIFIED" : "KEYED";
}

/** State after the user accepts an offer (we then send a reply announcement). */
export function stateOnAccept(peer: { verified: boolean; } | undefined): ChannelState {
    return peer?.verified ? "VERIFIED" : "KEYED";
}

/** Verifying is only possible while encryption is on and the key is unchanged-and-reviewed. */
export function canVerify(state: ChannelState | undefined): boolean {
    return state === "KEYED" || state === "VERIFIED";
}

/** KEYED -> VERIFIED. Any other state is returned unchanged (KEY_CHANGED must be reviewed first). */
export function stateOnVerify(state: ChannelState | undefined): ChannelState | undefined {
    return state === "KEYED" ? "VERIFIED" : state;
}

/** VERIFIED -> KEYED. */
export function stateOnRemoveVerification(state: ChannelState | undefined): ChannelState | undefined {
    return state === "VERIFIED" ? "KEYED" : state;
}

/**
 * Whether an offer should warn that the key differs from one the user verified before. True only when
 * the offered (now current) key is unverified and an earlier key was verified. A peer re-offering the
 * key the user already verified, for example after encryption was switched off, is not a change.
 */
export function offerReplacesVerifiedKey(
    peer: { current: { verified: boolean; }; previous: Array<{ wasVerified?: boolean; }>; } | undefined
): boolean {
    return !!peer && !peer.current.verified && peer.previous.some(k => k.wasVerified);
}
