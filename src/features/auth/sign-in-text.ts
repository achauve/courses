/** Texts of the sign-in screen (design/README.md, « Connexion »). */
import { CODE_VALIDITY_MINUTES } from "@/lib/auth/protocol";

export const INVALID_EMAIL =
  "Saisissez une adresse e-mail complète, par exemple prenom@exemple.fr.";
export const UNAVAILABLE =
  "Envoi impossible pour le moment. Vérifiez votre connexion, puis réessayez.";
export const CODE_EXPIRED =
  "Ce code a expiré. Demandez-en un nouveau : il arrive en quelques secondes.";
export const LINK_EXPIRED =
  "Ce lien a expiré ou a déjà servi. Demandez un nouveau code.";
export const VERIFY_UNAVAILABLE =
  "Vérification impossible pour le moment. Vérifiez votre connexion, puis réessayez.";
/** How long signing out waits for the changes to leave before asking. */
export const SIGN_OUT_SYNC_TIMEOUT = 10_000;

/** The changes that could not leave before signing out, in the question. */
export function unsentChangesWarning(count: number): string {
  return count === 1
    ? "Une modification n’a pas pu être envoyée. Se déconnecter l’efface de cet appareil : elle sera perdue. Annulez pour vous déconnecter plus tard, une fois la synchronisation faite."
    : `${count} modifications n’ont pas pu être envoyées. Se déconnecter les efface de cet appareil : elles seront perdues. Annulez pour vous déconnecter plus tard, une fois la synchronisation faite.`;
}

export const IPHONE_NOTE =
  "Sur iPhone, le lien reçu par e-mail s'ouvre dans Safari, pas dans l'application installée. Pour vous connecter ici, saisissez le code.";
export const PRIVATE_NOTE =
  "Application privée. Pas de mot de passe, pas d'inscription.";

/** « Code incorrect. Vérifiez les six chiffres : il vous reste 2 essais. » */
export function invalidCodeMessage(attemptsLeft: number): string {
  const left = attemptsLeft === 1 ? "1 essai" : `${attemptsLeft} essais`;
  return `Code incorrect. Vérifiez les six chiffres : il vous reste ${left}.`;
}

/** « 0:42 » */
export function countdown(seconds: number): string {
  const whole = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** « Trop de demandes. Réessayez dans 3 min. » */
export function tooManyRequestsMessage(retryAfter: number): string {
  const wait =
    retryAfter < 60
      ? `${Math.max(1, Math.ceil(retryAfter))} s`
      : `${Math.ceil(retryAfter / 60)} min`;
  return `Trop de demandes pour le moment. Réessayez dans ${wait}.`;
}

export const CODE_SENT_SUFFIX = `Il est valable ${CODE_VALIDITY_MINUTES}\u00a0minutes.`;

/**
 * Under the code: the same for every address (ticket #114), so the page
 * never says whether one has an account. Someone who mistyped their own
 * address sees no error: this tells them where to look.
 */
/** The same, when the address is the one of the account (ticket #116). */
export const NOTHING_RECEIVED_FOR_ACCOUNT =
  "Rien reçu\u00a0? Vérifiez vos courriers indésirables, ou renvoyez un code.";

/**
 * Once the session is refused, the address is the one of the account: the
 * changes waiting on the device are this member's, and must not leave under
 * the name of the other one.
 */
/**
 * A code or a link of another account, on a device that holds one: its
 * changes would leave under the other name (ticket #116).
 */
export const OTHER_ACCOUNT =
  "Ce code est celui d'un autre compte. Pour l'utiliser, déconnectez-vous d'abord\u00a0: cela efface cet appareil.";

export const OTHER_ACCOUNT_NOTE =
  "Pour utiliser un autre compte, déconnectez-vous\u00a0: cela efface cet appareil.";

export const NOTHING_RECEIVED =
  "Rien reçu\u00a0? Vérifiez l'adresse ci-dessus et vos courriers indésirables, ou changez d'adresse.";

/** « Vos 2 modifications », « Votre modification », « Vos modifications ». */
export function pendingChangesSubject(count: number): string {
  if (count === 0) return "Vos modifications";
  return count === 1 ? "Votre modification" : `Vos ${count} modifications`;
}

/** On a device disconnected from another one: what had not left. */
export function lostChangesNote(count: number): string {
  if (count === 0) return "";
  return count === 1
    ? "Une modification qui n'avait pas pu être envoyée est perdue."
    : `${count}\u00a0modifications qui n'avaient pas pu être envoyées sont perdues.`;
}
