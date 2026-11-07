/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
    BACKUP_VERSION, exportBackup, importBackup, MIN_PASSPHRASE_LENGTH, passphraseStrength, PBKDF2_ITERATIONS
} from "../crypto/backup";
import { generateIdentity } from "../crypto/keys";

const PASS = "correct horse battery staple";

test("backup: round trip of identity (incl. retired keys) and peers", async () => {
    const current = await generateIdentity();
    const old = await generateIdentity();
    const payload = {
        identity: { v: 1, current, retired: [{ ...old, retiredAt: 123 }] },
        peers: { "222": { v: 1, current: { keyId: "k", publicKey: "p", firstSeen: 1, verified: true } } }
    };
    const file = await exportBackup(payload, PASS);
    const parsed = JSON.parse(file);
    assert.equal(parsed.format, "discrypt-backup");
    assert.equal(parsed.v, BACKUP_VERSION);
    assert.equal(parsed.kdf.iterations, PBKDF2_ITERATIONS);
    assert.ok(!file.includes(current.publicKey), "payload must not appear in the clear");
    assert.deepEqual(await importBackup(file, PASS), payload);
});

test("backup: two exports of the same data differ (random salt and iv)", async () => {
    const a = await exportBackup({ x: 1 }, PASS);
    const b = await exportBackup({ x: 1 }, PASS);
    assert.notEqual(JSON.parse(a).kdf.salt, JSON.parse(b).kdf.salt);
    assert.notEqual(JSON.parse(a).ct, JSON.parse(b).ct);
});

test("backup: wrong passphrase fails cleanly", async () => {
    const file = await exportBackup({ secret: true }, PASS);
    await assert.rejects(importBackup(file, "wrong passphrase here"), { code: "BAD_PASSPHRASE" });
});

test("backup: passphrase is normalised (NFKC) so equivalent forms work", async () => {
    const file = await exportBackup({ ok: 1 }, "pässword-pässword");
    assert.deepEqual(await importBackup(file, "pässword-pässword"), { ok: 1 });
});

test("backup: short passphrase is refused on export", async () => {
    await assert.rejects(exportBackup({}, "a".repeat(MIN_PASSPHRASE_LENGTH - 1)), { code: "WEAK_PASSPHRASE" });
});

test("backup: tampering with ciphertext, salt, iv or iterations is detected", async () => {
    const file = JSON.parse(await exportBackup({ a: 1 }, PASS));

    const flip = (s: string) => (s[0] === "A" ? "B" : "A") + s.slice(1);
    const ct = { ...file, ct: flip(file.ct) };
    await assert.rejects(importBackup(JSON.stringify(ct), PASS), { code: "BAD_PASSPHRASE" });

    const salt = { ...file, kdf: { ...file.kdf, salt: flip(file.kdf.salt) } };
    await assert.rejects(importBackup(JSON.stringify(salt), PASS), { code: "BAD_PASSPHRASE" });

    const iv = { ...file, cipher: { ...file.cipher, iv: flip(file.cipher.iv) } };
    await assert.rejects(importBackup(JSON.stringify(iv), PASS), { code: "BAD_PASSPHRASE" });

    // Iteration count is bound into the AAD and also must not be weakened or inflated.
    const more = { ...file, kdf: { ...file.kdf, iterations: PBKDF2_ITERATIONS + 1 } };
    await assert.rejects(importBackup(JSON.stringify(more), PASS), { code: "BAD_PASSPHRASE" });
    const less = { ...file, kdf: { ...file.kdf, iterations: 1000 } };
    await assert.rejects(importBackup(JSON.stringify(less), PASS), { code: "BACKUP_FORMAT" });
    const huge = { ...file, kdf: { ...file.kdf, iterations: 2_000_000_000 } };
    await assert.rejects(importBackup(JSON.stringify(huge), PASS), { code: "BACKUP_FORMAT" });
});

test("backup: unknown version and garbage are format errors, not crashes", async () => {
    const file = JSON.parse(await exportBackup({ a: 1 }, PASS));
    await assert.rejects(importBackup(JSON.stringify({ ...file, v: 2 }), PASS), { code: "BACKUP_FORMAT" });
    await assert.rejects(importBackup("not json", PASS), { code: "BACKUP_FORMAT" });
    await assert.rejects(importBackup("null", PASS), { code: "BACKUP_FORMAT" });
    await assert.rejects(importBackup("{}", PASS), { code: "BACKUP_FORMAT" });
    await assert.rejects(importBackup(JSON.stringify({ ...file, ct: 5 }), PASS), { code: "BACKUP_FORMAT" });
    await assert.rejects(importBackup(JSON.stringify({ ...file, ct: "!!!" }), PASS), { code: "BACKUP_FORMAT" });
});

test("passphrase strength hint", () => {
    assert.equal(passphraseStrength("short").score, 0);
    assert.ok(passphraseStrength("aaaaaaaaaaaaaaaa").score <= 1);
    assert.ok(passphraseStrength("correct horse battery staple 42!").score >= 3);
});
