import { useEffect, useState } from "react";
import { KeyboardAvoidingView, TouchableOpacity, View } from "react-native";
import DragableSheet from "../CustomItems/DragableSheet";
import CText from "../TextComp";
import { OtpInput } from "react-native-otp-entry";
import { useThemeContext } from "@/context/ThemeContext";
import Buttons from "../ButtonComp";
import { compactOtpInputTheme } from "@/components/otpInputTheme";

const RESEND_COOLDOWN_SECONDS = 30;

interface OTPSheet {
    open: boolean
    verifyOtp: () => void;
    setOtpValue: (text: string) => void;
    hint?: string;
    loading?: boolean;
    /** Shows a "Resend code" link (with cooldown) when provided. */
    onResend?: () => Promise<void> | void;
    /** Shows a "Use a different number or email" link when provided. */
    onCancel?: () => void;
}
const Otpsheet = ({ open, verifyOtp, setOtpValue, hint, loading, onResend, onCancel }: OTPSheet) => {
    const { isDarkMode } = useThemeContext();
    const [cooldown, setCooldown] = useState(RESEND_COOLDOWN_SECONDS);
    const [resending, setResending] = useState(false);

    useEffect(() => {
        if (open) setCooldown(RESEND_COOLDOWN_SECONDS);
    }, [open]);

    useEffect(() => {
        if (!open || cooldown <= 0) return;
        const timer = setTimeout(() => setCooldown((value) => value - 1), 1000);
        return () => clearTimeout(timer);
    }, [open, cooldown]);

    const resend = async () => {
        if (!onResend || cooldown > 0 || resending) return;
        setResending(true);
        try {
            await onResend();
            setCooldown(RESEND_COOLDOWN_SECONDS);
        } finally {
            setResending(false);
        }
    };

    if (!open) return null;
    return (

        <DragableSheet
            snapPoints={["60%"]}
            child={
                <View className=" py-4 w-full h-fit gap-y-10 flex-1 flex-col justify-between ">
                    <View className="w-8/12 m-auto">
                        <CText style={{ fontFamily: "bold" }} className="text-[1.35rem] leading-8 text-center">Enter Verification Code</CText>
                        <CText style={{ fontFamily: "md" }} className="text-[1rem] leading-6 text-center mt-2 text-black/80 dark:text-white/85">{hint ?? "Your one time password has been sent to your whatsapp number"}</CText>
                    </View>
                    <View className="flex-1">

                        <KeyboardAvoidingView className="bg-grey dark:bg-accent rounded-3xl gap-y-3 px-4 py-5">
                            <View className="bg-white dark:bg-accent2 h-fit py-3 px-2 rounded-2xl items-center" >
                                <OtpInput
                                    focusColor={'purple'}
                                    theme={compactOtpInputTheme}
                                    textProps={{
                                        style: {
                                            fontFamily: "bold",
                                            color: isDarkMode ? 'white' : 'black'
                                        },
                                    }}
                                    blurOnFilled={true}
                                    numberOfDigits={6}
                                    onTextChange={(text) => setOtpValue(text)}
                                    onFilled={(text) => setOtpValue(text)}
                                />
                            </View>
                        </KeyboardAvoidingView>

                        {onResend ? (
                            <TouchableOpacity
                                disabled={cooldown > 0 || resending}
                                onPress={resend}
                                className="mt-4 self-center"
                            >
                                <CText
                                    textColor={cooldown > 0 || resending ? "text-black/40 dark:text-white/40" : "text-purple"}
                                    className="text-[0.95rem] text-center"
                                >
                                    {resending
                                        ? "Sending a new code…"
                                        : cooldown > 0
                                            ? `Resend code in ${cooldown}s`
                                            : "Didn't get it? Resend code"}
                                </CText>
                            </TouchableOpacity>
                        ) : null}
                    </View>
                    <View className="gap-y-3">
                        <Buttons buttonType="pressable" onPress={() => verifyOtp()} className="" text="Verify" type="primary" loading={loading} />
                        {onCancel ? (
                            <TouchableOpacity onPress={onCancel} disabled={loading} className="self-center py-1">
                                <CText textColor="text-black/70 dark:text-white/70" className="text-[0.95rem] text-center">
                                    Use a different number or email
                                </CText>
                            </TouchableOpacity>
                        ) : null}
                    </View>
                </View>
            }
        />

    )
}

export default Otpsheet;
