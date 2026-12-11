import { useState } from "react";
import { View } from "react-native";
import { BottomSheetTextInput } from "@gorhom/bottom-sheet";
import DragableSheet from "../CustomItems/DragableSheet";
import { CText } from "../TextComp";
import Buttons from "../ButtonComp";
import { useThemeContext } from "@/context/ThemeContext";
import { getCode } from "@/utils/request/db";
import { createWalletForUser } from "@/utils/wallet/createWalletForUser";
import AppSettings from "@/utils/store/settingsstore.store";
import UserItem from "@/utils/store/userstore.store";

interface ReplaceWalletSheetProps {
  open: boolean;
  onClose: () => void;
  onReplaced: () => void;
}

const CONFIRM_WORD = "REPLACE";

function codeDestination(user: { email?: string; phoneE164?: string } | null) {
  const email = user?.email?.trim().toLowerCase() || "";
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { payload: { email }, label: email, isEmail: true };
  }
  const phone = user?.phoneE164?.trim() || "";
  if (phone.startsWith("+")) {
    return { payload: { phone_number: phone }, label: phone, isEmail: false };
  }
  return null;
}

export default function ReplaceWalletSheet(props: ReplaceWalletSheetProps) {
  if (!props.open) return null;
  return <ReplaceWalletSheetContent {...props} />;
}

function ReplaceWalletSheetContent({ onClose, onReplaced }: ReplaceWalletSheetProps) {
  const { isDarkMode } = useThemeContext();
  const { user } = UserItem();
  const { setToast } = AppSettings();
  const [step, setStep] = useState<"warn" | "code">("warn");
  const [confirmText, setConfirmText] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);

  const destination = codeDestination(user);
  const inputClass =
    "px-4 py-3 rounded-2xl bg-grey dark:bg-accent2 text-dark dark:text-white text-[1.05rem]";
  const placeholderColor = isDarkMode ? "#888" : "#999";

  const sendCode = async () => {
    if (confirmText.trim().toUpperCase() !== CONFIRM_WORD) {
      setToast(`Type ${CONFIRM_WORD} to confirm you understand`, "error");
      return;
    }
    if (!destination) {
      setToast("Add an email or mobile number to your account first.", "error");
      return;
    }
    setBusy(true);
    try {
      const response = await getCode(destination.payload);
      if (response.status === false) {
        setToast(response.message || "Could not send a code", "error");
        return;
      }
      setCode("");
      setStep("code");
    } finally {
      setBusy(false);
    }
  };

  const replace = async () => {
    if (!user?.username) {
      setToast("Sign in again to continue", "error");
      return;
    }
    if (code.trim().length < 4) {
      setToast("Enter the code we sent you", "error");
      return;
    }
    setBusy(true);
    try {
      const result = await createWalletForUser(user.username, {
        replaceWithCode: code.trim(),
      });
      if (!result.success) {
        setToast(result.message, "error");
        return;
      }
      setToast("New wallet ready. Back up its secret phrase now.", "success");
      onReplaced();
    } finally {
      setBusy(false);
    }
  };

  return (
    <DragableSheet
      snapPoints={["70%"]}
      panClose
      close={onClose}
      child={
        <View className="flex-1 px-2 gap-y-4">
          <CText style={{ fontFamily: "bold" }} className="text-[1.15rem] text-center">
            Start fresh with a new wallet
          </CText>

          {step === "warn" ? (
            <>
              <CText className="text-[1rem] leading-6 text-black/80 dark:text-white/85">
                Your account will get a brand-new wallet. Anything left in your old wallet
                stays there, and only its secret phrase can recover it. We can&apos;t get it
                back for you.
              </CText>
              <CText className="text-[1rem] leading-6 text-black/80 dark:text-white/85">
                Payments sent to @{user?.username} after this go to the new wallet.
              </CText>
              <CText style={{ fontFamily: "bold" }} className="text-[0.95rem]">
                Type {CONFIRM_WORD} to continue
              </CText>
              <BottomSheetTextInput
                value={confirmText}
                onChangeText={setConfirmText}
                autoCapitalize="characters"
                autoCorrect={false}
                placeholder={CONFIRM_WORD}
                placeholderTextColor={placeholderColor}
                className={inputClass}
                style={{ fontFamily: "bold" }}
              />
              <View className="mt-auto pb-4 gap-y-3">
                <Buttons
                  text={
                    destination
                      ? `Send code to ${destination.label}`
                      : "Send verification code"
                  }
                  onPress={sendCode}
                  loading={busy}
                />
                <Buttons type="secondary" buttonType="feedback" text="Cancel" onPress={onClose} />
              </View>
            </>
          ) : (
            <>
              <CText className="text-[1rem] leading-6 text-black/80 dark:text-white/85">
                Enter the 6-digit code we sent to {destination?.label}.
                {destination?.isEmail
                  ? " Can't find it? Check your spam or junk folder."
                  : ""}
              </CText>
              <BottomSheetTextInput
                value={code}
                onChangeText={(text) => setCode(text.replace(/\D/g, "").slice(0, 6))}
                keyboardType="number-pad"
                placeholder="123456"
                placeholderTextColor={placeholderColor}
                className={inputClass}
                style={{ fontFamily: "bold", letterSpacing: 4 }}
              />
              <View className="mt-auto pb-4 gap-y-3">
                <Buttons text="Create new wallet" onPress={replace} loading={busy} />
                <Buttons
                  type="secondary"
                  buttonType="feedback"
                  text="Send a new code"
                  onPress={sendCode}
                />
              </View>
            </>
          )}
        </View>
      }
    />
  );
}
