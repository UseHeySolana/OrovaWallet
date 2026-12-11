import {
  decryptWalletSecret,
  encryptWalletSecret,
  WALLET_BACKUP_VERSION,
  type WalletBackupFile,
  type WalletBackupFileV2,
} from "@/services/backup/walletBackupCrypto";
import {
  downloadWalletBackupFromDrive,
  uploadWalletBackupToDrive,
} from "@/services/backup/googleDriveBackup";
import {
  downloadWalletBackupFromICloud,
  uploadWalletBackupToICloud,
} from "@/services/backup/iCloudBackup";
import {
  getGoogleSignInErrorMessage,
  signInWithGoogleForBackup,
} from "@/services/google/googleAuth";
import {
  setWalletBackupMeta,
  type BackupProvider,
} from "@/services/backup/walletBackupStorage";
import { getWalletSecret, setWalletSecret } from "@/utils/storage/secureStore";
import { getKeypairFromMnemonic } from "@/utils/wallet";
import { hydrateWalletFromSecret } from "@/utils/wallet/walletUnlock";
import { logBackup, logBackupError, previewWallet } from "@/services/backup/backupLogger";

export type { BackupProvider };

export const BACKUP_PROVIDER_LABEL: Record<BackupProvider, string> = {
  google: "Google Drive",
  icloud: "iCloud",
};

export type BackupWalletResult = {
  provider: BackupProvider;
  /** Google account email, or "iCloud". */
  destinationLabel: string;
  lastBackupAt: string;
};

export type WalletBackupPreview = {
  username: string;
  walletAddress: string;
  version: WalletBackupFile["version"];
};

type ProviderAccess = { accessToken?: string; googleEmail?: string };

export async function backupWallet(input: {
  provider: BackupProvider;
  password: string;
  username: string;
  walletAddress: string;
}): Promise<BackupWalletResult> {
  const { provider } = input;
  logBackup("backup started", {
    provider,
    username: input.username,
    wallet: previewWallet(input.walletAddress),
  });

  try {
    const secret = await getWalletSecret();
    if (!secret) {
      logBackupError("backup failed — no local wallet secret", null);
      throw new Error("No wallet secret found on this device");
    }

    let googleAccess: { accessToken: string; email: string } | null = null;
    if (provider === "google") {
      logBackup("google sign-in starting");
      const google = await signInWithGoogleForBackup();
      googleAccess = { accessToken: google.accessToken, email: google.email };
      logBackup("google sign-in ok", { email: google.email || "(no email)" });
    }

    logBackup("encrypting backup");
    const encrypted = await encryptWalletSecret(secret, input.password);
    const backup: WalletBackupFileV2 = {
      version: WALLET_BACKUP_VERSION,
      username: input.username,
      walletAddress: input.walletAddress,
      createdAt: new Date().toISOString(),
      ...encrypted,
    };
    logBackup("backup encrypted");

    let lastBackupAt = backup.createdAt;
    let driveFileId: string | undefined;
    if (googleAccess) {
      const uploaded = await uploadWalletBackupToDrive(googleAccess.accessToken, backup);
      lastBackupAt = uploaded.modifiedTime ?? lastBackupAt;
      driveFileId = uploaded.fileId;
    } else {
      const uploaded = await uploadWalletBackupToICloud(backup);
      lastBackupAt = uploaded.modifiedTime;
    }
    logBackup("upload complete", { provider, lastBackupAt });

    await setWalletBackupMeta(
      {
        googleEmail: googleAccess?.email ?? "",
        walletAddress: input.walletAddress,
        username: input.username,
        lastBackupAt,
        driveFileId,
        version: WALLET_BACKUP_VERSION,
      },
      provider
    );

    return {
      provider,
      destinationLabel: googleAccess?.email || BACKUP_PROVIDER_LABEL[provider],
      lastBackupAt,
    };
  } catch (error) {
    logBackupError("backup failed", error, {
      provider,
      username: input.username,
      wallet: previewWallet(input.walletAddress),
    });
    throw error;
  }
}

async function downloadBackup(
  provider: BackupProvider,
  access?: ProviderAccess
): Promise<{ backup: WalletBackupFile | null; googleEmail: string }> {
  if (provider === "icloud") {
    return { backup: await downloadWalletBackupFromICloud(), googleEmail: "" };
  }
  let accessToken = access?.accessToken;
  let googleEmail = access?.googleEmail ?? "";
  if (!accessToken) {
    const google = await signInWithGoogleForBackup();
    accessToken = google.accessToken;
    googleEmail = google.email;
  }
  return { backup: await downloadWalletBackupFromDrive(accessToken), googleEmail };
}

export async function peekWalletBackup(
  provider: BackupProvider,
  access?: ProviderAccess
): Promise<WalletBackupPreview | null> {
  const { backup } = await downloadBackup(provider, access);
  if (!backup?.username || !backup.walletAddress) {
    return null;
  }
  return {
    username: backup.username,
    walletAddress: backup.walletAddress,
    version: backup.version,
  };
}

/** `secret` is the backup password, or the app PIN for legacy v1 backups. */
export async function restoreWallet(
  provider: BackupProvider,
  secret: string,
  access?: ProviderAccess
): Promise<{ walletAddress: string; username: string; version: WalletBackupFile["version"] }> {
  logBackup("restore started", { provider });
  try {
    const { backup, googleEmail } = await downloadBackup(provider, access);
    if (!backup) {
      throw new Error(`No wallet backup found in your ${BACKUP_PROVIDER_LABEL[provider]}`);
    }
    logBackup("restore — backup file downloaded", {
      provider,
      version: backup.version,
      wallet: previewWallet(backup.walletAddress),
    });

    const phrase = await decryptWalletSecret(backup, secret);
    const keypair = await getKeypairFromMnemonic(phrase);
    const walletAddress = keypair.publicKey.toBase58();

    await setWalletSecret(phrase);
    if (!(await getWalletSecret())) {
      throw new Error("Wallet secret was not saved on this device");
    }
    if (!(await hydrateWalletFromSecret())) {
      throw new Error("Could not unlock wallet after restore");
    }

    await setWalletBackupMeta(
      {
        googleEmail: googleEmail || access?.googleEmail || "",
        walletAddress,
        username: backup.username,
        lastBackupAt: backup.createdAt,
        version: backup.version,
      },
      provider
    );

    logBackup("restore finished", { provider, wallet: previewWallet(walletAddress) });
    return { walletAddress, username: backup.username, version: backup.version };
  } catch (error) {
    logBackupError("restore failed", error, { provider });
    throw error;
  }
}

export function getBackupErrorMessage(error: unknown): string {
  return getGoogleSignInErrorMessage(error);
}

export { getGoogleSignInErrorMessage };
