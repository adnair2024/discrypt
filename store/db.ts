/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";

import type { Backend } from "./backend";

// The only file that touches DataStore. Every record name is prefixed `discrypt:`.
const PREFIX = "discrypt:";

export const dataStoreBackend: Backend = {
    get: <T>(name: string) => DataStore.get<T>(PREFIX + name),
    set: <T>(name: string, value: T) => DataStore.set(PREFIX + name, value)
};
