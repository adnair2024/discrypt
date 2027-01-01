/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Ashwin Nair and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Paragraph } from "@components/Paragraph";
import { confirmAction } from "@utils/discord";
import { chooseFile, saveFile } from "@utils/web";
import { Modal, openModal, showToast, TextInput, useState } from "@webpack/common";

import { exportBackup, importBackup, MIN_PASSPHRASE_LENGTH, passphraseStrength } from "../crypto/backup";
import { applyBackup } from "../discord/actions";
import { getIdentity } from "../store/identity";
import { getAllPeers } from "../store/peers";
import { getAllChannelSecrets } from "../store/secrets";
import { type BackupData, makeBackupData, validateBackupData } from "../store/snapshot";

interface DialogProps {
    onError: (e: unknown) => void;
    transitionState: number;
    onClose(): void;
}

const muted = { color: "var(--text-muted, #949ba4)", fontSize: "0.85rem" } as const;
const column = { display: "flex", flexDirection: "column", gap: 10 } as const;

// ------------------------------------------------------------------ export

function ExportModal({ onError, ...modal }: DialogProps) {
    const [pass, setPass] = useState("");
    const [again, setAgain] = useState("");
    const [busy, setBusy] = useState(false);

    const strength = passphraseStrength(pass);
    const valid = strength.score > 0 && pass === again;

    const run = async () => {
        setBusy(true);
        try {
            const file = await exportBackup(makeBackupData(getIdentity(), getAllPeers(), getAllChannelSecrets()), pass);
            const day = new Date().toISOString().slice(0, 10);
            saveFile(new File([file], `discrypt-${day}.discrypt-backup`, { type: "application/json" }));
            showToast({ text: "Discrypt backup exported", variant: "success" });
            modal.onClose();
        } catch (e) {
            setBusy(false);
            onError(e);
        }
    };

    return (
        <Modal
            {...modal}
            size="md"
            title="Export key backup"
            subtitle="Protected with a passphrase"
            actions={[
                { text: busy ? "Encrypting…" : "Export backup", variant: "primary", disabled: !valid || busy, onClick: run },
                { text: "Cancel", variant: "secondary", onClick: modal.onClose }
            ]}
        >
            <div style={column}>
                <Paragraph>
                    The backup holds your Discrypt keys, including old ones, and who you have verified. Without a backup,
                    losing this device means losing the ability to read your encrypted history. Keep the file somewhere safe:
                    anyone with the file and the passphrase can read your encrypted chats.
                </Paragraph>
                <TextInput type="password" value={pass} onChange={setPass} placeholder={`Passphrase (at least ${MIN_PASSPHRASE_LENGTH} characters)`} />
                {pass && <span style={muted}>Strength: {strength.label}</span>}
                <TextInput type="password" value={again} onChange={setAgain} placeholder="Repeat passphrase" />
                {again && pass !== again && <span style={{ color: "var(--status-danger, #f23f43)", fontSize: "0.85rem" }}>The passphrases don't match</span>}
            </div>
        </Modal>
    );
}

export function openExportDialog(onError: (e: unknown) => void) {
    return openModal(props => <ExportModal {...props} onError={onError} />);
}

// ------------------------------------------------------------------ import

/** Asks before replacing a DIFFERENT current identity; otherwise the backup only restores history. */
async function finishImport(data: BackupData) {
    const differs = data.identity.current.keyId !== getIdentity().current.keyId;
    const useImportedAsCurrent = differs && await confirmAction({
        title: "Replace your current identity?",
        subtitle: "This backup has a different active key. You can make it your active key (your current key is kept so old messages still open, " +
            "and you will need to turn encryption back on in your chats), or keep your current key and only restore the old keys so history becomes readable.",
        confirmText: "Use the backup's key",
        cancelText: "Keep my current key"
    });
    await applyBackup(data, useImportedAsCurrent);
    showToast({ text: "Discrypt backup restored", variant: "success" });
}

function ImportModal({ onError, text, ...modal }: DialogProps & { text: string; }) {
    const [pass, setPass] = useState("");
    const [busy, setBusy] = useState(false);

    const run = async () => {
        setBusy(true);
        try {
            const data = await validateBackupData(await importBackup<unknown>(text, pass));
            modal.onClose();
            await finishImport(data);
        } catch (e) {
            setBusy(false); // stay open so a mistyped passphrase can be retried
            onError(e);
        }
    };

    return (
        <Modal
            {...modal}
            size="md"
            title="Restore key backup"
            subtitle="Enter the passphrase you used when exporting"
            actions={[
                { text: busy ? "Decrypting…" : "Restore", variant: "primary", disabled: !pass || busy, onClick: run },
                { text: "Cancel", variant: "secondary", onClick: modal.onClose }
            ]}
        >
            <div style={column}>
                <Paragraph>Restoring adds the keys in the backup to the ones you already have. Nothing is removed.</Paragraph>
                <TextInput type="password" value={pass} onChange={setPass} placeholder="Passphrase" />
            </div>
        </Modal>
    );
}

export async function startImport(onError: (e: unknown) => void) {
    try {
        const file = await chooseFile(".discrypt-backup,application/json");
        if (!file) return;
        const text = await file.text();
        openModal(props => <ImportModal {...props} onError={onError} text={text} />);
    } catch (e) {
        onError(e);
    }
}
