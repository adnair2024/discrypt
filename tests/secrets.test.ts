/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { type Backend, setBackend } from "../store/backend";
import {
    addChannelSecret, clearSecretsCache, currentChannelKey, findChannelKey, getAllChannelSecrets, getChannelSecrets, initSecrets,
    readEncryptingMirror, removeChannelSecrets, replaceChannelSecrets, setChannelEncryption
} from "../store/secrets";

function memoryBackend() {
    const data = new Map<string, unknown>();
    const backend: Backend = {
        get: async <T>(name: string) => (data.has(name) ? structuredClone(data.get(name)) as T : undefined),
        set: async <T>(name: string, value: T) => void data.set(name, structuredClone(value))
    };
    return { backend, data };
}

// A tiny localStorage stand-in (Node has none).
function installLocalStorage(initial: Record<string, string> = {}) {
    const store = new Map(Object.entries(initial));
    (globalThis as Record<string, unknown>).localStorage = {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v)
    };
    return store;
}

let mem: ReturnType<typeof memoryBackend>;
beforeEach(() => {
    mem = memoryBackend();
    setBackend(mem.backend);
    clearSecretsCache();
    installLocalStorage();
});

const k = (id: string) => ({ keyId: id, secret: `secret-${id}`, key: `key-${id}` });

test("secrets: a new secret is current, enables encryption, and is persisted", async () => {
    await initSecrets();
    await addChannelSecret("c1", k("a"), 100);
    const rec = getChannelSecrets("c1")!;
    assert.equal(rec.enabled, true);
    assert.equal(rec.current, "a");
    assert.equal(rec.keys.length, 1);
    assert.equal(currentChannelKey("c1")?.secret, "secret-a");
    assert.ok(mem.data.has("channelSecrets"));

    clearSecretsCache();
    await initSecrets();
    assert.equal(getChannelSecrets("c1")?.current, "a");
});

test("secrets: changing the secret keeps the old one so old messages stay readable", async () => {
    await initSecrets();
    await addChannelSecret("c1", k("a"), 100);
    await addChannelSecret("c1", k("b"), 200);
    const rec = getChannelSecrets("c1")!;
    assert.equal(rec.current, "b");
    assert.deepEqual(rec.keys.map(x => x.keyId), ["b", "a"]);
    assert.equal(findChannelKey("c1", "a")?.key, "key-a");
    assert.equal(findChannelKey("c1", "zzz"), undefined);
    assert.equal(findChannelKey("other", "a"), undefined, "secrets are per channel");

    // re-entering an old secret selects it again without duplicating
    await addChannelSecret("c1", k("a"), 300);
    assert.equal(getChannelSecrets("c1")!.current, "a");
    assert.equal(getChannelSecrets("c1")!.keys.length, 2);
    assert.deepEqual(getChannelSecrets("c1")!.keys.map(x => x.keyId), ["a", "b"], "the secret in use comes first again");
    assert.equal(findChannelKey("c1", "a")?.addedAt, 100, "it keeps the time it was first added");
});

test("secrets: turning encryption off keeps the keys; on again restores; forgetting removes everything", async () => {
    await initSecrets();
    await addChannelSecret("c1", k("a"));
    await setChannelEncryption("c1", false);
    assert.equal(getChannelSecrets("c1")?.enabled, false);
    assert.equal(findChannelKey("c1", "a")?.keyId, "a");
    await setChannelEncryption("c1", true);
    assert.equal(getChannelSecrets("c1")?.enabled, true);

    await setChannelEncryption("nope", true); // unknown channel: no-op
    assert.equal(getChannelSecrets("nope"), undefined);

    await removeChannelSecrets("c1");
    assert.equal(getChannelSecrets("c1"), undefined);
    assert.deepEqual(getAllChannelSecrets(), {});
});

test("secrets: a record from a newer version is refused", async () => {
    mem.data.set("channelSecrets", { c: { v: 3 } });
    await assert.rejects(initSecrets(), /Unsupported channel secrets record version 3/);
});

test("mirror: lists exactly the channels that are encrypting, and follows every change", async () => {
    await initSecrets();
    assert.deepEqual(readEncryptingMirror(), []);
    await addChannelSecret("c1", k("a"));
    await addChannelSecret("c2", k("b"));
    assert.deepEqual(readEncryptingMirror()?.sort(), ["c1", "c2"]);
    await setChannelEncryption("c1", false);
    assert.deepEqual(readEncryptingMirror(), ["c2"]);
    await removeChannelSecrets("c2");
    assert.deepEqual(readEncryptingMirror(), []);
    await replaceChannelSecrets({ c9: { v: 1, enabled: true, current: "z", keys: [{ ...k("z"), addedAt: 1 }], updatedAt: 1 } });
    assert.deepEqual(readEncryptingMirror(), ["c9"]);
});

test("mirror: when it cannot be read the answer is 'unknown', never 'nothing is encrypting'", () => {
    installLocalStorage({ "discrypt:encryptingChannels": "not json" });
    assert.equal(readEncryptingMirror(), undefined);
    installLocalStorage({ "discrypt:encryptingChannels": JSON.stringify({ a: 1 }) });
    assert.equal(readEncryptingMirror(), undefined);
    installLocalStorage({ "discrypt:encryptingChannels": JSON.stringify([1, 2]) });
    assert.equal(readEncryptingMirror(), undefined);
    delete (globalThis as Record<string, unknown>).localStorage;
    assert.equal(readEncryptingMirror(), undefined, "no storage at all");
    installLocalStorage();
    assert.deepEqual(readEncryptingMirror(), [], "a fresh install has no encrypting channels");
});

test("mirror: still correct when the main store fails to load (the case it exists for)", async () => {
    await initSecrets();
    await addChannelSecret("c1", k("a"));
    clearSecretsCache(); // simulate a restart where DataStore then fails
    mem.backend.get = async () => { throw new Error("indexeddb unavailable"); };
    await assert.rejects(initSecrets());
    assert.deepEqual(readEncryptingMirror(), ["c1"], "the send hook can still tell channel c1 was encrypting");
});
