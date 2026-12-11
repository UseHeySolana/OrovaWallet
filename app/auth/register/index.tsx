import { useEffect, useState } from "react";
import { Platform, View } from "react-native";
import Buttons from "@/components/ButtonComp";
import { router } from "expo-router";
import AppSettings from "@/utils/store/settingsstore.store";
import SmartContactInput, {
  DEFAULT_COUNTRY,
} from "@/components/auth/SmartContactInput";
import LegalConsentNotice from "@/components/auth/LegalConsentNotice";
import AuthFlowScreen from "@/components/auth/AuthFlowScreen";
import AuthFlowFooter from "@/components/auth/AuthFlowFooter";
import AuthFlowHeader from "@/components/auth/AuthFlowHeader";
import GoogleSignInButton from "@/components/auth/GoogleSignInButton";
import AppleSignInButton from "@/components/auth/AppleSignInButton";
import {
  CountrySelection,
  parseSmartContact,
} from "@/utils/contact/smartContact";
import {
  getGoogleSignInErrorMessage,
  signInWithGoogleForAuth,
} from "@/services/google/googleAuth";
import { isGoogleSignInConfigured } from "@/utils/google/googleConfig";
import { loginWithApple, loginWithGoogle } from "@/utils/request/db";
import {
  getAppleSignInErrorMessage,
  isAppleSignInAvailable,
  signInWithAppleForAuth,
} from "@/services/apple/appleAuth";

export default function RegisterContact() {
  const { setToast } = AppSettings();

  const [contactInput, setContactInput] = useState("");
  const [selectedValue, setSelectedValue] =
    useState<CountrySelection>(DEFAULT_COUNTRY);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [appleLoading, setAppleLoading] = useState(false);
  const [appleEnabled, setAppleEnabled] = useState(Platform.OS === "ios");

  const googleEnabled = isGoogleSignInConfigured();

  useEffect(() => {
    let cancelled = false;
    isAppleSignInAvailable().then((available) => {
      if (!cancelled) setAppleEnabled(available);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const continueToUsername = () => {
    const parsed = parseSmartContact(contactInput, selectedValue);
    if (parsed.mode === "invalid") {
      setToast(parsed.message, "error");
      return;
    }

    if (parsed.mode === "email") {
      router.push({
        pathname: "/auth/username",
        params: {
          contactMethod: "email",
          email: parsed.email,
        },
      });
      return;
    }

    router.push({
      pathname: "/auth/username",
      params: {
        contactMethod: "phone",
        mobileNumber: parsed.mobileNumber,
        callingCode: parsed.callingCode,
        country: parsed.country,
      },
    });
  };

  const resumeAsLogin = (provider: "google" | "apple") => {
    setToast("You already have an account — signing you in", "success");
    router.replace({ pathname: "/auth/login", params: { resume: provider } });
  };

  const continueWithGoogle = async () => {
    if (googleLoading) return;
    setGoogleLoading(true);
    try {
      const session = await signInWithGoogleForAuth();
      const existing = await loginWithGoogle({
        google_id_token: session.idToken,
        google_id: session.id,
      });
      if (existing.status !== false) {
        resumeAsLogin("google");
        return;
      }
      if (!existing.notFound) {
        setToast(existing.message || "Google sign-in failed", "error");
        return;
      }
      router.push({
        pathname: "/auth/username",
        params: {
          contactMethod: "google",
          email: session.email,
        },
      });
    } catch (error) {
      setToast(getGoogleSignInErrorMessage(error), "error");
    } finally {
      setGoogleLoading(false);
    }
  };

  const continueWithApple = async () => {
    if (appleLoading) return;
    setAppleLoading(true);
    try {
      const session = await signInWithAppleForAuth();
      const existing = await loginWithApple({
        apple_id_token: session.identityToken,
        apple_id: session.id,
        email: session.email || undefined,
      });
      if (existing.status !== false) {
        resumeAsLogin("apple");
        return;
      }
      if (!existing.notFound) {
        setToast(existing.message || "Apple sign-in failed", "error");
        return;
      }
      router.push({
        pathname: "/auth/username",
        params: {
          contactMethod: "apple",
          email: session.email || "",
        },
      });
    } catch (error) {
      setToast(getAppleSignInErrorMessage(error), "error");
    } finally {
      setAppleLoading(false);
    }
  };

  return (
    <AuthFlowScreen footer={<AuthFlowFooter />}>
      <AuthFlowHeader
        showLogo
        title="Create your account"
        subtitle="Sign up with your email or mobile number to get started."
      />

      <SmartContactInput
        value={contactInput}
        onChangeText={setContactInput}
        selectedValue={selectedValue}
        onCountryChange={setSelectedValue}
      />

      <View>
        <Buttons
          buttonType="pressable"
          onPress={continueToUsername}
          text="Continue"
          type="primary"
        />
        <LegalConsentNotice />
      </View>

      {appleEnabled || googleEnabled ? (
        <View className="mt-2 w-full flex-row items-center justify-center gap-6">
          {appleEnabled ? (
            <AppleSignInButton
              loading={appleLoading}
              onPress={continueWithApple}
              accessibilityLabel="Sign up with Apple"
            />
          ) : null}
          {googleEnabled ? (
            <GoogleSignInButton
              loading={googleLoading}
              onPress={continueWithGoogle}
              accessibilityLabel="Sign up with Google"
            />
          ) : null}
        </View>
      ) : null}
    </AuthFlowScreen>
  );
}
