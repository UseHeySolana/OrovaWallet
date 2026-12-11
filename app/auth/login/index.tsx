import React, { useEffect, useRef, useState } from "react";
import {
  BackHandler,
  Platform,
  View,
} from "react-native";
import CText from "@/components/TextComp";
import { Image } from "expo-image";
import AppSettings from "@/utils/store/settingsstore.store";
import { router, useLocalSearchParams, useRootNavigationState } from "expo-router";
import UserItem from "@/utils/store/userstore.store";
import Buttons from "@/components/ButtonComp";
import { getCode, loginWithApple, loginWithGoogle, loginWithGoogleBackup, saveWalletAddress, verifyCode } from "@/utils/request/db";
import {
  clearStaleWalletPublicKey,
  hydrateWalletFromSecret,
  isWalletUnlockedForUser,
} from "@/utils/wallet/walletUnlock";
import { TouchableOpacity } from "react-native";
import { useThemeContext } from "@/context/ThemeContext";
import Otpsheet from "@/components/Sheets/OtpSheets";
import WalletSheet from "@/components/Sheets/WalletOptions";
import SmartContactInput, {
  DEFAULT_COUNTRY,
} from "@/components/auth/SmartContactInput";
import AuthFlowScreen from "@/components/auth/AuthFlowScreen";
import AuthFlowHeader from "@/components/auth/AuthFlowHeader";
import AuthFlowFooter from "@/components/auth/AuthFlowFooter";
import AuthCard from "@/components/auth/AuthCard";
import GoogleSignInButton from "@/components/auth/GoogleSignInButton";
import AppleSignInButton from "@/components/auth/AppleSignInButton";
import PinConfirmModal from "@/components/backup/PinConfirmModal";
import BackupPasswordModal from "@/components/backup/BackupPasswordModal";
import { authUi } from "@/components/auth/authUi";
import {
  CountrySelection,
  ParsedSmartContact,
  parseSmartContact,
} from "@/utils/contact/smartContact";
import { BiometricAuth } from "@/utils/dashboard";
import { OtpInput, OtpInputRef } from "react-native-otp-entry";
import { compactOtpInputTheme } from "@/components/otpInputTheme";
import {
  getGoogleSignInErrorMessage,
  peekPendingGoogleAuth,
  refreshGoogleAuthSession,
  signInWithGoogleForAuth,
  type GoogleAuthSession,
} from "@/services/google/googleAuth";
import { isGoogleSignInConfigured } from "@/utils/google/googleConfig";
import {
  getAppleSignInErrorMessage,
  isAppleSignInAvailable,
  peekPendingAppleAuth,
  signInWithAppleForAuth,
  type AppleAuthSession,
} from "@/services/apple/appleAuth";
import {
  BACKUP_PROVIDER_LABEL,
  getBackupErrorMessage,
  peekWalletBackup,
  restoreWallet,
  type BackupProvider,
  type WalletBackupPreview,
} from "@/services/backup/walletBackupManager";
import { isICloudBackupAvailable } from "@/services/backup/iCloudBackup";
import { userNeedsLegacyWalletRestore, accountMissingServerWallet } from "@/utils/backup/backupStatus";
import { createWalletForUser } from "@/utils/wallet/createWalletForUser";
import { archiveWalletSecret, getWalletSecret } from "@/utils/storage/secureStore";
import { clearSessionToken } from "@/utils/auth/sessionToken";

import {
  buildSessionUserFromServer,
  type ServerAuthUser,
} from "@/utils/account/userContact";
import {
  APP_REVIEW_DEMO,
  isAppReviewAccount,
  isAppReviewDemoWalletUser,
  isAppReviewEmail,
  isAppReviewPhone,
  restoreAppReviewDemoWallet,
} from "@/utils/auth/reviewAccount";

const MAX_PIN_ATTEMPTS = 3;

/** Survives Login remounts — prevents provision/nav loops when replace throws. */
let loginProvisionLock = false;
let loginDashboardNavScheduled = false;

function replaceToDashboard() {
  if (loginDashboardNavScheduled) return;
  loginDashboardNavScheduled = true;
  const attempt = (retriesLeft: number) => {
    const retry = () => {
      if (retriesLeft <= 0) {
        loginDashboardNavScheduled = false;
        return;
      }
      setTimeout(() => attempt(retriesLeft - 1), 50);
    };
    try {
      // expo-router may reject asynchronously if the root layout is remounting.
      Promise.resolve(router.replace("/dashboard")).catch(retry);
    } catch {
      retry();
    }
  };
  // Defer until after the current commit so Root Layout / Slot are mounted.
  setTimeout(() => attempt(5), 0);
}

