/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { generateIdentity, type IdentityKey, verifyIdentity } from "../crypto/keys";
import { dbGet, dbSet } from "./backend";
import { migrate } from "./migrate";

export interface RetiredIdentityKey extends IdentityKey {
    retiredAt: number;
}

export interface IdentityRecord {
    v: 1;
    current: IdentityKey;
    /** Old keys are kept after a reset so old messages stay readable. */
    retired: RetiredIdentityKey[];
}

let record: IdentityRecord | undefined;

/** Loads the identity, creating one on first run. Never silently replaces a stored identity that fails validation. */
export async function initIdentity(): Promise<void> {
    let stored = await dbGet<IdentityRecord>("identity");
    if (stored) {
        stored = migrate("identity", stored);
        if (!await verifyIdentity(stored.current)) {
            throw new Error("Stored Discrypt identity is inconsistent; refusing to replace it");
        }
    } else {
        stored = { v: 1, current: await generateIdentity(), retired: [] };
        await dbSet("identity", stored);
    }
    record = stored;
}

export function getIdentity(): IdentityRecord {
    if (!record) throw new Error("Discrypt identity not loaded");
    return record;
}

/** The current key or any retired key with this id. */
export function findMyKey(keyId: string): IdentityKey | undefined {
    const id = getIdentity();
    if (id.current.keyId === keyId) return id.current;
    return id.retired.find(k => k.keyId === keyId);
}

/** Retire the current key (kept for decrypting history) and generate a new one. */
export async function resetIdentity(now: number = Date.now()): Promise<void> {
    const old = getIdentity();
    const next: IdentityRecord = {
        v: 1,
        current: await generateIdentity(now),
        retired: [{ ...old.current, retiredAt: now }, ...old.retired]
    };
    await dbSet("identity", next);
    record = next;
}

/** Replace the whole record (used by backup restore after merging). */
export async function replaceIdentity(next: IdentityRecord): Promise<void> {
    await dbSet("identity", next);
    record = next;
}

export function clearIdentityCache(): void {
    record = undefined;
}
