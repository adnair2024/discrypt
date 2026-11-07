/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { IV_LENGTH, TAG_LENGTH } from "./aead";
import { type Bytes, concatBytes, fromBase64Url, toBase64Url } from "./encoding";
import { DiscryptError, UnsupportedVersionError } from "./errors";
import { KEY_ID_LENGTH, PUBLIC_KEY_LENGTH } from "./keys";

export const WIRE_VERSION = 0x01;
export const TYPE_MESSAGE = 0x01;
export const TYPE_ANNOUNCEMENT = 0x02;

/** version + type + senderKeyId + recipientKeyId + iv */
export const MESSAGE_HEADER_LENGTH = 2 + KEY_ID_LENGTH * 2 + IV_LENGTH; // 30
export const MESSAGE_OVERHEAD = MESSAGE_HEADER_LENGTH + TAG_LENGTH; // 46

export const DEFAULT_FALLBACK_TEXT = "🔒 Encrypted with Discrypt";
export const ANNOUNCEMENT_LINE = "🔑 Discrypt key exchange — install Discrypt to chat encrypted";
export const MESSAGE_MARKER = "DC1:";
export const ANNOUNCEMENT_MARKER = "DCK1:";
export const DEFAULT_MESSAGE_LIMIT = 2000;

// ---------------------------------------------------------------- messages (type 0x01)

export interface MessageBlob {
    senderKeyId: Bytes;
    recipientKeyId: Bytes;
    iv: Bytes;
    /** Ciphertext including the 16-byte GCM tag. */
    ciphertext: Bytes;
}

export function encodeMessageBlob(b: MessageBlob): Bytes {
    if (b.senderKeyId.length !== KEY_ID_LENGTH || b.recipientKeyId.length !== KEY_ID_LENGTH) {
        throw new DiscryptError("MALFORMED", "Key ids must be 8 bytes");
    }
    if (b.iv.length !== IV_LENGTH) throw new DiscryptError("MALFORMED", "IV must be 12 bytes");
    return concatBytes(Uint8Array.of(WIRE_VERSION, TYPE_MESSAGE), b.senderKeyId, b.recipientKeyId, b.iv, b.ciphertext);
}

/** Throws UnsupportedVersionError for unknown versions (checked first; nothing else is parsed), MALFORMED otherwise. */
export function decodeMessageBlob(bytes: Uint8Array): MessageBlob {
    if (bytes.length < 1) throw new DiscryptError("MALFORMED", "Empty blob");
    if (bytes[0] !== WIRE_VERSION) throw new UnsupportedVersionError(bytes[0]);
    if (bytes.length < MESSAGE_OVERHEAD) throw new DiscryptError("MALFORMED", "Blob too short");
    if (bytes[1] !== TYPE_MESSAGE) throw new DiscryptError("MALFORMED", "Not a message blob");

    let o = 2;
    const senderKeyId = bytes.slice(o, o += KEY_ID_LENGTH);
    const recipientKeyId = bytes.slice(o, o += KEY_ID_LENGTH);
    const iv = bytes.slice(o, o += IV_LENGTH);
    const ciphertext = bytes.slice(o);
    return { senderKeyId, recipientKeyId, iv, ciphertext };
}

/** Keep the user-configurable fallback text on a single line. */
export function normalizeFallbackText(text: string): string {
    const t = text.replace(/\s+/g, " ").trim();
    return t || DEFAULT_FALLBACK_TEXT;
}

export function fallbackLine(fallbackText: string): string {
    return `-# ${normalizeFallbackText(fallbackText)}`;
}

export function formatMessageContent(fallbackText: string, blob: Uint8Array): string {
    return `${fallbackLine(fallbackText)}\n||${MESSAGE_MARKER}${toBase64Url(blob)}||`;
}

// The whole message must be: optional "-# " subtext line, then the spoiler. Anything else
// (including the marker inside a code block or surrounded by other text) is not ours.
const MESSAGE_RE = /^(?:-# [^\n]*\n)?\|\|DC1:([A-Za-z0-9_-]+)\|\|$/;
const ANNOUNCEMENT_RE = /^(?:-# [^\n]*\n)?\|\|DCK1:([A-Za-z0-9_-]+)\|\|$/;

/** Returns the raw blob bytes, or null if this is not a (well-formed) Discrypt message. Never throws. */
export function parseMessageContent(content: string): Bytes | null {
    return parseWith(MESSAGE_RE, content);
}

function parseWith(re: RegExp, content: string): Bytes | null {
    const m = re.exec(content.trim());
    if (!m) return null;
    try {
        return fromBase64Url(m[1]);
    } catch {
        return null;
    }
}

/**
 * Largest plaintext (UTF-8 bytes) whose wire content still fits under `limit` characters,
 * computed from the actual fallback line.
 */
export function maxPlaintextBytes(fallbackText: string, limit: number = DEFAULT_MESSAGE_LIMIT): number {
    const fixed = `${fallbackLine(fallbackText)}\n||${MESSAGE_MARKER}`.length + 2; // + closing ||
    const availableChars = limit - fixed;
    if (availableChars <= 0) return 0;
    // Unpadded base64url: 4 chars carry 3 bytes, 3 chars carry 2, 2 chars carry 1.
    const blobBytes = Math.floor(availableChars * 3 / 4);
    return Math.max(0, blobBytes - MESSAGE_OVERHEAD);
}

// ---------------------------------------------------------------- announcements (type 0x02)

export interface Announcement {
    publicKey: Bytes;
    isReply: boolean;
}

export function encodeAnnouncement(a: { publicKey: Uint8Array; isReply: boolean; }): Bytes {
    if (a.publicKey.length !== PUBLIC_KEY_LENGTH) throw new DiscryptError("MALFORMED", "Public key must be 32 bytes");
    return concatBytes(Uint8Array.of(WIRE_VERSION, TYPE_ANNOUNCEMENT, a.isReply ? 1 : 0), a.publicKey);
}

export function decodeAnnouncement(bytes: Uint8Array): Announcement {
    if (bytes.length < 1) throw new DiscryptError("MALFORMED", "Empty blob");
    if (bytes[0] !== WIRE_VERSION) throw new UnsupportedVersionError(bytes[0]);
    if (bytes.length !== 3 + PUBLIC_KEY_LENGTH) throw new DiscryptError("MALFORMED", "Bad announcement length");
    if (bytes[1] !== TYPE_ANNOUNCEMENT) throw new DiscryptError("MALFORMED", "Not an announcement");
    return { isReply: (bytes[2] & 1) === 1, publicKey: bytes.slice(3) };
}

export function formatAnnouncementContent(blob: Uint8Array): string {
    return `-# ${ANNOUNCEMENT_LINE}\n||${ANNOUNCEMENT_MARKER}${toBase64Url(blob)}||`;
}

export function parseAnnouncementContent(content: string): Bytes | null {
    return parseWith(ANNOUNCEMENT_RE, content);
}
