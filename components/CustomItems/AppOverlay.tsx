import React, { useContext, useEffect, useState } from "react";
import { Portal } from "@gorhom/portal";
import { NavigationContext } from "@react-navigation/native";

export const APP_OVERLAY_HOST = "app-overlay";

/** True while the owning screen is in front; always true outside a navigator. */
function useOwnerScreenFocused(): boolean {
  const navigation = useContext(NavigationContext);
  const [focused, setFocused] = useState(() => navigation?.isFocused() ?? true);

  useEffect(() => {
    if (!navigation) return;
    setFocused(navigation.isFocused());
    const offFocus = navigation.addListener("focus", () => setFocused(true));
    const offBlur = navigation.addListener("blur", () => setFocused(false));
    return () => {
      offFocus();
      offBlur();
    };
  }, [navigation]);

  return focused;
}

/**
 * Renders children above every screen. Sheets and pickers declared inside a ScrollView
 * or card are otherwise drawn underneath whatever comes after them in the layout.
 * Hidden while another screen is pushed on top of the owner, so a sheet doesn't
 * follow the user to the next screen. Only app-level providers are available inside.
 */
export function AppOverlay({ children }: { children: React.ReactNode }) {
  const focused = useOwnerScreenFocused();
  if (!focused) return null;
  return <Portal hostName={APP_OVERLAY_HOST}>{children}</Portal>;
}
