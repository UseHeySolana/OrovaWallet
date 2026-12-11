import { Platform } from "react-native";
import { CloudStorage, CloudStorageScope } from "react-native-cloud-storage";

import {
  parseWalletBackupFile,
  type WalletBackupFile,
} from "@/services/backup/walletBackupCrypto";
import { WALLET_BACKUP_FILE_NAME } from "@/services/backup/googleDriveBackup";
import { logBackup, logBackupError } from "@/services/backup/backupLogger";

const SCOPE = CloudStorageScope.AppData;
const BACKUP_PATH = `/${WALLET_BACKUP_FILE_NAME}`;
const DOWNLOAD_ATTEMPTS = 10;
const DOWNLOAD_RETRY_MS = 1500;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function isICloudBackupAvailable(): Promise<boolean> {
  if (Platform.OS !== "ios") return false;
  try {
    return await CloudStorage.isCloudAvailable();
  } catch (error) {
    logBackupError("icloud — availability check failed", error);
    return false;
  }
}

async function requireICloud(): Promise<void> {
  if (!(await isICloudBackupAvailable())) {
    throw new Error(
      "iCloud is not available. Sign in to iCloud and turn on iCloud Drive in Settings, then try again."
    );
  }
}

export async function uploadWalletBackupToICloud(
  backup: WalletBackupFile
): Promise<{ modifiedTime: string }> {
  await requireICloud();
  logBackup("icloud — writing backup file");
  await CloudStorage.writeFile(BACKUP_PATH, JSON.stringify(backup), { scope: SCOPE });
  logBackup("icloud — backup file written");
  return { modifiedTime: new Date().toISOString() };
}

export async function downloadWalletBackupFromICloud(): Promise<WalletBackupFile | null> {
  await requireICloud();
  if (!(await CloudStorage.exists(BACKUP_PATH, SCOPE))) {
    logBackup("icloud — no backup file yet");
    return null;
  }

  // On a new device the file may exist only as a placeholder until iCloud downloads it.
  await CloudStorage.triggerSync(BACKUP_PATH, SCOPE).catch(() => undefined);

  let lastError: unknown = null;
  for (let attempt = 0; attempt < DOWNLOAD_ATTEMPTS; attempt++) {
    try {
      const raw = await CloudStorage.readFile(BACKUP_PATH, { scope: SCOPE });
      if (raw.trim()) {
        logBackup("icloud — backup file read", { attempt });
        return parseWalletBackupFile(raw);
      }
    } catch (error) {
      if (error instanceof Error && error.message === "Unsupported backup version") {
        throw error;
      }
      lastError = error;
    }
    await sleep(DOWNLOAD_RETRY_MS);
  }

  logBackupError("icloud — backup file did not download", lastError);
  throw new Error("Your iCloud backup is still downloading. Try again in a minute.");
}
