import { replaceWalletAddress, saveWalletAddress } from "@/utils/request/db";
import {
  deleteNamedSecret,
  getNamedSecret,
  setNamedSecret,
  setWalletSecret,
} from "@/utils/storage/secureStore";
import AppSettings from "@/utils/store/settingsstore.store";
import UserItem from "@/utils/store/userstore.store";
import WalletItem from "@/utils/store/wallet.store";
import { generateMnemonic, getKeypairFromMnemonic } from "@/utils/wallet";
import { initWallet } from "@/utils/wallet/initWallet";

export type CreateWalletResult =
  | { success: true; walletAddress: string }
  | { success: false; message: string };

const inFlight = new Map<string, Promise<CreateWalletResult>>();

/** SecureStore keys may only contain letters, digits, ".", "-" and "_". */
function pendingPhraseKey(username: string): string {
  return `pendingWalletPhrase_${username.toLowerCase().replace(/[^a-z0-9._-]/g, "_")}`;
}

/**
 * Concurrent calls for the same username share one attempt, and a failed attempt's
 * phrase is reused on retry — so the device secret always matches the server address.
 */
export function createWalletForUser(
  username: string,
  options: { replaceWithCode?: string } = {}
): Promise<CreateWalletResult> {
  const trimmedUsername = username.trim();
  if (!trimmedUsername) {
    return Promise.resolve({ success: false, message: "Username is required" });
  }

  const key = trimmedUsername.toLowerCase();
  const existing = inFlight.get(key);
  if (existing) return existing;

  const attempt = createWalletOnce(trimmedUsername, options.replaceWithCode).finally(() => {
    inFlight.delete(key);
  });
  inFlight.set(key, attempt);
  return attempt;
}

async function createWalletOnce(
  username: string,
  replaceWithCode?: string
): Promise<CreateWalletResult> {
  const pendingKey = pendingPhraseKey(username);

  try {
    let phrase = await getNamedSecret(pendingKey);
    if (!phrase) {
      phrase = await generateMnemonic();
      if (!phrase) {
        return { success: false, message: "Could not generate wallet" };
      }
      await setNamedSecret(pendingKey, phrase);
    }

    const keypair = await getKeypairFromMnemonic(phrase);
    const walletAddress = keypair.publicKey.toBase58();

    const response = replaceWithCode
      ? await replaceWalletAddress(walletAddress, username, replaceWithCode)
      : await saveWalletAddress(walletAddress, username);
    if (response.status === false) {
      return {
        success: false,
        message: response.message || "Could not save wallet to your account",
      };
    }

    await setWalletSecret(phrase);
    await deleteNamedSecret(pendingKey);

    WalletItem.getState().updateKeypair(keypair);
    WalletItem.getState().updatePassphrase(phrase);
    await initWallet();

    const user = UserItem.getState().user;
    if (user) {
      UserItem.getState().setUser({
        ...user,
        wallet_address: walletAddress,
      });
    }

    AppSettings.getState().setPromptWalletBackup(true);

    // Sync into multiwallet user_wallets catalog (best-effort).
    try {
      const { createUserWallet } = await import("@/utils/wallet/accountsApi");
      await createUserWallet({
        username,
        wallet_type_slug: "solana",
      });
    } catch {
      // Catalog may not be migrated yet; Solana addressbook path still works.
    }

    return { success: true, walletAddress };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Could not create wallet";
    return { success: false, message };
  }
}
