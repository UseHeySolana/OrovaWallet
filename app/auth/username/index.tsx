import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import UserItem from "@/utils/store/userstore.store";
import Buttons from "@/components/ButtonComp";
import { getCode, registerUser, verifyCode } from "@/utils/request/db";
import Otpsheet from "@/components/Sheets/OtpSheets";
import { toPhoneE164 } from "@/utils/phone/phoneE164";
import AuthFlowScreen from "@/components/auth/AuthFlowScreen";
import AuthFlowFooter from "@/components/auth/AuthFlowFooter";
import AuthFlowHeader from "@/components/auth/AuthFlowHeader";
import UsernameField, {
  UsernameAvailabilityStatus,
} from "@/components/auth/UsernameField";
import AppSettings from "@/utils/store/settingsstore.store";
import CText from "@/components/TextComp";
import { authUi } from "@/components/auth/authUi";
import {
  consumePendingGoogleAuth,
  peekPendingGoogleAuth,
} from "@/services/google/googleAuth";
import {
  consumePendingAppleAuth,
  peekPendingAppleAuth,
} from "@/services/apple/appleAuth";
import { createWalletForUser } from "@/utils/wallet/createWalletForUser";

type RegisterParams = {
  contactMethod?: "phone" | "email" | "google" | "apple";
  email?: string;
  mobileNumber?: string;
  callingCode?: string;
  country?: string;
};

