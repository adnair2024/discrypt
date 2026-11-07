/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Shared channel secrets, for server channels. Everyone who should read a channel enters the same
// secret; the key is derived from it with PBKDF2 and a per-channel salt. There is no per-member key
// exchange or verification: ANYONE WITH THE SECRET CAN READ EVERYTHING ENCRYPTED WITH IT.
//
// Anyone in a public server can read the ciphertext and try to guess the secret offline, so secrets
// must be strong: generate one (150 bits) or use a long passphrase.

import { buildChannelAad, decryptText, encryptText } from "./aead";
import { type Bytes, concatBytes, fromBase64Url, randomBytes, toBase64Url, utf8Encode } from "./encoding";
import { DiscryptError } from "./errors";
import { KEY_ID_LENGTH } from "./keys";
import {
    CHANNEL_MESSAGE_OVERHEAD, decodeChannelBlob, encodeChannelBlob, maxPlaintextBytes, TYPE_CHANNEL_MESSAGE, WIRE_VERSION
} from "./wire";

export const CHANNEL_KDF_ITERATIONS = 600_000;
export const MIN_SECRET_LENGTH = 16;

// 32 symbols without the look-alikes I, O, 0, 1: exactly 5 bits per character.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const GENERATED_GROUPS = 6;
const GENERATED_GROUP_LENGTH = 5;
const GENERATED_LENGTH = GENERATED_GROUPS * GENERATED_GROUP_LENGTH; // 30 chars = 150 bits
const GENERATED_RE = new RegExp(`^[${ALPHABET}]{${GENERATED_LENGTH}}$`);

/** A random secret like `7K2QM-9XD4F-...` (30 characters, 150 bits). Only crypto.getRandomValues is used. */
export function generateChannelSecret(): string {
    const bytes = randomBytes(GENERATED_LENGTH);
    const chars = Array.from(bytes, b => ALPHABET[b & 31]); // 256 % 32 == 0, so this is unbiased
    const groups: string[] = [];
    for (let i = 0; i < chars.length; i += GENERATED_GROUP_LENGTH) groups.push(chars.slice(i, i + GENERATED_GROUP_LENGTH).join(""));
    return groups.join("-");
}

/**
 * Canonical form of a secret. A generated secret may be typed with or without dashes/spaces and in any
 * case; anything else is a passphrase and is only trimmed and NFKC-normalised.
 */
export function normalizeSecret(input: string): string {
    const compact = input.normalize("NFKC").replace(/[\s-]/g, "").toUpperCase();
    return GENERATED_RE.test(compact) ? compact : input.normalize("NFKC").trim();
}

export function isGeneratedSecret(input: string): boolean {
    return GENERATED_RE.test(input.normalize("NFKC").replace(/[\s-]/g, "").toUpperCase());
}

/** How a secret is stored and shown: a generated one as dash-separated groups, a passphrase as typed (trimmed). */
export function displaySecret(input: string): string {
    const s = normalizeSecret(input);
    if (!isGeneratedSecret(s)) return s;
    return (s.match(new RegExp(`.{${GENERATED_GROUP_LENGTH}}`, "g")) ?? [s]).join("-");
}

export interface SecretCheck {
    ok: boolean;
    reason?: string;
}

/** Generated secrets always pass; a typed one must be long and varied enough to resist offline guessing. */
export function checkSecretStrength(input: string): SecretCheck {
    const s = normalizeSecret(input);
    // The shape of a generated secret is not enough: 30 identical letters match it too. A random one
    // (150 bits over 32 symbols) always has far more than 10 distinct symbols.
    if (isGeneratedSecret(input) && new Set(s).size >= 10) return { ok: true };
    if (s.length < MIN_SECRET_LENGTH) return { ok: false, reason: `Use at least ${MIN_SECRET_LENGTH} characters, or generate a secret.` };
    if (new Set(s).size < 8) return { ok: false, reason: "That is too repetitive. Use more varied characters, or generate a secret." };
    return { ok: true };
}

const KEY_ID_DOMAIN = utf8Encode("discrypt-channel-key-id-v1");

/** First 8 bytes of SHA-256(domain || key), base64url. Identifies a secret without revealing the key. */
export async function channelKeyId(keyBytes: Uint8Array): Promise<string> {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", concatBytes(KEY_ID_DOMAIN, keyBytes)));
    return toBase64Url(digest.subarray(0, KEY_ID_LENGTH));
}

/** Derive the 32-byte channel key from a secret. Deterministic: everyone with the secret gets the same key. */
export async function deriveChannelKey(
    secret: string,
    channelId: string,
    iterations: number = CHANNEL_KDF_ITERATIONS
): Promise<{ keyBytes: Bytes; keyId: string; }> {
    const normalized = normalizeSecret(secret);
    if (!normalized) throw new DiscryptError("WEAK_PASSPHRASE", "Empty secret");
    const base = await crypto.subtle.importKey("raw", utf8Encode(normalized), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits(
        { name: "PBKDF2", hash: "SHA-256", salt: utf8Encode(`discrypt/v1/channel/${channelId}`), iterations },
        base,
        256
    );
    const keyBytes = new Uint8Array(bits);
    return { keyBytes, keyId: await channelKeyId(keyBytes) };
}

/** AES-256-GCM key from the derived bytes. Non-extractable. */
export function importChannelKey(keyBytes: Uint8Array): Promise<CryptoKey> {
    if (keyBytes.length !== 32) throw new DiscryptError("INVALID_KEY", "Channel key must be 32 bytes");
    return crypto.subtle.importKey("raw", keyBytes as Bytes, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export interface SealChannelParams {
    key: CryptoKey;
    plaintext: string;
    channelId: string;
    senderUserId: string;
    /** base64url secret id as stored */
    secretId: string;
    /** If set, throws TOO_LONG when the resulting content would not fit. */
    fallbackText?: string;
    limit?: number;
}

export async function sealChannelMessage(p: SealChannelParams): Promise<Bytes> {
    if (p.fallbackText !== undefined) {
        const max = maxPlaintextBytes(p.fallbackText, p.limit, CHANNEL_MESSAGE_OVERHEAD);
        const len = utf8Encode(p.plaintext).length;
        if (len > max) throw new DiscryptError("TOO_LONG", `Message too long to encrypt (${len}/${max})`);
    }
    const secretId = fromBase64Url(p.secretId);
    const aad = buildChannelAad({ version: WIRE_VERSION, type: TYPE_CHANNEL_MESSAGE, channelId: p.channelId, senderUserId: p.senderUserId, secretId });
    const { iv, ciphertext } = await encryptText(p.key, p.plaintext, aad);
    return encodeChannelBlob({ secretId, iv, ciphertext });
}

export interface OpenChannelParams {
    key: CryptoKey;
    blob: Uint8Array;
    /** From the Discord message itself, never from the blob. */
    channelId: string;
    /** From the Discord message author, never from the blob. */
    senderUserId: string;
}

export async function openChannelMessage(p: OpenChannelParams): Promise<string> {
    const b = decodeChannelBlob(p.blob);
    const aad = buildChannelAad({ version: WIRE_VERSION, type: TYPE_CHANNEL_MESSAGE, channelId: p.channelId, senderUserId: p.senderUserId, secretId: b.secretId });
    return decryptText(p.key, b.iv, b.ciphertext, aad);
}
