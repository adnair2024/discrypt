/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/** Small LRU cache (Map keeps insertion order). In-memory only: decrypted plaintext is never persisted. */
export class LruCache<V> {
    private readonly map = new Map<string, V>();
    private readonly capacity: number;

    constructor(capacity: number) {
        this.capacity = Math.max(1, capacity);
    }

    get(key: string): V | undefined {
        const value = this.map.get(key);
        if (value === undefined) return undefined;
        this.map.delete(key);
        this.map.set(key, value);
        return value;
    }

    set(key: string, value: V): void {
        this.map.delete(key);
        this.map.set(key, value);
        while (this.map.size > this.capacity) {
            const oldest = this.map.keys().next().value;
            if (oldest === undefined) break;
            this.map.delete(oldest);
        }
    }

    clear(): void {
        this.map.clear();
    }

    get size(): number {
        return this.map.size;
    }
}

export const DEFAULT_CACHE_SIZE = 2000;

export interface DecryptedEntry {
    text: string;
    verified: boolean;
    /** Encrypted with a shared channel secret (anyone with the secret can read it). */
    shared?: boolean;
}

/** messageId + editedTimestamp -> decrypted text. Cleared on stop and whenever keys change. */
export const decryptedCache = new LruCache<DecryptedEntry>(DEFAULT_CACHE_SIZE);

const keyListeners = new Set<() => void>();

/** Components subscribe so they re-decrypt after a key was added or changed. */
export function onKeysChanged(listener: () => void): () => void {
    keyListeners.add(listener);
    return () => void keyListeners.delete(listener);
}

export function notifyKeysChanged(): void {
    decryptedCache.clear();
    for (const l of keyListeners) {
        try {
            l();
        } catch {
            // a broken subscriber must not stop the others
        }
    }
}
