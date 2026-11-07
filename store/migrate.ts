/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

export const CURRENT_RECORD_VERSION = 1;

/**
 * Migration hook, called on every record read from storage. A no-op for v1.
 * A record from a newer version of the plugin throws instead of being guessed at or overwritten.
 */
export function migrate<T extends { v: number; }>(kind: string, record: T): T {
    if (record.v === CURRENT_RECORD_VERSION) return record;
    throw new Error(`Unsupported ${kind} record version ${record.v}`);
}
