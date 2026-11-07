/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";

// The only place that touches DataStore. Every record name is prefixed `discrypt:`.
const PREFIX = "discrypt:";

export function dbGet<T>(name: string): Promise<T | undefined> {
    return DataStore.get<T>(PREFIX + name);
}

export function dbSet<T>(name: string, value: T): Promise<void> {
    return DataStore.set(PREFIX + name, value);
}
