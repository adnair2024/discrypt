/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { type Bytes, concatBytes, fromBase64Url, randomBytes, toBase64Url, utf8Decode, utf8Encode } from "./encoding";
import { DiscryptError } from "./errors";

export const BACKUP_VERSION = 1;
export const BACKUP_FORMAT = "discrypt-backup";
export const PBKDF2_ITERATIONS = 600_000;
export const MIN_PASSPHRASE_LENGTH = 12;
const SALT_LENGTH = 16;
const IV_LENGTH = 12;
// Reject files asking for an absurd or weakened work factor.
const MAX_ITERATIONS = 10_000_000;

interface BackupFile {
    format: typeof BACKUP_FORMAT;
    v: number;
    kdf: { alg: "PBKDF2-HMAC-SHA-256"; iterations: number; salt: string; };
    cipher: { alg: "AES-256-GCM"; iv: string; };
    ct: string;
}

export interface PassphraseStrength {
    /** 0 (unusable) to 4 (strong). Rough heuristic for a UI hint, not a guarantee. */
    score: 0 | 1 | 2 | 3 | 4;
    label: string;
}

export function passphraseStrength(passphrase: string): PassphraseStrength {
    const p = passphrase.normalize("NFKC");
    if (p.length < MIN_PASSPHRASE_LENGTH) return { score: 0, label: `Too short (minimum ${MIN_PASSPHRASE_LENGTH} characters)` };
    const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter(r => r.test(p)).length;
    const unique = new Set(p).size;
    let score = 1;
    if (p.length >= 16) score++;
    if (classes >= 3) score++;
    if (p.length >= 20 && unique >= 10) score++;
    if (unique < 6) score = 1;
    const labels = ["Too short", "Weak", "Okay", "Good", "Strong"];
    return { score: score as PassphraseStrength["score"], label: labels[score] };
}

function normalizePassphrase(passphrase: string): Bytes {
    return utf8Encode(passphrase.normalize("NFKC"));
}

async function deriveBackupKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
    const base = await crypto.subtle.importKey("raw", normalizePassphrase(passphrase), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey(
        { name: "PBKDF2", hash: "SHA-256", salt: salt as Bytes, iterations },
        base,
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"]
    );
}

/** Binds the format, version and work factor to the ciphertext. */
function backupAad(version: number, iterations: number): Bytes {
    const it = new Uint8Array(4);
    new DataView(it.buffer).setUint32(0, iterations);
    return concatBytes(utf8Encode(BACKUP_FORMAT), Uint8Array.of(0, version), it);
}

/** Encrypt any JSON-serialisable payload (identity incl. retired keys, peers) into a `.discrypt-backup` file body. */
export async function exportBackup<T extends object>(data: T, passphrase: string): Promise<string> {
    if (passphrase.normalize("NFKC").length < MIN_PASSPHRASE_LENGTH) {
        throw new DiscryptError("WEAK_PASSPHRASE", `Passphrase must be at least ${MIN_PASSPHRASE_LENGTH} characters`);
    }
    const salt = randomBytes(SALT_LENGTH);
    const iv = randomBytes(IV_LENGTH);
    const key = await deriveBackupKey(passphrase, salt, PBKDF2_ITERATIONS);
    const ct = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv, additionalData: backupAad(BACKUP_VERSION, PBKDF2_ITERATIONS), tagLength: 128 },
        key,
        utf8Encode(JSON.stringify(data))
    );
    const file: BackupFile = {
        format: BACKUP_FORMAT,
        v: BACKUP_VERSION,
        kdf: { alg: "PBKDF2-HMAC-SHA-256", iterations: PBKDF2_ITERATIONS, salt: toBase64Url(salt) },
        cipher: { alg: "AES-256-GCM", iv: toBase64Url(iv) },
        ct: toBase64Url(new Uint8Array(ct))
    };
    return JSON.stringify(file);
}

function parseBackupFile(text: string): BackupFile {
    let raw: unknown;
    try {
        raw = JSON.parse(text);
    } catch {
        throw new DiscryptError("BACKUP_FORMAT", "Not a Discrypt backup file");
    }
    const f = raw as Partial<BackupFile> | null;
    if (!f || typeof f !== "object" || f.format !== BACKUP_FORMAT || typeof f.v !== "number") {
        throw new DiscryptError("BACKUP_FORMAT", "Not a Discrypt backup file");
    }
    if (f.v !== BACKUP_VERSION) {
        throw new DiscryptError("BACKUP_FORMAT", `Unsupported backup version ${f.v}`);
    }
    if (
        f.kdf?.alg !== "PBKDF2-HMAC-SHA-256" || typeof f.kdf.salt !== "string" || typeof f.kdf.iterations !== "number" ||
        f.cipher?.alg !== "AES-256-GCM" || typeof f.cipher.iv !== "string" || typeof f.ct !== "string"
    ) {
        throw new DiscryptError("BACKUP_FORMAT", "Corrupt backup file");
    }
    if (!Number.isInteger(f.kdf.iterations) || f.kdf.iterations < PBKDF2_ITERATIONS || f.kdf.iterations > MAX_ITERATIONS) {
        throw new DiscryptError("BACKUP_FORMAT", "Unacceptable key derivation parameters");
    }
    return f as BackupFile;
}

/**
 * Decrypt a backup. A wrong passphrase and a tampered file are indistinguishable by design and both
 * throw BAD_PASSPHRASE. The caller must validate the shape of the returned payload and must not
 * overwrite a different current identity without explicit user confirmation.
 */
export async function importBackup<T>(fileText: string, passphrase: string): Promise<T> {
    const f = parseBackupFile(fileText);
    let salt: Bytes, iv: Bytes, ct: Bytes;
    try {
        salt = fromBase64Url(f.kdf.salt);
        iv = fromBase64Url(f.cipher.iv);
        ct = fromBase64Url(f.ct);
    } catch {
        throw new DiscryptError("BACKUP_FORMAT", "Corrupt backup file");
    }
    if (salt.length !== SALT_LENGTH || iv.length !== IV_LENGTH) {
        throw new DiscryptError("BACKUP_FORMAT", "Corrupt backup file");
    }

    const key = await deriveBackupKey(passphrase, salt, f.kdf.iterations);
    let plain: Bytes;
    try {
        plain = new Uint8Array(await crypto.subtle.decrypt(
            { name: "AES-GCM", iv, additionalData: backupAad(f.v, f.kdf.iterations), tagLength: 128 },
            key,
            ct
        ));
    } catch {
        throw new DiscryptError("BAD_PASSPHRASE", "Wrong passphrase or damaged backup");
    }
    try {
        return JSON.parse(utf8Decode(plain)) as T;
    } catch {
        throw new DiscryptError("BACKUP_FORMAT", "Corrupt backup contents");
    }
}
