import type { Metadata } from "next";

import { SignInScreen } from "@/features/auth/sign-in-screen";

export const metadata: Metadata = { title: "Connexion" };

/**
 * Outside the shell of the application: no navigation, no sync. A static
 * document like the others, so that it opens offline too.
 */
export default function SignInPage() {
  return <SignInScreen />;
}
