/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { type Bytes, fromBase64Url, toBase64Url } from "./encoding";
import { DiscryptError } from "./errors";

export const PUBLIC_KEY_LENGTH = 32;
export const KEY_ID_LENGTH = 8;

export interface IdentityKey {
    /** base64url of the first 8 bytes of SHA-256(raw public key). */
    keyId: string;
    /** base64url of the raw 32-byte X25519 public key. */
    publicKey: string;
    /**
     * The private key is stored as an extractable JWK. Trade-off: it has to be extractable so the
     * user can export a passphrase-protected backup. Anyone who can read the local DataStore (i.e.
     * malware on the machine) can read it, which the threat model explicitly does not cover.
     */
    privateJwk: JsonWebKey;
    createdAt: number;
}

export async function computeKeyId(rawPublicKey: Uint8Array): Promise<string> {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", rawPublicKey as Bytes));
    return toBase64Url(digest.subarray(0, KEY_ID_LENGTH));
}

/** Full SHA-256 of the raw public key as 8 groups of 8 hex digits, for display in settings. */
export async function computeFingerprint(rawPublicKey: Uint8Array): Promise<string> {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", rawPublicKey as Bytes));
    const hex = Array.from(digest, b => b.toString(16).padStart(2, "0")).join("");
    return hex.match(/.{8}/g)!.join(" ");
}

export async function generateIdentity(now: number = Date.now()): Promise<IdentityKey> {
    const pair = await crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"]) as CryptoKeyPair;
    const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
    const privateJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
    return {
        keyId: await computeKeyId(raw),
        publicKey: toBase64Url(raw),
        privateJwk,
        createdAt: now
    };
}

export function importPrivateKey(jwk: JsonWebKey): Promise<CryptoKey> {
    return crypto.subtle.importKey("jwk", jwk, { name: "X25519" }, false, ["deriveBits"]);
}

export function importPublicKey(raw: Uint8Array): Promise<CryptoKey> {
    if (raw.length !== PUBLIC_KEY_LENGTH) {
        throw new DiscryptError("INVALID_KEY", `Public key must be ${PUBLIC_KEY_LENGTH} bytes`);
    }
    return crypto.subtle.importKey("raw", raw as Bytes, { name: "X25519" }, true, []);
}

/** Decode a stored base64url key id into its 8 wire bytes. */
export function keyIdToBytes(keyId: string): Bytes {
    const bytes = fromBase64Url(keyId);
    if (bytes.length !== KEY_ID_LENGTH) {
        throw new DiscryptError("INVALID_KEY", `Key id must be ${KEY_ID_LENGTH} bytes`);
    }
    return bytes;
}

export function keyIdFromBytes(bytes: Uint8Array): string {
    return toBase64Url(bytes);
}

/** Check that the stored JWK still matches the stored public key and key id (sanity check on import/restore). */
export async function verifyIdentity(identity: IdentityKey): Promise<boolean> {
    try {
        const raw = fromBase64Url(identity.publicKey);
        if (identity.privateJwk.x !== identity.publicKey) return false;
        if (raw.length !== PUBLIC_KEY_LENGTH) return false;
        return (await computeKeyId(raw)) === identity.keyId;
    } catch {
        return false;
    }
}
