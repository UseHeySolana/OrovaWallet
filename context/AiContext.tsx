import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import SessionManager from "../libs/voiceinfra/SessionManager";
import { Connection } from "@solana/web3.js";
import AppSettings from "@/utils/store/settingsstore.store";
import UserItem from "@/utils/store/userstore.store";
import { getHeliusApiKeySync } from "@/services/rpcConfig";
import { getAssistantPromptBase } from "../libs/tool-implementation/prompt";
import Convo from "@/utils/store/conversation.store";
import { v4 as uuidv4 } from "uuid";
import WalletItem from "@/utils/store/wallet.store";
import {
    VerifiedVoiceStream,
    type VoiceVerificationDebugInfo,
} from "@/libs/voiceinfra/VerifiedVoiceStream";
import { fetchVoiceStatus } from "@/services/voiceAuthApi";
import { VOICE_VERIFICATION_ENABLED } from "@/utils/constant";

/** Extra tail after WebRTC reports assistant playback stopped (echo guard). */
const VOICE_RESUME_AFTER_PLAYBACK_MS = 450;

export type AiInputMode = 'audio' | 'chat';

interface AIService {
    connection: Connection | null;
    sessionManager: SessionManager | null,
    isSessionActive: boolean,
    startSession: () => Promise<boolean>,
    stopSession: () => void,
    currentMode: 'loading' | 'aispeaking' | 'human',
    conversationId: string,
    resumeConversationId: string | null,
    setResumeConversationId: (id: string | null) => void,
    inputMode: AiInputMode,
    setInputMode: (mode: AiInputMode) => void,
    sendChatMessage: (text: string) => void,
    isVoiceCommandRecording: boolean,
    isPushToTalkRecording: boolean,
    startPushToTalk: () => Promise<void>,
    stopPushToTalk: () => Promise<void>,
    voiceEnrolled: boolean | null,
    voiceGateStatus: "idle" | "listening" | "hearing" | "verifying" | "verified",
    voiceVerificationDebug: VoiceVerificationDebugInfo | null,
    refreshVoiceEnrollment: () => Promise<void>,
    startVoiceCommand: () => Promise<void>,
    stopVoiceCommand: (options?: { silentFailure?: boolean }) => Promise<{ ok: boolean; message?: string }>,
}
const AiService = createContext<AIService | null>(null);

