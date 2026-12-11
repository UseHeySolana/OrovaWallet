import * as Crypto from "expo-crypto";
import nacl from "tweetnacl";
import { scryptAsync } from "@noble/hashes/scrypt.js";

export const WALLET_BACKUP_VERSION = 2 as const;
export const BACKUP_PASSWORD_MIN_LENGTH = 8;

/** scrypt cost parameters are stored in each backup so they can be raised later. */
const SCRYPT_PARAMS = { N: 2 ** 15, r: 8, p: 1 } as const;

type BackupHeader = {
  username: string;
  walletAddress: string;
  salt: string;
  nonce: string;
  ciphertext: string;
  createdAt: string;
};

/** Legacy backups encrypted with the 4-digit app PIN. Restore only. */
export type WalletBackupFileV1 = BackupHeader & { version: 1 };

export type WalletBackupFileV2 = BackupHeader & {
  version: 2;
  kdf: "scrypt";
  kdfParams: { N: number; r: number; p: number };
};

export type WalletBackupFile = WalletBackupFileV1 | WalletBackupFileV2;

type EncryptedPayload = Pick<
  WalletBackupFileV2,
  "salt" | "nonce" | "ciphertext" | "kdf" | "kdfParams"
>;

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function fromHex(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

async function deriveLegacyPinKey(pin: string, saltHex: string): Promise<Uint8Array> {
  let input = `${pin}:${saltHex}`;
  for (let i = 0; i < 5000; i++) {
    input = await Crypto.digestStringAsync(
      Crypto.CryptoDigestAlgorithm.SHA256,
      input,
      { encoding: Crypto.CryptoEncoding.HEX }
    );
  }
  return fromHex(input);
}

async function deriveScryptKey(
  password: string,
  saltHex: string,
  params: { N: number; r: number; p: number }
): Promise<Uint8Array> {
  return scryptAsync(new TextEncoder().encode(password.normalize("NFKC")), fromHex(saltHex), {
    ...params,
    dkLen: nacl.secretbox.keyLength,
  });
}

export function validateBackupPassword(password: string): string | null {
  if (password.length < BACKUP_PASSWORD_MIN_LENGTH) {
    return `Use at least ${BACKUP_PASSWORD_MIN_LENGTH} characters`;
  }
  if (/^\d+$/.test(password)) {
    return "Use letters as well as numbers";
  }
  return null;
}

export function backupNeedsPin(backup: Pick<WalletBackupFile, "version">): boolean {
  return backup.version === 1;
}

export async function encryptWalletSecret(
  secret: string,
  password: string
): Promise<EncryptedPayload> {
  const problem = validateBackupPassword(password);
  if (problem) {
    throw new Error(problem);
  }
  const salt = toHex(new Uint8Array(await Crypto.getRandomBytesAsync(16)));
  const key = await deriveScryptKey(password, salt, SCRYPT_PARAMS);
  const nonce = new Uint8Array(
    await Crypto.getRandomBytesAsync(nacl.secretbox.nonceLength)
  );
  const ciphertext = nacl.secretbox(new TextEncoder().encode(secret), nonce, key);
  if (!ciphertext) {
    throw new Error("Could not encrypt wallet backup");
  }
  return {
    salt,
    nonce: toHex(nonce),
    ciphertext: toHex(ciphertext),
    kdf: "scrypt",
    kdfParams: { ...SCRYPT_PARAMS },
  };
}

/** `secret` is the backup password for v2 files and the app PIN for v1 files. */
export async function decryptWalletSecret(
  backup: WalletBackupFile,
  secret: string
): Promise<string> {
  const key =
    backup.version === 1
      ? await deriveLegacyPinKey(secret, backup.salt)
      : await deriveScryptKey(secret, backup.salt, backup.kdfParams);
  const decrypted = nacl.secretbox.open(
    fromHex(backup.ciphertext),
    fromHex(backup.nonce),
    key
  );
  if (!decrypted) {
    throw new Error(
      backup.version === 1
        ? "Invalid PIN or corrupted backup"
        : "Wrong backup password or corrupted backup"
    );
  }
  return new TextDecoder().decode(decrypted);
}

export function parseWalletBackupFile(raw: string): WalletBackupFile {
  const parsed = JSON.parse(raw) as WalletBackupFile;
  if (parsed.version === 1) {
    return parsed;
  }
  if (
    parsed.version === 2 &&
    parsed.kdf === "scrypt" &&
    parsed.kdfParams &&
    Number.isFinite(parsed.kdfParams.N)
  ) {
    return parsed;
  }
  throw new Error("Unsupported backup version");
}