export default function Username() {
  const params = useLocalSearchParams<RegisterParams>();

  const contactMethod =
    params.contactMethod === "email"
      ? "email"
      : params.contactMethod === "google"
        ? "google"
        : params.contactMethod === "apple"
          ? "apple"
          : "phone";
  const email = typeof params.email === "string" ? params.email : "";
  const mobileNumber =
    typeof params.mobileNumber === "string" ? params.mobileNumber : "";
  const callingCode =
    typeof params.callingCode === "string" ? params.callingCode : "234";
  const country = typeof params.country === "string" ? params.country : "Nigeria";
  const phoneE164 =
    contactMethod === "phone" && mobileNumber
      ? toPhoneE164(mobileNumber, callingCode)
      : "";

  const [username, setUsername] = useState("");
  const [usernameStatus, setUsernameStatus] =
    useState<UsernameAvailabilityStatus>("idle");
  const [otpValue, setOtpValue] = useState("");
  const [verifying, setVerifying] = useState(false);
  const { setUser, user } = UserItem();
  const { setLoading, isLoading, setToast } = AppSettings();
  const [currentState, setCurrentState] = useState<"set-pin" | "">("");
  const [registeredUserId, setRegisteredUserId] = useState<number | undefined>();
  const submitting = useRef(false);
  /** Account exists on the server; only the wallet step is left (retry after a failure). */
  const [accountReady, setAccountReady] = useState<{
    id?: number;
    username: string;
    mobileNumber: string;
    phoneE164?: string;
    email?: string;
  } | null>(null);

  // Captured once: the pending sessions are cleared after sign-up, and re-reading them
  // on later renders would make this screen think the contact went missing.
  const [googleSession] = useState(() =>
    contactMethod === "google" ? peekPendingGoogleAuth() : null
  );
  const [appleSession] = useState(() =>
    contactMethod === "apple" ? peekPendingAppleAuth() : null
  );

  const hasContact =
    contactMethod === "google"
      ? email.length > 0 && Boolean(googleSession?.idToken)
      : contactMethod === "apple"
        ? Boolean(appleSession?.identityToken)
        : contactMethod === "email"
          ? email.length > 0
          : mobileNumber.length > 0;

  const canSignUp = usernameStatus === "available";
  const isGoogleSignup = contactMethod === "google";
  const isAppleSignup = contactMethod === "apple";
  const isSocialSignup = isGoogleSignup || isAppleSignup;

  useEffect(() => {
    if (user?.wallet_address?.trim()) {
      router.replace("/dashboard");
      return;
    }
    if (!hasContact) {
      router.replace("/auth/register");
    }
  }, [user?.wallet_address, hasContact]);

  const finishSignupWithWallet = async (sessionUser: {
    id?: number;
    username: string;
    mobileNumber: string;
    phoneE164?: string;
    email?: string;
  }) => {
    setAccountReady(sessionUser);
    setUser({
      ...sessionUser,
      id: sessionUser.id ?? registeredUserId,
      pin: "",
      wallet_address: "",
    });

    const result = await createWalletForUser(sessionUser.username);
    if (!result.success) {
      setToast(`${result.message}. Tap the button to try again.`, "error");
      return;
    }

    setToast("Account created — set a PIN and back up your wallet", "success");
    router.replace("/dashboard");
  };

  const retryWalletSetup = async () => {
    if (!accountReady || submitting.current) return;
    submitting.current = true;
    setLoading(true);
    try {
      await finishSignupWithWallet(accountReady);
    } finally {
      submitting.current = false;
      setLoading(false);
    }
  };

  const saveUserToDB = async () => {
    if (accountReady) {
      await retryWalletSetup();
      return;
    }
    if (!username.trim() || !canSignUp || submitting.current) {
      return;
    }
    if (!hasContact) {
      setToast("Contact details missing. Please start again.", "error");
      router.replace("/auth/register");
      return;
    }

    submitting.current = true;
    setLoading(true);
    try {
      const socialEmail =
        (isGoogleSignup ? googleSession?.email : undefined) ||
        (isAppleSignup ? appleSession?.email || email : undefined) ||
        email;

      const response = await registerUser({
        username: username.trim(),
        phone_number: contactMethod === "phone" ? phoneE164 : undefined,
        email:
          contactMethod === "email" || isSocialSignup
            ? socialEmail || undefined
            : undefined,
        country: contactMethod === "phone" ? country : undefined,
        google_id_token: googleSession?.idToken,
        google_id: googleSession?.id,
        apple_id_token: appleSession?.identityToken,
        apple_id: appleSession?.id,
      });

      if (response.status === false) {
        if ("code" in response && response.code === "account_exists" && !isSocialSignup) {
          setToast(response.message, "success");
          router.replace({
            pathname: "/auth/login",
            params:
              contactMethod === "phone"
                ? { resume: "phone", mobileNumber, callingCode, country, phoneE164 }
                : { resume: "email", email: email.trim().toLowerCase() },
          });
          return;
        }
        setToast(response.message, "error");
        return;
      }

      const serverUserId =
        typeof response.data?.id === "number" ? response.data.id : undefined;
      if (serverUserId != null) {
        setRegisteredUserId(serverUserId);
      }

      if (isSocialSignup) {
        if (isGoogleSignup) consumePendingGoogleAuth();
        if (isAppleSignup) consumePendingAppleAuth();
        await finishSignupWithWallet({
          id: serverUserId,
          username: username.trim(),
          mobileNumber: "",
          email: socialEmail || response.data?.email || "",
        });
        return;
      }
      setOtpValue("");
      setCurrentState("set-pin");
    } catch (error) {
      setToast(
        error instanceof Error ? error.message : "Could not create account",
        "error"
      );
    } finally {
      submitting.current = false;
      setLoading(false);
    }
  };

  const verifyOtp = async () => {
    if (verifying) return;
    if (otpValue.length < 6) {
      setToast("Enter the 6-digit code", "error");
      return;
    }
    setVerifying(true);
    setLoading(true);
    try {
      const response = await verifyCode(otpValue, username.trim());
      if (response.status === false) {
        setToast(response.message || "Something went wrong", "error");
        return;
      }
      setToast("Verification successful", "success");
      setCurrentState("");
      await finishSignupWithWallet({
        id: registeredUserId,
        username: username.trim(),
        mobileNumber: contactMethod === "phone" ? mobileNumber : "",
        phoneE164: contactMethod === "phone" ? phoneE164 : undefined,
        email: contactMethod === "email" ? email : undefined,
      });
    } catch (error) {
      setToast(
        error instanceof Error ? error.message : "Verification failed",
        "error"
      );
    } finally {
      setVerifying(false);
      setLoading(false);
    }
  };

  const resendOtp = async () => {
    const response = await getCode(
      contactMethod === "email"
        ? { email }
        : { phone_number: phoneE164, country }
    );
    if (response.status === false) {
      setToast(response.message || "Could not send a new code", "error");
      return;
    }
    setToast(
      contactMethod === "email"
        ? "A new code is on its way. Check your spam folder if it doesn't arrive."
        : "A new code is on its way",
      "success"
    );
  };

  const cancelOtp = () => {
    setCurrentState("");
    setOtpValue("");
    router.replace("/auth/register");
  };

  return (
    <>
      <AuthFlowScreen footer={<AuthFlowFooter />}>
        <AuthFlowHeader
          showLogo
          title="Pick a username"
          subtitle={
            isSocialSignup
              ? "Choose a unique username — we'll create your wallet automatically."
              : "Your username will be unique and can be used to make transactions."
          }
        />

        {isGoogleSignup ? (
          <View className={`${authUi.headerContentWidth} self-center`}>
            <CText className={`${authUi.caption} text-center`}>
              Signed in with Google as{" "}
              <CText style={{ fontFamily: "bold" }} className={authUi.caption}>
                {email}
              </CText>
            </CText>
          </View>
        ) : null}

        {isAppleSignup ? (
          <View className={`${authUi.headerContentWidth} self-center`}>
            <CText className={`${authUi.caption} text-center`}>
              {email
                ? "Signed in with Apple as "
                : "Signed in with Apple. Choose a username to finish setup."}
              {email ? (
                <CText style={{ fontFamily: "bold" }} className={authUi.caption}>
                  {email}
                </CText>
              ) : null}
            </CText>
          </View>
        ) : null}

        {accountReady ? (
          <CText className={`${authUi.caption} text-center`}>
            @{accountReady.username} is created. Finish setting up your wallet.
          </CText>
        ) : (
          <UsernameField
            value={username}
            onChangeText={setUsername}
            onStatusChange={setUsernameStatus}
            contactPhone={phoneE164 || undefined}
            contactEmail={contactMethod === "email" ? email : undefined}
          />
        )}

        <View style={{ opacity: canSignUp || accountReady ? 1 : 0.45 }}>
          <Buttons
            buttonType="pressable"
            onPress={() => {
              if (canSignUp || accountReady) saveUserToDB();
            }}
            text={
              accountReady
                ? "Finish wallet setup"
                : isSocialSignup
                  ? "Create account & wallet"
                  : "Sign up"
            }
            loading={isLoading}
            type="primary"
          />
        </View>
      </AuthFlowScreen>

      <Otpsheet
        open={currentState === "set-pin"}
        verifyOtp={verifyOtp}
        setOtpValue={(text) => setOtpValue(text)}
        loading={verifying}
        onResend={resendOtp}
        onCancel={cancelOtp}
        hint={
          contactMethod === "email"
            ? `We sent a 6-digit code to ${email}. Can't find it? Check your spam or junk folder.`
            : "Your one time password has been sent to your WhatsApp number"
        }
      />
    </>
  );
}
