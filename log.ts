/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Logger } from "@utils/Logger";

import { settings } from "./settings";

export const logger = new Logger("Discrypt");

/** Gated behind the debug setting. Never pass plaintext, private keys, shared secrets or derived keys. */
export function debug(...args: unknown[]): void {
    if (settings.store.debug) logger.debug(...args);
}
