"use client";

import { KeyRound } from "lucide-react";
import Link from "next/link";

import { BUTTON_OUTLINE } from "@/components/ui/styles";
import { SESSION_EXPIRED_PAGE, SIGN_IN_PAGE } from "@/lib/auth/protocol";
import { useAccount } from "@/lib/local-db/hooks";
import { useSyncState } from "@/lib/sync-status";
import { cn } from "@/lib/utils";

const changes = (count: number) =>
  count === 0
    ? "Vos modifications restent"
    : count === 1
      ? "Votre modification reste enregistrée"
      : `Vos ${count} modifications restent enregistrées`;

/**
 * When the server no longer recognises this device: the application stays
 * usable, and says what happens to the changes (design/README.md, « États »).
 */
export function SignInBanner() {
  const { status, pendingCount } = useSyncState();
  const account = useAccount();
  if (status !== "signedOut" || account === undefined) return null;

  const expired = account?.signedIn === true;
  const leave = pendingCount > 1 ? "partiront" : "partira";
  return (
    <div
      role="status"
      className="mt-3 flex items-start gap-2.5 rounded-lg border border-warning/30 bg-warning-soft p-3 text-sm"
    >
      <KeyRound
        aria-hidden="true"
        className="mt-px size-5 flex-none text-warning"
      />
      <div className="min-w-0 flex-1">
        <p>
          <span className="font-semibold text-warning">
            {expired ? "Reconnexion requise." : "Connexion requise."}
          </span>{" "}
          {expired
            ? "Votre session a expiré. "
            : "Connectez-vous pour synchroniser. "}
          {pendingCount === 0
            ? "Vos modifications resteront enregistrées sur cet appareil."
            : `${changes(pendingCount)} sur cet appareil et ${leave} dès que vous serez ${expired ? "reconnecté" : "connecté"}.`}
        </p>
        <Link
          href={expired ? SESSION_EXPIRED_PAGE : SIGN_IN_PAGE}
          className={cn(BUTTON_OUTLINE, "mt-2 inline-flex items-center border")}
        >
          {expired ? "Se reconnecter" : "Se connecter"}
        </Link>
      </div>
    </div>
  );
}
