import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Device from "expo-device";
import * as SecureStore from "expo-secure-store";

const SESSION_TOKEN_KEY = "walletSessionToken_v1";
const useDevSimulatorStore =
  typeof __DEV__ !== "undefined" && __DEV__ && !Device.isDevice;

/** undefined = not loaded from storage yet. */
let cached: string | null | undefined;

export async function getSessionToken(): Promise<string | null> {
  if (cached !== undefined) return cached;
  try {
    cached = useDevSimulatorStore
      ? await AsyncStorage.getItem(SESSION_TOKEN_KEY)
      : await SecureStore.getItemAsync(SESSION_TOKEN_KEY);
  } catch {
    cached = null;
  }
  return cached;
}

export async function setSessionToken(token: string): Promise<void> {
  cached = token;
  try {
    if (useDevSimulatorStore) {
      await AsyncStorage.setItem(SESSION_TOKEN_KEY, token);
    } else {
      await SecureStore.setItemAsync(SESSION_TOKEN_KEY, token, {
        keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      });
    }
  } catch {
    // Token stays in memory for this app session.
  }
}

export async function clearSessionToken(): Promise<void> {
  cached = null;
  try {
    if (useDevSimulatorStore) {
      await AsyncStorage.removeItem(SESSION_TOKEN_KEY);
    }
    await SecureStore.deleteItemAsync(SESSION_TOKEN_KEY);
  } catch {
    // ignore
  }
}

/** Persists `token` from a sign-in response when present. */
export async function rememberSessionToken(data: unknown): Promise<void> {
  const token =
    data && typeof data === "object" && "token" in data
      ? (data as { token?: unknown }).token
      : undefined;
  if (typeof token === "string" && token.length > 0) {
    await setSessionToken(token);
  }
}