export default function Login() {
  const rootNavState = useRootNavigationState();
  const navigationReady = Boolean(rootNavState?.key);
  const resumeParams = useLocalSearchParams<{
    resume?: string;
    email?: string;
    mobileNumber?: string;
    callingCode?: string;
    country?: string;
    phoneE164?: string;
  }>();
  const { resume } = resumeParams;
  const resumeHandled = useRef(false);
  const lastCodeContact = useRef<ParsedSmartContact | null>(null);
  const [contactInput, setContactInput] = useState("");
  const [userDetails, setUserDetails] = useState({
    username: "",
    mobileNumber: "",
    phoneE164: "",
    wallet_address: "",
    email: "",
  });
  const [verifyingOtp, setVerifyingOtp] = useState(false);

  const [otpValue, setOtpValue] = useState("");
  const { setUser, user, clearData } = UserItem();
  const { setLoading, isLoading, setToast, openWithAuth, pin, setPin } = AppSettings();
  const [currentState, setCurrentState] = useState<
    "verify-phrase" | "start-wallet" | "sign-up" | "set-pin" | ""
  >("");

  const [selectedValue, setSelectedValue] =
    useState<CountrySelection>(DEFAULT_COUNTRY);
  const [fingerPrintSigning, setFingerPrintSigning] = useState(false);
  const [pinSignin, setPinSignin] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [appleLoading, setAppleLoading] = useState(false);
  const [appleEnabled, setAppleEnabled] = useState(Platform.OS === "ios");
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [restoreLoading, setRestoreLoading] = useState(false);
  const [googleRestoreSession, setGoogleRestoreSession] =
    useState<GoogleAuthSession | null>(null);
  const [restorePreview, setRestorePreview] = useState<WalletBackupPreview | null>(null);
  const [restoreProvider, setRestoreProvider] = useState<BackupProvider>("google");
  const [icloudEnabled, setICloudEnabled] = useState(false);
  const [pendingServerLogin, setPendingServerLogin] =
    useState<ServerAuthUser | null>(null);
  const { isDarkMode } = useThemeContext();
  const otpRef = useRef<OtpInputRef>(null);
  const reviewProvisionAttempted = useRef(false);
  const reviewProvisionInFlight = useRef(false);
  const [attempts, setAttempts] = useState(0);

  const [pinValue, setPinValue] = useState("");
  const [showLegacyWalletOptions, setShowLegacyWalletOptions] = useState(false);
  const googleEnabled = isGoogleSignInConfigured();

  useEffect(() => {
    let cancelled = false;
    isAppleSignInAvailable().then((available) => {
      if (!cancelled) setAppleEnabled(available);
    });
    isICloudBackupAvailable().then((available) => {
      if (!cancelled) setICloudEnabled(available);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshLegacyWalletSheet = async (
    sessionUser: ReturnType<typeof buildSessionUserFromServer>
  ) => {
    const needsLegacy = await userNeedsLegacyWalletRestore({
      username: sessionUser.username,
      mobileNumber: sessionUser.mobileNumber,
      phoneE164: sessionUser.phoneE164,
      email: sessionUser.email,
      wallet_address: sessionUser.wallet_address,
      pin: "",
    });
    setShowLegacyWalletOptions(needsLegacy);
  };

  const silentProvisionWallet = async (
    sessionUser: ReturnType<typeof buildSessionUserFromServer>
  ): Promise<boolean> => {
    if (loginProvisionLock || reviewProvisionInFlight.current) {
      return false;
    }
    loginProvisionLock = true;
    reviewProvisionInFlight.current = true;
    setLoading(true);
    try {
      // Never mint a random wallet for the fixed App Review demo account.
      if (isAppReviewDemoWalletUser(sessionUser)) {
        const result = await restoreAppReviewDemoWallet(
          sessionUser.username || APP_REVIEW_DEMO.username
        );
        if (!result.success) {
          setToast(result.message, "error");
          return false;
        }
        setUser({
          ...sessionUser,
          email: sessionUser.email || APP_REVIEW_DEMO.email,
          username: sessionUser.username || APP_REVIEW_DEMO.username,
          wallet_address: result.walletAddress,
        });
        setCurrentState("");
        setShowLegacyWalletOptions(false);
        setToast("Demo wallet ready", "success");
        replaceToDashboard();
        return true;
      }

      const result = await createWalletForUser(sessionUser.username);
      if (!result.success) {
        setToast(result.message, "error");
        return false;
      }

      setUser({
        ...sessionUser,
        wallet_address: result.walletAddress,
      });
      setCurrentState("");
      setShowLegacyWalletOptions(false);
      setToast("Wallet ready — set a PIN and back up when prompted", "success");
      replaceToDashboard();
      return true;
    } finally {
      reviewProvisionInFlight.current = false;
      loginProvisionLock = false;
      setLoading(false);
    }
  };

  const provisionReviewWallet = async (
    sessionUser: ReturnType<typeof buildSessionUserFromServer>
  ): Promise<boolean> => {
    if (
      loginProvisionLock ||
      reviewProvisionInFlight.current ||
      reviewProvisionAttempted.current
    ) {
      return false;
    }
    reviewProvisionAttempted.current = true;
    reviewProvisionInFlight.current = true;
    loginProvisionLock = true;
    try {
      // Fixed-seed demo (email and/or username). Phone review creates a local wallet.
      if (isAppReviewDemoWalletUser(sessionUser)) {
        const result = await restoreAppReviewDemoWallet(
          sessionUser.username || APP_REVIEW_DEMO.username
        );
        if (!result.success) {
          setToast(result.message, "error");
          return false;
        }
        setUser({
          ...sessionUser,
          email: sessionUser.email || APP_REVIEW_DEMO.email,
          username: sessionUser.username || APP_REVIEW_DEMO.username,
          wallet_address: result.walletAddress,
        });
        setCurrentState("");
        setShowLegacyWalletOptions(false);
        setToast("Demo wallet ready", "success");
        replaceToDashboard();
        return true;
      }

      // Phone review path — release locks so silentProvision can own them.
      reviewProvisionInFlight.current = false;
      loginProvisionLock = false;
      return await silentProvisionWallet({
        ...sessionUser,
        wallet_address: "",
      });
    } finally {
      reviewProvisionInFlight.current = false;
      loginProvisionLock = false;
    }
  };

  const promptWalletRestoreOrProvision = async (
    sessionUser: ReturnType<typeof buildSessionUserFromServer>
  ) => {
    if (accountMissingServerWallet(sessionUser.wallet_address)) {
      await silentProvisionWallet(sessionUser);
      return;
    }

    await refreshLegacyWalletSheet(sessionUser);
    setCurrentState("start-wallet");
  };

  useEffect(() => {
    if (!user || restoreOpen || !navigationReady) return;
    if (
      loginProvisionLock ||
      reviewProvisionInFlight.current ||
      loginDashboardNavScheduled
    ) {
      return;
    }

    let cancelled = false;
    const walletAddress = user.wallet_address || "";

    (async () => {
      const unlocked = await isWalletUnlockedForUser(walletAddress);
      if (
        cancelled ||
        loginProvisionLock ||
        reviewProvisionInFlight.current ||
        loginDashboardNavScheduled
      ) {
        return;
      }

      if (unlocked) {
        await hydrateWalletFromSecret();
        if (cancelled) return;
        setCurrentState("");
        if (openWithAuth) {
          setFingerPrintSigning(true);
          setTimeout(() => {
            BiometricAuth();
          }, 1000);
        } else {
          replaceToDashboard();
        }
        return;
      }

      clearStaleWalletPublicKey(walletAddress);

      setUserDetails((prev) => ({
        ...prev,
        mobileNumber: user.mobileNumber,
      }));

      setFingerPrintSigning(false);
      setPinSignin(false);

      // Review accounts: hydrate the fixed demo wallet (or silently provision
      // the phone review account). Never fall through to createWalletForUser
      // for the email demo — that races and leaves loading stuck.
      if (
        isAppReviewAccount({
          email: user.email,
          phoneE164: user.phoneE164,
          mobileNumber: user.mobileNumber,
          username: user.username,
        })
      ) {
        await provisionReviewWallet({
          id: user.id,
          username: user.username,
          mobileNumber: user.mobileNumber,
          phoneE164: user.phoneE164,
          email: user.email || (isAppReviewDemoWalletUser(user) ? APP_REVIEW_DEMO.email : ""),
          wallet_address: walletAddress,
          pin: user.pin || "",
        });
        return;
      }

      await promptWalletRestoreOrProvision({
        id: user.id,
        username: user.username,
        mobileNumber: user.mobileNumber,
        phoneE164: user.phoneE164,
        email: user.email,
        wallet_address: walletAddress,
        pin: user.pin || "",
      });
    })();

    return () => {
      cancelled = true;
    };
  }, [
    user?.username,
    user?.wallet_address,
    user?.email,
    openWithAuth,
    pin.length,
    restoreOpen,
    navigationReady,
  ]);

  const offerGoogleRestoreIfAvailable = async (
    session: GoogleAuthSession,
    _expectedWalletAddress?: string,
    serverUser?: ServerAuthUser
  ): Promise<boolean> => {
    try {
      const backup = await peekWalletBackup("google", {
        accessToken: session.accessToken,
        googleEmail: session.email,
      });
      if (!backup) return false;

      // Always offer Drive restore when a backup exists. On confirm, the backup
      // wallet replaces whatever is in the DB (including a mismatched empty/new one).

      if (serverUser) {
        setPendingServerLogin(serverUser);
      }
      setGoogleRestoreSession(session);
      setRestoreProvider("google");
      setRestorePreview(backup);
      setRestoreOpen(true);
      setToast(`Backup found for @${backup.username}`, "success");
      return true;
    } catch {
      return false;
    }
  };

  /** Only auto-offers an iCloud backup that belongs to the account that just signed in. */
  const offerICloudRestoreIfAvailable = async (
    serverUser: ServerAuthUser
  ): Promise<boolean> => {
    if (!(await isICloudBackupAvailable())) return false;
    try {
      const backup = await peekWalletBackup("icloud");
      if (!backup) return false;
      const sameAccount =
        backup.username === serverUser.username ||
        (Boolean(serverUser.wallet_address) &&
          backup.walletAddress === serverUser.wallet_address);
      if (!sameAccount) return false;

      setPendingServerLogin(serverUser);
      setGoogleRestoreSession(null);
      setRestoreProvider("icloud");
      setRestorePreview(backup);
      setRestoreOpen(true);
      setToast(`iCloud backup found for @${backup.username}`, "success");
      return true;
    } catch {
      return false;
    }
  };

  const finishLoginFromServerUser = async (
    data: ServerAuthUser,
    googleEmail?: string,
    googleSession?: GoogleAuthSession,
    options?: { skipRestoreOffer?: boolean; clearGlobalLoading?: boolean }
  ) => {
    const clearGlobalLoading = options?.clearGlobalLoading !== false;
    const sessionUser = buildSessionUserFromServer(data, googleEmail);
    const walletAddress = data.wallet_address || sessionUser.wallet_address;
    // Allow a fresh review-wallet provision on each completed OTP / Google login,
    // unless a provision/nav is already in flight from a remounted effect.
    if (!loginProvisionLock && !loginDashboardNavScheduled) {
      reviewProvisionAttempted.current = false;
    }

    const unlocked = await isWalletUnlockedForUser(walletAddress);
    if (unlocked) {
      setUser({
        ...sessionUser,
        wallet_address: walletAddress,
      });
      await hydrateWalletFromSecret();
      setCurrentState("");
      setPinSignin(false);
      setFingerPrintSigning(false);
      setPendingServerLogin(null);
      setToast("Welcome back!", "success");
      replaceToDashboard();
      if (clearGlobalLoading) setLoading(false);
      return;
    }

    clearStaleWalletPublicKey(walletAddress);

    if (
      isAppReviewAccount({
        email: sessionUser.email,
        phoneE164: sessionUser.phoneE164,
        mobileNumber: sessionUser.mobileNumber,
        phone_number: data.phone_number,
        username: sessionUser.username,
      })
    ) {
      const provisioned = await provisionReviewWallet(sessionUser);
      if (clearGlobalLoading) setLoading(false);
      if (provisioned) return;
    }

    if (googleSession && !options?.skipRestoreOffer) {
      const offered = await offerGoogleRestoreIfAvailable(
        googleSession,
        walletAddress,
        data
      );
      if (offered) {
        if (clearGlobalLoading) setLoading(false);
        return;
      }
    }

    if (!options?.skipRestoreOffer && (await offerICloudRestoreIfAvailable(data))) {
      if (clearGlobalLoading) setLoading(false);
      return;
    }

    setPendingServerLogin(null);

    if (accountMissingServerWallet(walletAddress)) {
      const provisioned = await silentProvisionWallet({
        ...sessionUser,
        wallet_address: "",
      });
      if (clearGlobalLoading) setLoading(false);
      if (provisioned) return;
    }

    setUser({
      ...sessionUser,
      wallet_address: walletAddress,
    });
    await promptWalletRestoreOrProvision({
      ...sessionUser,
      wallet_address: walletAddress,
    });
    if (clearGlobalLoading) setLoading(false);
  };

  const handleLegacyCreateWallet = async () => {
    const username = user?.username || userDetails.username;
    if (!username) {
      setToast("Sign in again to continue", "error");
      return;
    }

    // The server keeps an existing wallet unless the owner confirms a lost-phrase reset.
    if (!accountMissingServerWallet(user?.wallet_address)) {
      router.push({ pathname: "/auth/importphrase", params: { startFresh: "1" } });
      return;
    }

    setCurrentState("");
    setLoading(true);
    try {
      const result = await createWalletForUser(username);
      if (!result.success) {
        setToast(result.message, "error");
        setCurrentState("start-wallet");
        return;
      }

      const currentUser = UserItem.getState().user;
      if (currentUser) {
        setUser({
          ...currentUser,
          wallet_address: result.walletAddress,
        });
      }
      setShowLegacyWalletOptions(false);
      setToast("Wallet created", "success");
      replaceToDashboard();
    } finally {
      setLoading(false);
    }
  };

  const loginWithContact = async (preParsed?: ParsedSmartContact) => {
    const parsed = preParsed ?? parseSmartContact(contactInput, selectedValue);
    if (parsed.mode === "invalid") {
      setToast(parsed.message, "error");
      return;
    }

    // Fresh attempt — clear remount locks from a prior failed navigation.
    loginProvisionLock = false;
    loginDashboardNavScheduled = false;
    reviewProvisionAttempted.current = false;

    setLoading(true);
    try {
      const response = await getCode(
        parsed.mode === "email"
          ? { email: parsed.email }
          : {
              phone_number: parsed.phoneE164,
              country: parsed.country,
            }
      );

      if (response.status !== false) {
        lastCodeContact.current = parsed;
        setOtpValue("");
        const serverPhone =
          typeof response.data.phone_number === "string" &&
          response.data.phone_number.startsWith("+")
            ? response.data.phone_number
            : "";
        setUserDetails({
          ...userDetails,
          username: response.data.username,
          wallet_address: response.data.wallet_address,
          email: response.data.email || (parsed.mode === "email" ? parsed.email : ""),
          mobileNumber: parsed.mode === "phone" ? parsed.mobileNumber : "",
          phoneE164: parsed.mode === "phone" ? parsed.phoneE164 : serverPhone,
        });
        setCurrentState("set-pin");
      } else {
        setToast(response.message || "Something went wrong", "error");
      }
    } finally {
      setLoading(false);
    }
  };

  const loginWithGoogleAccount = async (existingSession?: GoogleAuthSession) => {
    if (googleLoading) return;
    setGoogleLoading(true);
    let ownsGlobalLoading = false;
    try {
      const session = existingSession ?? (await signInWithGoogleForAuth());
      setLoading(true);
      ownsGlobalLoading = true;

      const response = await loginWithGoogle({
        google_id_token: session.idToken,
        google_id: session.id,
      });

      if (response.status !== false) {
        setToast("Signed in with Google", "success");
        await finishLoginFromServerUser(response.data, session.email, session);
        ownsGlobalLoading = false;
        return;
      }

      if (response.notFound) {
        const offered = await offerGoogleRestoreIfAvailable(session);
        if (offered) {
          setLoading(false);
          ownsGlobalLoading = false;
          return;
        }

        setToast("No account yet — pick a username to get started", "success");
        router.replace({
          pathname: "/auth/username",
          params: {
            contactMethod: "google",
            email: session.email,
          },
        });
        return;
      }

      setToast(response.message || "Google sign-in failed", "error");
    } catch (error) {
      setToast(getGoogleSignInErrorMessage(error), "error");
    } finally {
      setGoogleLoading(false);
      if (ownsGlobalLoading) setLoading(false);
    }
  };

  const loginWithAppleAccount = async (existingSession?: AppleAuthSession) => {
    if (appleLoading) return;
    setAppleLoading(true);
    let ownsGlobalLoading = false;
    try {
      const session = existingSession ?? (await signInWithAppleForAuth());
      setLoading(true);
      ownsGlobalLoading = true;

      const response = await loginWithApple({
        apple_id_token: session.identityToken,
        apple_id: session.id,
        email: session.email || undefined,
      });

      if (response.status !== false) {
        setToast("Signed in with Apple", "success");
        await finishLoginFromServerUser(
          response.data,
          session.email || response.data?.email || ""
        );
        ownsGlobalLoading = false;
        return;
      }

      if (response.notFound) {
        setToast("No account yet — pick a username to get started", "success");
        router.replace({
          pathname: "/auth/username",
          params: {
            contactMethod: "apple",
            email: session.email || "",
          },
        });
        return;
      }

      setToast(response.message || "Apple sign-in failed", "error");
    } catch (error) {
      setToast(getAppleSignInErrorMessage(error), "error");
    } finally {
      setAppleLoading(false);
      if (ownsGlobalLoading) setLoading(false);
    }
  };

  // Sign-up screen found an existing Google / Apple account and handed it over.
  useEffect(() => {
    if (resumeHandled.current || !navigationReady) return;
    if (resume === "google") {
      resumeHandled.current = true;
      const session = peekPendingGoogleAuth();
      if (session) void loginWithGoogleAccount(session);
    } else if (resume === "apple") {
      resumeHandled.current = true;
      const session = peekPendingAppleAuth();
      if (session) void loginWithAppleAccount(session);
    } else if (resume === "phone" && resumeParams.phoneE164 && resumeParams.mobileNumber) {
      // Sign-up found an existing account for this number: sign in to resume it.
      resumeHandled.current = true;
      setContactInput(resumeParams.mobileNumber);
      void loginWithContact({
        mode: "phone",
        mobileNumber: resumeParams.mobileNumber,
        callingCode: resumeParams.callingCode || "",
        country: resumeParams.country || "",
        phoneE164: resumeParams.phoneE164,
      });
    } else if (resume === "email" && resumeParams.email) {
      resumeHandled.current = true;
      setContactInput(resumeParams.email);
      void loginWithContact({ mode: "email", email: resumeParams.email });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per hand-off
  }, [resume, navigationReady]);

  const startWalletSheetGoogleRestore = async () => {
    setCurrentState("");
    setGoogleLoading(true);
    try {
      const session = await signInWithGoogleForAuth();
      const backup = await peekWalletBackup("google", {
        accessToken: session.accessToken,
        googleEmail: session.email,
      });
      if (!backup) {
        setToast("No Google Drive backup found for this account", "error");
        setCurrentState("start-wallet");
        return;
      }
      setGoogleRestoreSession(session);
      setRestoreProvider("google");
      setRestorePreview(backup);
      setRestoreOpen(true);
    } catch (error) {
      setToast(getGoogleSignInErrorMessage(error), "error");
      setCurrentState("start-wallet");
    } finally {
      setGoogleLoading(false);
    }
  };

  const startWalletSheetICloudRestore = async () => {
    setCurrentState("");
    setLoading(true);
    try {
      const backup = await peekWalletBackup("icloud");
      if (!backup) {
        setToast("No wallet backup found in your iCloud", "error");
        setCurrentState("start-wallet");
        return;
      }
      setGoogleRestoreSession(null);
      setRestoreProvider("icloud");
      setRestorePreview(backup);
      setRestoreOpen(true);
    } catch (error) {
      setToast(getBackupErrorMessage(error), "error");
      setCurrentState("start-wallet");
    } finally {
      setLoading(false);
    }
  };

  const restoreFromICloudAndLogin = async (secret: string) => {
    const restored = await restoreWallet("icloud", secret);
    if (restored.version === 1) setPin(secret);
    if (!(await isWalletUnlockedForUser(restored.walletAddress))) {
      throw new Error("Wallet secret was not saved on this device");
    }

    const currentUser = UserItem.getState().user;
    const base: ServerAuthUser = pendingServerLogin ?? {
      username: currentUser?.username || restored.username,
      email: currentUser?.email,
      phone_number: currentUser?.phoneE164 || currentUser?.mobileNumber,
      wallet_address: currentUser?.wallet_address,
    };

    // Backup wallet always wins over DB, matching the Google restore path.
    if (base.wallet_address !== restored.walletAddress) {
      const saved = await saveWalletAddress(restored.walletAddress, base.username);
      if (saved.status === false) {
        setToast(
          saved.message || "Signed in locally — account link will sync on next login",
          "success"
        );
      }
    }

    setRestoreOpen(false);
    setRestorePreview(null);
    setPendingServerLogin(null);

    await finishLoginFromServerUser(
      { ...base, wallet_address: restored.walletAddress },
      base.email,
      undefined,
      { skipRestoreOffer: true, clearGlobalLoading: false }
    );
  };

  const closeRestoreModal = () => {
    setRestoreOpen(false);
    if (pendingServerLogin) {
      const sessionUser = buildSessionUserFromServer(
        pendingServerLogin,
        googleRestoreSession?.email
      );
      setUser({
        ...sessionUser,
        wallet_address:
          pendingServerLogin.wallet_address || sessionUser.wallet_address,
      });
      setPendingServerLogin(null);
      void refreshLegacyWalletSheet({
        ...sessionUser,
        wallet_address:
          pendingServerLogin.wallet_address || sessionUser.wallet_address,
      });
      setCurrentState("start-wallet");
    } else if (user) {
      setCurrentState("start-wallet");
    }
    setGoogleRestoreSession(null);
    setRestorePreview(null);
  };

  /** `secret` is the backup password, or the app PIN for legacy backups. */
  const confirmRestoreLogin = async (secret: string) => {
    if (!restorePreview) return;
    if (restoreProvider === "google" && !googleRestoreSession) return;

    setRestoreLoading(true);
    setLoading(true);
    try {
      if (restoreProvider === "icloud") {
        await restoreFromICloudAndLogin(secret);
        return;
      }
      if (!googleRestoreSession) return;

      const restored = await restoreWallet("google", secret, {
        accessToken: googleRestoreSession.accessToken,
        googleEmail: googleRestoreSession.email,
      });
      if (restored.version === 1) setPin(secret);

      const unlocked = await isWalletUnlockedForUser(restored.walletAddress);
      if (!unlocked) {
        throw new Error("Wallet secret was not saved on this device");
      }
      await hydrateWalletFromSecret();

      const authSession = await refreshGoogleAuthSession(googleRestoreSession);
      const googleEmail = googleRestoreSession.email;
      const response = await loginWithGoogleBackup({
        google_id_token: authSession.idToken,
        google_id: authSession.id,
        username: restored.username,
        wallet_address: restored.walletAddress,
      });

      // Backup wallet always wins over DB (even if DB already had an address).
      const serverUser: ServerAuthUser = {
        ...(response.status !== false
          ? response.data
          : pendingServerLogin ?? {
              username: restored.username,
              email: googleEmail,
            }),
        wallet_address: restored.walletAddress,
        username:
          (response.status !== false
            ? response.data.username
            : pendingServerLogin?.username) || restored.username,
      };

      setRestoreOpen(false);
      setGoogleRestoreSession(null);
      setRestorePreview(null);
      setPendingServerLogin(null);

      if (response.status === false) {
        setToast(
          response.message ||
            "Signed in locally — account link will sync on next login",
          "success"
        );
      }

      await finishLoginFromServerUser(
        serverUser,
        googleEmail,
        authSession,
        { skipRestoreOffer: true, clearGlobalLoading: false }
      );
    } catch (error) {
      setToast(getBackupErrorMessage(error), "error");
    } finally {
      setRestoreLoading(false);
      setLoading(false);
    }
  };

  const verifyPin = async () => {
    if (pinValue.length < 4) {
      setToast("Invalid Pin", "error");
      otpRef.current?.clear();
      return;
    }
    if (pinValue === pin) {
      const unlocked = await isWalletUnlockedForUser(user?.wallet_address);
      if (!unlocked) {
        setToast("Restore your wallet to continue", "error");
        setPinSignin(false);
        if (user) {
          if (accountMissingServerWallet(user.wallet_address)) {
            await silentProvisionWallet({
              id: user.id,
              username: user.username,
              mobileNumber: user.mobileNumber,
              phoneE164: user.phoneE164,
              email: user.email,
              wallet_address: user.wallet_address || "",
              pin: user.pin || "",
            });
            return;
          }
          await refreshLegacyWalletSheet({
            id: user.id,
            username: user.username,
            mobileNumber: user.mobileNumber,
            phoneE164: user.phoneE164,
            email: user.email,
            wallet_address: user.wallet_address || "",
            pin: user.pin || "",
          });
        }
        setCurrentState("start-wallet");
        return;
      }
      await hydrateWalletFromSecret();
      setToast("Pin Verified", "success");
      replaceToDashboard();
    } else {
      otpRef.current?.clear();
      const failedAttempts = attempts + 1;
      setAttempts(failedAttempts);
      const attemptsLeft = MAX_PIN_ATTEMPTS - failedAttempts;

      if (attemptsLeft <= 0) {
        setToast("You have reached the maximum number of attempts", "error");
        setCurrentState("");
        setPinSignin(false);
        setAttempts(0);
        const secret = await getWalletSecret().catch(() => null);
        if (secret) await archiveWalletSecret(secret).catch(() => undefined);
        clearData();
        // exitApp is a no-op on iOS; the cleared session leaves the user on sign-in.
        if (Platform.OS === "android") {
          BackHandler.exitApp();
        }
        return;
      }

      setToast(
        `Invalid Pin, ${attemptsLeft} attempt${attemptsLeft === 1 ? "" : "s"} left`,
        "error"
      );
    }
  };

  const verifyOtp = async () => {
    if (verifyingOtp) return;
    if (otpValue.length < 6) {
      setToast("Enter the 6-digit code", "error");
      return;
    }
    loginProvisionLock = false;
    loginDashboardNavScheduled = false;
    reviewProvisionAttempted.current = false;
    setVerifyingOtp(true);
    setLoading(true);
    try {
      const response = await verifyCode(otpValue, userDetails.username);
      if (response.status === false) {
        setToast(response.message || "Something went wrong", "error");
        return;
      }
      setToast("Verification successful", "success");
      setOtpValue("");
      setCurrentState("");
      await finishLoginFromServerUser(
        {
          username: userDetails.username,
          wallet_address: userDetails.wallet_address,
          email: userDetails.email,
          phone_number: userDetails.phoneE164 || undefined,
        },
        undefined,
        undefined,
        { clearGlobalLoading: false }
      );
    } catch (error) {
      setToast(
        error instanceof Error ? error.message : "Verification failed",
        "error"
      );
    } finally {
      setVerifyingOtp(false);
      setLoading(false);
    }
  };

  const resendLoginOtp = async () => {
    const parsed =
      lastCodeContact.current ?? parseSmartContact(contactInput, selectedValue);
    if (parsed.mode === "invalid") {
      setToast(parsed.message, "error");
      return;
    }
    const response = await getCode(
      parsed.mode === "email"
        ? { email: parsed.email }
        : { phone_number: parsed.phoneE164, country: parsed.country }
    );
    if (response.status === false) {
      setToast(response.message || "Could not send a new code", "error");
      return;
    }
    setToast(
      parsed.mode === "email"
        ? "A new code is on its way. Check your spam folder if it doesn't arrive."
        : "A new code is on its way",
      "success"
    );
  };

  const signUpFooter = (
    <AuthFlowFooter
      prompt="Don't have an Account?"
      actionLabel="Sign up"
      onPress={() => router.replace("/auth/register")}
    />
  );

  return (
    <>
      {fingerPrintSigning ? (
        <View className="relative bg-grey dark:bg-dark flex-1 w-full justify-center items-center px-4">
          <View className="w-full max-w-md flex justify-center gap-y-10 items-center">
            <View className="h-40 w-40 rounded-full">
              <Image
                source={require("@/assets/images/icon.png")}
                style={{ width: "100%", height: "100%" }}
                contentFit="contain"
              />
            </View>

            <TouchableOpacity
              onPress={BiometricAuth}
              className="bg-purple py-5 flex flex-row justify-center items-center gap-x-3 rounded-full overflow-hidden w-full"
            >
              <View className="h-6 w-6 rounded-full">
                <Image
                  source={require("@/assets/images/biometric2.png")}
                  style={{ width: "100%", height: "100%" }}
                  contentFit="contain"
                />
              </View>

              <CText className="text-white text-[1.5rem] font-bold">
                Unlock with Biometric
              </CText>
            </TouchableOpacity>

            <View className={authUi.headerGap}>
              <CText
                style={{ fontFamily: "bold" }}
                className="text-[1rem] text-center"
              >
                Tap to login with your biometrics
              </CText>
              <TouchableOpacity onPress={() => setFingerPrintSigning(false)}>
                <CText
                  textColor="text-purple"
                  className="text-[1rem] text-center"
                >
                  or sign in with Apple, Google, email, or phone
                </CText>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      ) : (
        <AuthFlowScreen footer={signUpFooter}>
          {pinSignin ? (
            <>
              <AuthFlowHeader
                showLogo
                title="Welcome back!"
                subtitle="Let's make handsfreee transactions"
              />

              <CText className={`${authUi.subtitle} text-center`}>
                Enter your pin
              </CText>

              <AuthCard className="items-center">
                <OtpInput
                  ref={otpRef}
                  secureTextEntry={true}
                  focusColor={"#971BB2"}
                  theme={compactOtpInputTheme}
                  textProps={{
                    style: {
                      fontFamily: "bold",
                      fontSize: 18,
                      color: isDarkMode ? "white" : "black",
                    },
                  }}
                  blurOnFilled={true}
                  numberOfDigits={4}
                  onFilled={(text) => {
                    setPinValue(text);
                  }}
                />
              </AuthCard>

              <Buttons
                buttonType="pressable"
                onPress={() => verifyPin()}
                text="Login"
                loading={isLoading}
                type="primary"
              />
            </>
          ) : (
            <>
              <AuthFlowHeader
                showLogo
                title="Welcome back!"
                subtitle="Use your email or mobile number to sign in."
              />

              <SmartContactInput
                value={contactInput}
                onChangeText={setContactInput}
                selectedValue={selectedValue}
                onCountryChange={setSelectedValue}
              />

              <Buttons
                buttonType="pressable"
                onPress={() => loginWithContact()}
                text="Login"
                loading={isLoading && !googleLoading && !appleLoading}
                type="primary"
              />

              {appleEnabled || googleEnabled ? (
                <View className="mt-2 w-full flex-row items-center justify-center gap-6">
                  {appleEnabled ? (
                    <AppleSignInButton
                      loading={appleLoading}
                      onPress={() => loginWithAppleAccount()}
                    />
                  ) : null}
                  {googleEnabled ? (
                    <GoogleSignInButton
                      loading={googleLoading}
                      onPress={() => loginWithGoogleAccount()}
                      accessibilityLabel="Sign in with Google"
                    />
                  ) : null}
                </View>
              ) : null}
            </>
          )}
        </AuthFlowScreen>
      )}

      <Otpsheet
        open={currentState === "set-pin"}
        verifyOtp={verifyOtp}
        setOtpValue={(text) => setOtpValue(text)}
        loading={verifyingOtp}
        onResend={resendLoginOtp}
        onCancel={() => {
          setCurrentState("");
          setOtpValue("");
        }}
        hint={
          isAppReviewEmail(contactInput) ||
          isAppReviewEmail(userDetails.email) ||
          isAppReviewPhone(contactInput) ||
          isAppReviewPhone(userDetails.mobileNumber)
            ? "Enter the one-time code from the App Review notes. No message is sent for this demo account."
            : userDetails.email && !userDetails.mobileNumber
              ? "Your one time password has been sent to your email. Can't find it? Check your spam or junk folder."
              : "Your one time password has been sent to your whatsapp number"
        }
      />

      <WalletSheet
        open={currentState === "start-wallet"}
        showLegacyOptions={showLegacyWalletOptions}
        onCreateWallet={handleLegacyCreateWallet}
        onRestoreFromGoogle={
          googleEnabled ? startWalletSheetGoogleRestore : undefined
        }
        onRestoreFromICloud={
          icloudEnabled ? startWalletSheetICloudRestore : undefined
        }
        onSwitchAccount={() => {
          // Only drop the sign-in; this device has no usable wallet for the account.
          setCurrentState("");
          setShowLegacyWalletOptions(false);
          setPendingServerLogin(null);
          setUser(null);
          void clearSessionToken();
        }}
      />

      <PinConfirmModal
        visible={restoreOpen && restorePreview?.version === 1}
        title={`Restore from ${BACKUP_PROVIDER_LABEL[restoreProvider]}`}
        subtitle={
          restorePreview
            ? `Enter the app PIN you used when you backed up @${restorePreview.username}.`
            : "Enter your app PIN to restore your wallet."
        }
        confirmLabel="Restore & sign in"
        loading={restoreLoading}
        onClose={closeRestoreModal}
        onConfirm={confirmRestoreLogin}
      />

      <BackupPasswordModal
        visible={restoreOpen && restorePreview?.version === 2}
        mode="enter"
        title={`Restore from ${BACKUP_PROVIDER_LABEL[restoreProvider]}`}
        subtitle={
          restorePreview
            ? `Enter the backup password for @${restorePreview.username}.`
            : "Enter your backup password to restore your wallet."
        }
        confirmLabel="Restore & sign in"
        loading={restoreLoading}
        onClose={closeRestoreModal}
        onConfirm={confirmRestoreLogin}
      />
    </>
  );
}
