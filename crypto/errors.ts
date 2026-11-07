/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

export type DiscryptErrorCode =
    | "MALFORMED"
    | "UNSUPPORTED_VERSION"
    | "AUTH_FAILED"
    | "INVALID_KEY"
    | "TOO_LONG"
    | "WEAK_PASSPHRASE"
    | "BAD_PASSPHRASE"
    | "BACKUP_FORMAT";

export class DiscryptError extends Error {
    readonly code: DiscryptErrorCode;

    constructor(code: DiscryptErrorCode, message: string) {
        super(message);
        this.name = "DiscryptError";
        this.code = code;
    }
}

/** Thrown for any wire version we do not know. Callers must NOT try to parse such blobs. */
export class UnsupportedVersionError extends DiscryptError {
    readonly version: number;

    constructor(version: number) {
        super("UNSUPPORTED_VERSION", `Unsupported Discrypt version ${version}`);
        this.name = "UnsupportedVersionError";
        this.version = version;
    }
}
