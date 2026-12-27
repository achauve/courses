"use client";

import { CircleArrowUp, Download, Share, SquarePlus } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { APP_NAME } from "@/lib/app";

import { usePwa } from "./pwa-provider";

function Notice({
  icon,
  children,
  ...props
}: {
  icon: ReactNode;
  children: ReactNode;
  role?: "status";
  "aria-labelledby"?: string;
}) {
  return (
    <section
      className="mt-3 flex items-start gap-2.5 rounded-lg border border-border bg-card p-3 text-sm lg:mt-4 lg:px-4"
      {...props}
    >
      <span className="mt-px flex flex-none text-primary">{icon}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </section>
  );
}

/**
 * Shown when a new version of the app is ready to replace this one, or when
 * the server refuses this one: then even before the new version is found, as
 * nothing is synced any more.
 */
export function UpdateNotice() {
  const { updateReady, updateRequired, updating, applyUpdate } = usePwa();

  if (!updateReady && !updateRequired) {
    return null;
  }

  return (
    <Notice
      role="status"
      icon={<CircleArrowUp aria-hidden="true" className="size-5" />}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        {updateRequired ? (
          <p>
            <span className="font-semibold">Mise à jour requise.</span> La
            synchronisation est arrêtée. Vos modifications sont gardées sur cet
            appareil et partiront après la mise à jour.
          </p>
        ) : (
          <p>
            <span className="font-semibold">Nouvelle version disponible.</span>{" "}
            La page se rechargera pour l’appliquer.
          </p>
        )}
        <Button
          variant="outline"
          className="h-11 border-input bg-card px-4 font-semibold"
          disabled={updating}
          onClick={applyUpdate}
        >
          {updating ? "Mise à jour…" : "Mettre à jour"}
        </Button>
      </div>
    </Notice>
  );
}

const INSTALL_TITLE_ID = "install-prompt-title";

/**
 * Invites to install the app on the home screen, for as long as it is not
 * installed. On iPhone and iPad there is no install dialog: the steps through
 * the Share menu are spelled out.
 */
export function InstallPrompt() {
  const { installMode, promptInstall } = usePwa();

  if (installMode === "none") {
    return null;
  }

  return (
    <Notice
      aria-labelledby={INSTALL_TITLE_ID}
      icon={<Download aria-hidden="true" className="size-5" />}
    >
      <h2 id={INSTALL_TITLE_ID} className="font-semibold">
        Installer l’application
      </h2>

      {installMode === "ios" ? (
        <>
          <p className="mt-1 text-muted-foreground">
            Ajoutez {APP_NAME} à l’écran d’accueil pour l’ouvrir sans réseau.
            Sans installation, Safari peut effacer les données enregistrées sur
            cet appareil après sept jours sans utilisation.
          </p>
          <ol className="mt-2 list-decimal space-y-1 pl-5">
            <li>
              Touchez <span className="font-semibold">Partager</span>{" "}
              <Share
                aria-hidden="true"
                className="inline size-4 align-text-bottom"
              />{" "}
              dans la barre de Safari (derrière le bouton ••• s’il n’est pas
              visible).
            </li>
            <li>
              Choisissez{" "}
              <span className="font-semibold">Sur l’écran d’accueil</span>{" "}
              <SquarePlus
                aria-hidden="true"
                className="inline size-4 align-text-bottom"
              />
              .
            </li>
            <li>
              Touchez <span className="font-semibold">Ajouter</span>.
            </li>
          </ol>
        </>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <p className="mt-1 text-muted-foreground">
            Ajoutez {APP_NAME} à cet appareil pour l’ouvrir sans réseau, comme
            une application.
          </p>
          <Button
            variant="outline"
            className="h-11 border-input bg-card px-4 font-semibold"
            onClick={promptInstall}
          >
            Installer
          </Button>
        </div>
      )}
    </Notice>
  );
}

/** Application-level notices, shown under the header of every screen. */
export function PwaNotices() {
  return (
    <>
      <UpdateNotice />
      <InstallPrompt />
    </>
  );
}