export const AiServiceProvider = ({ children }: { children: ReactNode }) => {
    const { user, userWallet } = UserItem()
    const { network, setLoading } = AppSettings()

    const [sessionManager, setSessionManager] = useState<SessionManager | null>(null);
    const [isSessionActive, setIsSessionActive] = useState(false);
    const [refresh, setRefresh] = useState(0);
    const [prompt, setPrompt] = useState("")

    const [currentMode, setCurrentMode] = useState<'loading' | 'aispeaking' | 'human'>("loading");
    const [inputMode, setInputMode] = useState<AiInputMode>('audio');
    const [isVoiceCommandRecording, setIsVoiceCommandRecording] = useState(false);
    const [isPushToTalkRecording, setIsPushToTalkRecording] = useState(false);
    const [voiceEnrolled, setVoiceEnrolled] = useState<boolean | null>(null);
    const [voiceGateStatus, setVoiceGateStatus] = useState<"idle" | "listening" | "hearing" | "verifying" | "verified">("idle");
    const [voiceVerificationDebug, setVoiceVerificationDebug] = useState<VoiceVerificationDebugInfo | null>(null);
    const startSessionPromiseRef = useRef<Promise<void> | null>(null);
    const voiceCommandRecordingRef = useRef(false);
    const voiceStreamRef = useRef<VerifiedVoiceStream | null>(null);
    const voiceResumeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const assistantPlaybackActiveRef = useRef(false);
    const awaitingAssistantResponseRef = useRef(false);
    const currentModeRef = useRef(currentMode);

    const [conversationId, setConversationId] = useState('');
    const conversationIdRef = useRef("");
    const pendingResumeConversationIdRef = useRef<string | null>(null);
    const [resumeConversationId, setResumeConversationIdState] = useState<string | null>(null);
    const [connection, setConnection] = useState<Connection | null>(null)

    useEffect(() => {
        voiceCommandRecordingRef.current = isVoiceCommandRecording;
    }, [isVoiceCommandRecording]);

    useEffect(() => {
        currentModeRef.current = currentMode;
    }, [currentMode]);

    const syncVoiceStreamSuppression = useCallback(() => {
        const stream = voiceStreamRef.current;
        if (!voiceCommandRecordingRef.current || !stream) {
            return;
        }

        if (voiceResumeTimerRef.current) {
            clearTimeout(voiceResumeTimerRef.current);
            voiceResumeTimerRef.current = null;
        }

        const shouldSuppress =
            currentModeRef.current === "aispeaking" ||
            assistantPlaybackActiveRef.current ||
            awaitingAssistantResponseRef.current;

        if (shouldSuppress) {
            stream.setSuppressed(true);
            return;
        }

        voiceResumeTimerRef.current = setTimeout(() => {
            if (
                currentModeRef.current === "aispeaking" ||
                assistantPlaybackActiveRef.current ||
                awaitingAssistantResponseRef.current
            ) {
                return;
            }
            voiceStreamRef.current?.setSuppressed(false);
            voiceResumeTimerRef.current = null;
        }, VOICE_RESUME_AFTER_PLAYBACK_MS);
    }, []);

    useEffect(() => {
        syncVoiceStreamSuppression();

        return () => {
            if (voiceResumeTimerRef.current) {
                clearTimeout(voiceResumeTimerRef.current);
                voiceResumeTimerRef.current = null;
            }
        };
    }, [currentMode, syncVoiceStreamSuppression]);

    const setActiveConversationId = useCallback((id: string) => {
        conversationIdRef.current = id;
        setConversationId(id);
    }, []);

    const setResumeConversationId = useCallback((id: string | null) => {
        const next = id?.trim() ? id.trim() : null;
        pendingResumeConversationIdRef.current = next;
        setResumeConversationIdState(next);
    }, []);

    useEffect(() => {
        const connection = new Connection(`${network}${getHeliusApiKeySync()}`)
        setConnection(connection);
        if (!isSessionActive && !sessionManager) {
            const manager = new SessionManager(userWallet, connection,
                {
                    setMode: (mode) => setCurrentMode(mode),
                    setConversationId: setActiveConversationId,
                    onAssistantPlaybackActive: (active) => {
                        assistantPlaybackActiveRef.current = active;
                        syncVoiceStreamSuppression();
                    },
                    onAssistantResponseEnded: () => {
                        awaitingAssistantResponseRef.current = false;
                        syncVoiceStreamSuppression();
                    },
                }
            );
            setSessionManager(manager);
        }
        const tokenDetails = userWallet?.tokenAccounts?.map((token: any) => ({
            name: token.name,
            image: token.image,
            symbol: token.symbol,
            balance:
                Number(token.balance) > 0
                    ? Number(token.balance).toFixed(2)
                    : token.balance,
            decimals: token.decimals,
            usdc_price: token.usdc_price,
            mint: token.mint,
        }));
        if (user) {
            const newPrompt = getAssistantPromptBase() + "" +
                `this is the list of tokens in the user wallet ${JSON.stringify(
                    tokenDetails,
                    null,
                    2
                )} ` +
                `this is the user details ${"UserName: " +
                user?.username +
                "," +
                "Total Balance in SOL : " + "\n" +
                userWallet?.balance +
                ", Total Balance in USD/Dollars:" +
                userWallet?.totalUsdBalance + "\n" +
                ", Sol token balance alone " + "\n" +
                userWallet?.solBalance
                }
                    `
                ;
            setPrompt(newPrompt)
        } else {
            const newPrompt = 'You are Orova, the wallet assistant. Help the user with their Solana wallet. Always respond in English unless explicitly instructed otherwise.';
            setPrompt(newPrompt)
        }
        return () => {
            if (sessionManager && isSessionActive) {
                sessionManager.stopSession();
            }
        };
    }, [refresh, user, userWallet, setActiveConversationId]);

    const refreshVoiceEnrollment = useCallback(async () => {
        if (!VOICE_VERIFICATION_ENABLED) {
            return;
        }

        const walletAddress =
            WalletItem.getState().publicKeyBase58 ??
            WalletItem.getState().publicKey?.toBase58() ??
            "";

        if (!walletAddress) {
            setVoiceEnrolled(false);
            return;
        }

        try {
            const status = await fetchVoiceStatus(walletAddress);
            setVoiceEnrolled(status.enrolled);
        } catch {
            setVoiceEnrolled(false);
        }
    }, []);

    useEffect(() => {
        if (!VOICE_VERIFICATION_ENABLED) {
            return;
        }
        void refreshVoiceEnrollment();
    }, [refreshVoiceEnrollment, user?.username, refresh]);

    const startSession = useCallback(async () => {
        if (startSessionPromiseRef.current) {
            await startSessionPromiseRef.current;
            return sessionManager?.isActive() === true;
        }
        if (!sessionManager) {
            AppSettings.getState().setToast(
                "AI Wallet is still getting ready. Tap Start again in a moment.",
                "info"
            );
            return false;
        }
        if (sessionManager.isActive()) {
            setIsSessionActive(true);
            return true;
        }
        const instructions = prompt.trim()
            ? prompt
            : "You are Orova, the wallet assistant. Help the user with their Solana wallet. Always respond in English unless explicitly instructed otherwise.";
        console.log('starting session');
        const resumeConversationId =
            pendingResumeConversationIdRef.current || undefined;
        const wantAudio = !VOICE_VERIFICATION_ENABLED && inputMode === "audio";
        const startPromise = (async () => {
            try {
                await sessionManager.startSession(instructions, {
                    useAudio: wantAudio,
                    conversationId: resumeConversationId,
                });
                setIsSessionActive(true);
                return true;
            } catch (error) {
                const message = error instanceof Error ? error.message : "";
                const micDenied = /microphone|audio permission/i.test(message);
                if (!wantAudio || !micDenied) {
                    return false;
                }
                setInputMode("chat");
                try {
                    await sessionManager.startSession(instructions, {
                        useAudio: false,
                        conversationId: resumeConversationId,
                    });
                    setIsSessionActive(true);
                    AppSettings.getState().setToast(
                        "Microphone access is off, so AI Wallet opened in chat. Type a message to continue.",
                        "info"
                    );
                    return true;
                } catch {
                    return false;
                }
            }
        })().finally(() => {
            startSessionPromiseRef.current = null;
        });
        startSessionPromiseRef.current = startPromise.then(() => undefined);
        return startPromise;
    }, [inputMode, sessionManager, prompt]);

    const stopSession = useCallback(() => {
        setLoading(true);
        setActiveConversationId("");
        pendingResumeConversationIdRef.current = null;
        setResumeConversationIdState(null);
        setTimeout(() => {
            if (sessionManager) {
                if (voiceResumeTimerRef.current) {
                    clearTimeout(voiceResumeTimerRef.current);
                    voiceResumeTimerRef.current = null;
                }
                void voiceStreamRef.current?.stop();
                voiceStreamRef.current = null;
                voiceCommandRecordingRef.current = false;
                sessionManager.cancelPushToTalk();
                sessionManager.stopSession();
                setIsSessionActive(false);
                setIsVoiceCommandRecording(false);
                setIsPushToTalkRecording(false);
                setVoiceGateStatus("idle");
                setVoiceVerificationDebug(null);
                setSessionManager(null);
            }
            setRefresh(Math.random());
            setLoading(false);
        }, 500);


    }, [sessionManager, setActiveConversationId, setLoading]);

    const sendChatMessage = useCallback((text: string) => {
        const trimmed = text?.trim();
        const activeConversationId = conversationIdRef.current || conversationId;
        if (!trimmed || !sessionManager || !activeConversationId) return;
        const messageId = uuidv4();
        Convo.getState().setMessages({
            id: messageId,
            role: "user",
            content: trimmed,
            timestamp: new Date().getTime(),
            conversation_id: activeConversationId,
            source: "chat",
        });
        sessionManager.sendTextMessage(trimmed);
    }, [sessionManager, conversationId]);

    const sendVerifiedVoiceMessage = useCallback((text: string) => {
        const trimmed = text?.trim();
        const activeConversationId = conversationIdRef.current || conversationId;
        if (!trimmed || !sessionManager || !activeConversationId) return;
        const messageId = uuidv4();
        Convo.getState().setMessages({
            id: messageId,
            role: "user",
            content: trimmed,
            timestamp: new Date().getTime(),
            conversation_id: activeConversationId,
            source: "voice",
        });
        sessionManager.sendTextMessage(trimmed);
    }, [sessionManager, conversationId, syncVoiceStreamSuppression]);

    const addLocalAssistantMessage = useCallback((content: string) => {
        const activeConversationId = conversationIdRef.current || conversationId;
        if (!activeConversationId) return;
        Convo.getState().setMessages({
            id: uuidv4(),
            role: "system",
            content,
            timestamp: new Date().getTime(),
            conversation_id: activeConversationId,
            source: "voice",
        });
    }, [conversationId]);

    const startVoiceCommand = useCallback(async () => {
        if (!VOICE_VERIFICATION_ENABLED) {
            return;
        }

        if (voiceCommandRecordingRef.current) {
            return;
        }
        if (!sessionManager) {
            throw new Error("AI session is still loading. Please try again.");
        }
        if (!sessionManager.isActive()) {
            throw new Error("Start the AI session before recording a voice command.");
        }

        const walletAddress =
            WalletItem.getState().publicKeyBase58 ??
            WalletItem.getState().publicKey?.toBase58() ??
            "";
        if (!walletAddress) {
            throw new Error("Create or restore a wallet before using verified voice commands.");
        }

        const enrollment = await fetchVoiceStatus(walletAddress);
        setVoiceEnrolled(enrollment.enrolled);
        if (!enrollment.enrolled) {
            throw new Error("Enroll your voice first from the voice registration screen.");
        }

        const stream = new VerifiedVoiceStream({
            walletAddress,
            onVerifiedCommand: (transcript, audioBase64) => {
                if (!sessionManager.isActive()) return;

                awaitingAssistantResponseRef.current = true;
                syncVoiceStreamSuppression();

                if (transcript.trim()) {
                    sendVerifiedVoiceMessage(transcript);
                    return;
                }

                // Speaker was verified, but Laravel transcription returned empty.
                // Fall back to the realtime session's manual audio buffer path.
                addLocalAssistantMessage("Voice verified. Transcribing your command...");
                sessionManager.sendVerifiedAudioChunk(audioBase64);
            },
            onStateChange: (state) => {
                setVoiceGateStatus(state);
                if (state === "hearing") {
                    setCurrentMode("human");
                }
            },
            onVerificationDebug: (info) => {
                setVoiceVerificationDebug(info);
            },
            onError: (error) => {
                setVoiceVerificationDebug({
                    utteranceId: 0,
                    phase: "error",
                    error: error.message,
                    message: error.message,
                });
                console.warn("[VoiceAuth] stream error", error.message);
            },
        });

        try {
            await stream.start();
            voiceStreamRef.current = stream;
            voiceCommandRecordingRef.current = true;
            if (currentMode === "aispeaking") {
                stream.setSuppressed(true);
            } else {
                setCurrentMode("human");
            }
            setIsVoiceCommandRecording(true);
            setVoiceGateStatus("listening");
            setVoiceVerificationDebug(null);
        } catch (error) {
            voiceStreamRef.current = null;
            voiceCommandRecordingRef.current = false;
            setIsVoiceCommandRecording(false);
            setVoiceGateStatus("idle");
            setVoiceVerificationDebug(null);
            setCurrentMode("loading");
            throw error;
        }
    }, [addLocalAssistantMessage, currentMode, sendVerifiedVoiceMessage, sessionManager, syncVoiceStreamSuppression]);

    const stopVoiceCommand = useCallback(async (
        options: { silentFailure?: boolean } = {}
    ): Promise<{ ok: boolean; message?: string }> => {
        if (!VOICE_VERIFICATION_ENABLED) {
            return { ok: true };
        }

        try {
            if (!voiceCommandRecordingRef.current && !voiceStreamRef.current) {
                return { ok: false, message: "No active voice stream." };
            }

            await voiceStreamRef.current?.stop();
            voiceStreamRef.current = null;
            if (voiceResumeTimerRef.current) {
                clearTimeout(voiceResumeTimerRef.current);
                voiceResumeTimerRef.current = null;
            }
            awaitingAssistantResponseRef.current = false;
            assistantPlaybackActiveRef.current = false;
            voiceCommandRecordingRef.current = false;
            setIsVoiceCommandRecording(false);
            setVoiceGateStatus("idle");
            setVoiceVerificationDebug(null);
            setCurrentMode("loading");
            return { ok: true };
        } catch (error: any) {
            voiceStreamRef.current = null;
            if (voiceResumeTimerRef.current) {
                clearTimeout(voiceResumeTimerRef.current);
                voiceResumeTimerRef.current = null;
            }
            voiceCommandRecordingRef.current = false;
            setIsVoiceCommandRecording(false);
            setVoiceGateStatus("idle");
            setVoiceVerificationDebug(null);
            setCurrentMode("loading");
            const message = error?.message ?? "Voice stream failed to stop.";
            if (!options.silentFailure) {
                addLocalAssistantMessage(message);
            }
            return { ok: false, message };
        }
    }, [addLocalAssistantMessage]);

    const startPushToTalk = useCallback(async () => {
        if (!sessionManager || !isSessionActive) return;
        if (VOICE_VERIFICATION_ENABLED) return;
        if (inputMode !== "audio") return;
        try {
            await sessionManager.startPushToTalk();
            setIsPushToTalkRecording(sessionManager.isCurrentlyRecording());
        } catch (error) {
            console.error("Failed to start push-to-talk:", error);
            setIsPushToTalkRecording(false);
        }
    }, [inputMode, isSessionActive, sessionManager]);

    const stopPushToTalk = useCallback(async () => {
        if (!sessionManager) {
            setIsPushToTalkRecording(false);
            return;
        }
        try {
            if (sessionManager.isCurrentlyRecording()) {
                await sessionManager.stopPushToTalk();
            }
        } catch (error) {
            console.error("Failed to stop push-to-talk:", error);
        } finally {
            setIsPushToTalkRecording(false);
        }
    }, [sessionManager]);

    return (
        <AiService.Provider value={{ sessionManager, isSessionActive, startSession, stopSession, currentMode, conversationId, resumeConversationId, setResumeConversationId, connection, inputMode, setInputMode, sendChatMessage, isVoiceCommandRecording, isPushToTalkRecording, startPushToTalk, stopPushToTalk, voiceEnrolled, voiceGateStatus, voiceVerificationDebug, refreshVoiceEnrollment, startVoiceCommand, stopVoiceCommand }}>
            {children}
        </AiService.Provider>
    );

}


export const useAi = () => {
    const context = useContext(AiService);
    if (!context) {
        throw new Error("AiService must be use within a Ai service provider context");
    }
    return context;
};