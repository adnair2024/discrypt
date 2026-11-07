/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { showToast } from "@webpack/common";

/** Show an error as a toast. Messages come from our own errors; nothing secret is ever put in them. */
export function reportError(e: unknown): void {
    const message = e instanceof Error ? e.message : "Something went wrong";
    showToast({ text: `Discrypt: ${message}`, variant: "critical" });
}
