import PinConfirmModal from "@/components/backup/PinConfirmModal";
import BackupPasswordModal from "@/components/backup/BackupPasswordModal";
import type { WalletBackupActions } from "@/hooks/useWalletBackupActions";

export default function WalletBackupModals({ actions }: { actions: WalletBackupActions }) {
  const {
    backupStep,
    backupProviderLabel,
    closeBackupModal,
    confirmBackupPin,
    confirmBackupPassword,
    loadingAction,
  } = actions;

  return (
    <>
      <PinConfirmModal
        visible={backupStep === "pin"}
        title="Confirm your PIN"
        subtitle={`Enter your app PIN to back up your wallet to ${backupProviderLabel}.`}
        confirmLabel="Continue"
        onClose={closeBackupModal}
        onConfirm={confirmBackupPin}
      />
      <BackupPasswordModal
        visible={backupStep === "password"}
        mode="create"
        title="Create a backup password"
        subtitle={`Your recovery phrase is encrypted with this password before it is saved to ${backupProviderLabel}.`}
        confirmLabel="Back up now"
        loading={loadingAction}
        onClose={closeBackupModal}
        onConfirm={confirmBackupPassword}
      />
    </>
  );
}
