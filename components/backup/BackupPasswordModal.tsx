import React, { useEffect, useState } from "react";
import { View } from "react-native";
import { BottomSheetTextInput } from "@gorhom/bottom-sheet";

import CText from "@/components/TextComp";
import Buttons from "@/components/ButtonComp";
import DragableSheet from "@/components/CustomItems/DragableSheet";
import { useThemeContext } from "@/context/ThemeContext";
import { validateBackupPassword } from "@/services/backup/walletBackupCrypto";

type BackupPasswordModalProps = {
  visible: boolean;
  /** "create" asks for the password twice; "enter" unlocks an existing backup. */
  mode: "create" | "enter";
  title: string;
  subtitle: string;
  confirmLabel?: string;
  loading?: boolean;
  onClose: () => void;
  onConfirm: (password: string) => void;
};

export default function BackupPasswordModal({
  visible,
  mode,
  title,
  subtitle,
  confirmLabel = "Continue",
  loading = false,
  onClose,
  onConfirm,
}: BackupPasswordModalProps) {
  const { isDarkMode } = useThemeContext();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) {
      setPassword("");
      setConfirmPassword("");
      setError(null);
    }
  }, [visible]);

  const handleConfirm = () => {
    if (loading) return;
    if (mode === "create") {
      const problem = validateBackupPassword(password);
      if (problem) {
        setError(problem);
        return;
      }
      if (password !== confirmPassword) {
        setError("Passwords do not match");
        return;
      }
    } else if (!password) {
      setError("Enter your backup password");
      return;
    }
    setError(null);
    onConfirm(password);
  };

  if (!visible) return null;

  const inputClass =
    "bg-white dark:bg-accent2 rounded-2xl px-4 py-4 text-[16px] text-dark dark:text-white";
  const placeholderColor = isDarkMode ? "#9ca3af" : "#6b7280";

  return (
    <DragableSheet
      snapPoints={[mode === "create" ? "72%" : "58%"]}
      panClose
      close={onClose}
      child={
        <View className="py-4 w-full h-fit gap-y-6 flex-1 flex-col justify-between">
          <View className="w-full gap-y-2">
            <CText style={{ fontFamily: "bold" }} className="text-[1.35rem] leading-8 text-center">
              {title}
            </CText>
            <CText
              style={{ fontFamily: "md" }}
              className="text-[1.0625rem] leading-6 text-center px-2 text-black/80 dark:text-white/85"
            >
              {subtitle}
            </CText>
          </View>

          <View className="flex-1 bg-grey dark:bg-accent rounded-3xl gap-y-3 px-4 py-5">
            <BottomSheetTextInput
              value={password}
              onChangeText={(value) => {
                setPassword(value);
                setError(null);
              }}
              placeholder={mode === "create" ? "Backup password" : "Enter backup password"}
              placeholderTextColor={placeholderColor}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              textContentType={mode === "create" ? "newPassword" : "password"}
              className={inputClass}
              style={{ fontFamily: "md" }}
            />
            {mode === "create" ? (
              <BottomSheetTextInput
                value={confirmPassword}
                onChangeText={(value) => {
                  setConfirmPassword(value);
                  setError(null);
                }}
                placeholder="Confirm backup password"
                placeholderTextColor={placeholderColor}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                textContentType="newPassword"
                className={inputClass}
                style={{ fontFamily: "md" }}
              />
            ) : null}
            {error ? (
              <CText className="text-red-500 text-sm px-1">{error}</CText>
            ) : mode === "create" ? (
              <CText className="text-gray-500 dark:text-gray-400 text-sm px-1">
                At least 8 characters, not just numbers. You will need it to restore, and it
                cannot be reset.
              </CText>
            ) : null}
          </View>

          <Buttons
            buttonType="pressable"
            onPress={handleConfirm}
            text={confirmLabel}
            loading={loading}
            type="primary"
          />
        </View>
      }
    />
  );
}
