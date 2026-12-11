import { useCallback, useEffect, useState } from "react";

import AppSettings from "@/utils/store/settingsstore.store";
import UserItem from "@/utils/store/userstore.store";
import {
  BACKUP_PROVIDER_LABEL,
  backupWallet,
  getBackupErrorMessage,
  type BackupProvider,
} from "@/services/backup/walletBackupManager";
import {
  getAllWalletBackupMeta,
  isCurrentPasswordBackup,
  type WalletBackupMetaByProvider,
} from "@/services/backup/walletBackupStorage";
import { isICloudBackupAvailable } from "@/services/backup/iCloudBackup";
import { isGoogleSignInConfigured } from "@/utils/google/googleConfig";
import {
  logBackup,
  logBackupError,
  setBackupStatusListener,
} from "@/services/backup/backupLogger";

export type BackupStep = "pin" | "password";

export function useWalletBackupActions() {
  const { user } = UserItem();
  const { pin, setToast, setLoading } = AppSettings();
  const [backupStep, setBackupStep] = useState<BackupStep | null>(null);
  const [backupProvider, setBackupProvider] = useState<BackupProvider | null>(null);
  const [backupMeta, setBackupMeta] = useState<WalletBackupMetaByProvider>({
    google: null,
    icloud: null,
  });
  const [icloudAvailable, setICloudAvailable] = useState(false);
  const [loadingAction, setLoadingAction] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    setBackupStatusListener((step, detail) => {
      setStatusMessage(detail ? `${step} — ${detail}` : step);
    });
    return () => setBackupStatusListener(null);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void isICloudBackupAvailable().then((available) => {
      if (!cancelled) setICloudAvailable(available);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshBackupMeta = useCallback(async () => {
    const meta = await getAllWalletBackupMeta();
    setBackupMeta(meta);
    return meta;
  }, []);

  const startBackup = useCallback(
    (provider: BackupProvider) => {
      logBackup("UI — back up tapped", { provider });
      if (!user?.wallet_address || !user.username) {
        setToast("Create your wallet before backing up", "error");
        return;
      }
      if (pin.length < 4) {
        setToast("Set a PIN in the app before creating a backup", "error");
        return;
      }
      setBackupProvider(provider);
      setBackupStep("pin");
    },
    [pin.length, setToast, user?.username, user?.wallet_address]
  );

  const closeBackupModal = useCallback(() => {
    setBackupStep(null);
    setBackupProvider(null);
  }, []);

  const confirmBackupPin = useCallback(
    (enteredPin: string) => {
      if (enteredPin !== pin) {
        logBackupError("UI — invalid PIN", null);
        setToast("Invalid PIN", "error");
        return;
      }
      setBackupStep("password");
    },
    [pin, setToast]
  );

  const confirmBackupPassword = useCallback(
    async (password: string) => {
      if (!backupProvider || !user?.wallet_address || !user.username) return;
      setLoadingAction(true);
      setLoading(true);
      try {
        const result = await backupWallet({
          provider: backupProvider,
          password,
          username: user.username,
          walletAddress: user.wallet_address,
        });
        await refreshBackupMeta();
        setToast(`Wallet backed up to ${result.destinationLabel}`, "success");
        setBackupStep(null);
        setBackupProvider(null);
      } catch (error) {
        logBackupError("UI — backup failed", error, { provider: backupProvider });
        setToast(getBackupErrorMessage(error), "error");
      } finally {
        setLoadingAction(false);
        setLoading(false);
      }
    },
    [backupProvider, refreshBackupMeta, setLoading, setToast, user?.username, user?.wallet_address]
  );

  const isBackedUp = useCallback(
    (provider: BackupProvider) =>
      isCurrentPasswordBackup(backupMeta[provider], user?.wallet_address),
    [backupMeta, user?.wallet_address]
  );

  const availableProviders: BackupProvider[] = [
    ...(icloudAvailable ? (["icloud"] as const) : []),
    ...(isGoogleSignInConfigured() ? (["google"] as const) : []),
  ];

  return {
    backupMeta,
    refreshBackupMeta,
    availableProviders,
    startBackup,
    backupStep,
    backupProvider,
    backupProviderLabel: backupProvider ? BACKUP_PROVIDER_LABEL[backupProvider] : "",
    closeBackupModal,
    confirmBackupPin,
    confirmBackupPassword,
    loadingAction,
    isBackedUp,
    statusMessage,
  };
}

export type WalletBackupActions = ReturnType<typeof useWalletBackupActions>;
