/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Storage seam for the typed store modules. No Vencord imports, so the stores can be unit tested
// with an in-memory backend. The real backend (DataStore) lives in db.ts and is installed at start.

export interface Backend {
    get<T>(name: string): Promise<T | undefined>;
    set<T>(name: string, value: T): Promise<void>;
}

let backend: Backend | undefined;

export function setBackend(b: Backend | undefined): void {
    backend = b;
}

function need(): Backend {
    if (!backend) throw new Error("Discrypt storage backend not set");
    return backend;
}

export const dbGet = <T>(name: string): Promise<T | undefined> => need().get<T>(name);
export const dbSet = <T>(name: string, value: T): Promise<void> => need().set(name, value);
