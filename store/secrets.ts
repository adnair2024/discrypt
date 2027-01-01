/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { dbGet, dbSet } from "./backend";
import { migrate } from "./migrate";

export interface ChannelSecretKey {
    /** base64url, first 8 bytes of SHA-256(domain || key). Travels in each message blob. */
    keyId: string;
    /**
     * The secret as entered or generated, kept so the user can copy it and share it with others. It is
     * as sensitive as the key: anyone with it can read the channel. Local storage only, same trade-off
     * as the identity private key (local compromise is out of scope).
     */
    secret: string;
    /** base64url of the derived 32-byte AES key, so the slow PBKDF2 does not run on every start. */
    key: string;
    addedAt: number;
}

export interface ChannelSecretsRecord {
    v: 1;
    /** Encrypt new messages in this channel. Turning it off keeps the keys, so history stays readable. */
    enabled: boolean;
    /** keyId of the secret used for new messages. */
    current: string;
    /** Every secret ever used here, newest first, so older messages stay readable after a change. */
    keys: ChannelSecretKey[];
    updatedAt: number;
}

let secrets: Record<string, ChannelSecretsRecord> = {};

// ---- synchronous mirror of "which channels are encrypting", used ONLY when this store fails to load.
// IndexedDB can fail while localStorage still works; the send hook then blocks those channels instead
// of sending plaintext. If the mirror cannot be read, callers must assume any channel may be encrypting.
const MIRROR_KEY = "discrypt:encryptingChannels";

function storage(): Storage | undefined {
    try {
        return globalThis.localStorage;
    } catch {
        return undefined;
    }
}

function writeMirror(): void {
    try {
        const ids = Object.entries(secrets).filter(([, r]) => r.enabled).map(([id]) => id);
        storage()?.setItem(MIRROR_KEY, JSON.stringify(ids));
    } catch {
        // best effort
    }
}

/** Channel ids that were encrypting, or undefined if that cannot be determined. */
export function readEncryptingMirror(): string[] | undefined {
    try {
        const s = storage();
        if (!s) return undefined;
        const raw = s.getItem(MIRROR_KEY);
        if (raw === null) return [];
        const v: unknown = JSON.parse(raw);
        return Array.isArray(v) && v.every(x => typeof x === "string") ? v as string[] : undefined;
    } catch {
        return undefined;
    }
}

async function persist(next: Record<string, ChannelSecretsRecord>): Promise<void> {
    await dbSet("channelSecrets", next);
    secrets = next;
    writeMirror();
}

export async function initSecrets(): Promise<void> {
    const stored = await dbGet<Record<string, ChannelSecretsRecord>>("channelSecrets");
    const next: Record<string, ChannelSecretsRecord> = {};
    for (const [id, rec] of Object.entries(stored ?? {})) next[id] = migrate("channel secrets", rec);
    secrets = next;
    writeMirror();
}

export function getChannelSecrets(channelId: string): ChannelSecretsRecord | undefined {
    return secrets[channelId];
}

export function findChannelKey(channelId: string, keyId: string): ChannelSecretKey | undefined {
    return secrets[channelId]?.keys.find(k => k.keyId === keyId);
}

export function currentChannelKey(channelId: string): ChannelSecretKey | undefined {
    const rec = secrets[channelId];
    return rec?.keys.find(k => k.keyId === rec.current);
}

/** Use this secret for the channel from now on and turn encryption on. Older secrets are kept. */
export async function addChannelSecret(
    channelId: string,
    k: { keyId: string; secret: string; key: string; },
    now: number = Date.now()
): Promise<void> {
    const existing = secrets[channelId];
    // Newest first: a secret used again moves back to the front (keeping when it was first added).
    const earlier = existing?.keys.find(x => x.keyId === k.keyId);
    const keys = [earlier ?? { ...k, addedAt: now }, ...(existing?.keys ?? []).filter(x => x.keyId !== k.keyId)];
    await persist({ ...secrets, [channelId]: { v: 1, enabled: true, current: k.keyId, keys, updatedAt: now } });
}

export async function setChannelEncryption(channelId: string, enabled: boolean, now: number = Date.now()): Promise<void> {
    const rec = secrets[channelId];
    if (!rec || rec.enabled === enabled) return;
    await persist({ ...secrets, [channelId]: { ...rec, enabled, updatedAt: now } });
}

/** Forget a channel's secrets entirely. Its old messages become unreadable until a secret is entered again. */
export async function removeChannelSecrets(channelId: string): Promise<void> {
    if (!secrets[channelId]) return;
    const { [channelId]: _gone, ...rest } = secrets;
    void _gone;
    await persist(rest);
}

export function getAllChannelSecrets(): Record<string, ChannelSecretsRecord> {
    return secrets;
}

/** Replace everything (used by backup restore after merging). */
export async function replaceChannelSecrets(next: Record<string, ChannelSecretsRecord>): Promise<void> {
    await persist(next);
}

export function clearSecretsCache(): void {
    secrets = {};
}
