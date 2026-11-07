/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { DiscryptError } from "./errors";

/** Uint8Array that is guaranteed to be backed by a plain ArrayBuffer (accepted by Web Crypto as BufferSource). */
export type Bytes = Uint8Array<ArrayBuffer>;

const B64URL_RE = /^[A-Za-z0-9_-]*$/;

/** base64url, no padding. */
export function toBase64Url(bytes: Uint8Array): string {
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
        bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Strict base64url decode (no padding, URL alphabet only, canonical encoding only).
 * Throws MALFORMED on anything else, so one blob has exactly one valid string form.
 */
export function fromBase64Url(s: string): Bytes {
    if (!B64URL_RE.test(s) || s.length % 4 === 1) {
        throw new DiscryptError("MALFORMED", "Invalid base64url");
    }
    const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4);
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    if (toBase64Url(out) !== s) {
        throw new DiscryptError("MALFORMED", "Non-canonical base64url");
    }
    return out;
}

export function utf8Encode(s: string): Bytes {
    return new TextEncoder().encode(s);
}

/** Fatal decode: invalid UTF-8 throws MALFORMED instead of producing U+FFFD. */
export function utf8Decode(bytes: Uint8Array): string {
    try {
        return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
        throw new DiscryptError("MALFORMED", "Invalid UTF-8");
    }
}

export function concatBytes(...parts: Uint8Array[]): Bytes {
    let total = 0;
    for (const p of parts) total += p.length;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const p of parts) {
        out.set(p, offset);
        offset += p.length;
    }
    return out;
}

/** Byte-wise compare (do not compare encodings as strings). Not security critical here, but no early exit. */
export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
    return diff === 0;
}

export function randomBytes(length: number): Bytes {
    // Only crypto.getRandomValues, never Math.random.
    return crypto.getRandomValues(new Uint8Array(length));
}
