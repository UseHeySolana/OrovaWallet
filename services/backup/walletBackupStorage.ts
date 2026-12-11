import AsyncStorage from "@react-native-async-storage/async-storage";

export type BackupProvider = "google" | "icloud";

const STORAGE_KEYS: Record<BackupProvider, string> = {
  google: "@heysolana/google_drive_backup_meta",
  icloud: "@heysolana/icloud_backup_meta",
};

export type WalletBackupMeta = {
  googleEmail: string;
  walletAddress: string;
  username: string;
  lastBackupAt: string;
  driveFileId?: string;
  /** Missing on backups made before password-protected (v2) backups existed. */
  version?: 1 | 2;
};

export type WalletBackupMetaByProvider = Record<BackupProvider, WalletBackupMeta | null>;

export async function getWalletBackupMeta(
  provider: BackupProvider = "google"
): Promise<WalletBackupMeta | null> {
  const raw = await AsyncStorage.getItem(STORAGE_KEYS[provider]);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as WalletBackupMeta;
  } catch {
    return null;
  }
}

export async function getAllWalletBackupMeta(): Promise<WalletBackupMetaByProvider> {
  const [google, icloud] = await Promise.all([
    getWalletBackupMeta("google"),
    getWalletBackupMeta("icloud"),
  ]);
  return { google, icloud };
}

export async function setWalletBackupMeta(
  meta: WalletBackupMeta,
  provider: BackupProvider = "google"
): Promise<void> {
  await AsyncStorage.setItem(STORAGE_KEYS[provider], JSON.stringify(meta));
}

export async function clearWalletBackupMeta(): Promise<void> {
  await AsyncStorage.multiRemove(Object.values(STORAGE_KEYS));
}

export function isCurrentPasswordBackup(
  meta: WalletBackupMeta | null | undefined,
  walletAddress?: string
): boolean {
  return Boolean(
    walletAddress && meta?.walletAddress === walletAddress && meta.version === 2
  );
}

/** True when this wallet has a password-protected backup on any provider. */
export async function hasCurrentWalletBackup(walletAddress?: string): Promise<boolean> {
  if (!walletAddress) return false;
  const all = await getAllWalletBackupMeta();
  return (
    isCurrentPasswordBackup(all.google, walletAddress) ||
    isCurrentPasswordBackup(all.icloud, walletAddress)
  );
}
