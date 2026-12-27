# Dépendances : délai de maturité, audit et scripts d'installation

Ce que le dépôt fait pour qu'une version de dépendance **fraîchement publiée** n'entre pas dans l'application avant d'avoir été éprouvée, pour que les dépendances qui ont un avis de sécurité connu se voient, et pour qu'aucun code d'une dépendance ne s'exécute à l'installation. Tout est dans le dépôt : aucun réglage de GitHub ni de compte externe n'est en jeu.

## Le délai de maturité : 3 jours

Les versions compromises d'un paquet sont en général trouvées et retirées du registre en quelques heures. Attendre quelques jours avant d'adopter une version laisse ce temps.

| Où                                                 | Réglage                                                                | Effet                                                                                                                                                                                                         |
| -------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm-workspace.yaml`                              | `minimumReleaseAge: 4320` (**minutes** : 3 jours)                      | pnpm n'installe pas une version publiée il y a moins de 3 jours, dépendances indirectes comprises. Le réglage est strict : sans version assez ancienne, l'installation **échoue** au lieu de prendre une plus récente. |
| `.github/dependabot.yml`, chaque écosystème        | `cooldown` : `default-days: 3` (et `semver-major-days: 7` pour npm)    | Dependabot ne propose une version que 3 jours après sa publication (7 pour une version majeure de npm).                                                                                                       |

Les deux délais sont égaux exprès : une mise à jour proposée par Dependabot passe le contrôle de pnpm. Le `cooldown` ne s'applique **qu'aux mises à jour de version**, pas aux mises à jour de sécurité (documentation de Dependabot) : un correctif de sécurité n'est donc pas retardé par Dependabot.

**Ce que pnpm contrôle aussi** : le fichier de verrouillage (`pnpm-lock.yaml`). `pnpm install --frozen-lockfile` (celui de la CI et de Vercel) refuse un fichier qui contient une version plus jeune que le délai, et le dit : `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION`, suivi de chaque `paquet@version`, de sa date de publication et de la limite. Vérifié en local sur le fichier actuel : il passe à 3 jours (« Lockfile passes supply-chain policies ») et échoue avec un délai plus long, en nommant les entrées refusées.

## Faire entrer une version urgente malgré le délai

Cas : un correctif de sécurité, ou un correctif d'un défaut qui touche l'application, publié il y a moins de 3 jours. L'installation (et donc la CI) le refuse tant que le délai n'est pas passé, à moins d'une **exception explicite, visible et datée** :

1. Dans `pnpm-workspace.yaml`, ajouter le paquet **et sa version exacte** à `minimumReleaseAgeExclude`, avec un commentaire qui dit pourquoi et jusqu'à quand :

   ```yaml
   minimumReleaseAgeExclude:
     # Security fix of the 2026-12-26 advisory; remove after 2026-12-29.
     - example-package@1.2.3
   ```

   Avec la version exacte, seule cette version est exemptée (`1.2.4` resterait soumise au délai). Plusieurs versions : `example-package@1.2.3 || 1.2.4`.

2. Mettre à jour le paquet (`pnpm update example-package@1.2.3`, ou la PR de Dependabot) : le fichier de verrouillage change, et la PR dit pourquoi l'exception existe.
3. **Retirer la ligne** quand le délai est passé (une PR de nettoyage suffit). Une exception oubliée n'est pas dangereuse (elle ne vise qu'une version), mais elle cache que la règle a été contournée.

Une PR de Dependabot pour un correctif de sécurité récent peut donc être **rouge** (`Quality checks`, étape d'installation) tant que cette exception n'est pas ajoutée : Dependabot ne la crée pas lui-même (à constater sur le premier cas réel). Le chef de projet décide de l'urgence ; ce n'est jamais un contournement silencieux.

**Ce qu'on ne fait pas** : mettre `minimumReleaseAge: 0`, ou une liste d'exceptions par motif (`*`) : cela supprime la protection pour tout le monde.

## L'audit en CI

Le _workflow_ **Dependency audit** (`.github/workflows/audit.yml`) regarde chaque version du fichier de verrouillage dans la base d'avis du registre npm (`pnpm audit`). Il tourne à chaque PR, à chaque push sur `main` et **une fois par semaine** (le lundi : un avis nouveau sur une version déjà présente apparaît sans qu'aucune PR ne le déclenche).

- **Informatif.** Il n'est pas dans les contrôles obligatoires de `main`, et un avis ne le fait jamais échouer : le check est vert quoi qu'il trouve. Un registre qui ne répond pas donne aussi un check vert, avec un avertissement qui dit que rien n'a été vérifié.
- **Comment lire le résultat** : ouvrir le run « Dependency audit » (onglet **Checks** de la PR, ou **Actions**). Chaque avis est une **annotation d'avertissement** « Dependency advisory (high) » (au plus 10) ; la page **Summary** du run en donne un tableau complet : gravité, paquet, version, version corrigée, « production » ou « development only » (le paquet n'est utilisé que par les outils de développement), et le lien vers l'avis. « No known vulnerability » veut dire que le fichier de verrouillage ne contient aucune version avec un avis connu **à cette date**.
- **Ce que ça envoie** : les noms et les versions du fichier de verrouillage, au registre que l'installation utilise déjà. Pas de secret, pas de compte, pas de code du dépôt ni des dépendances (le _workflow_ n'installe rien).
- **Premier audit** (26 décembre 2026, sur `main` à `18b282c`) : 857 dépendances (330 de production, 388 de développement, 198 optionnelles), **aucun avis connu**.
- **Que faire d'un avis** : le dire au chef de projet. Une version corrigée existe-t-elle (« Fixed in ») ? Est-ce du code de production ou seulement de développement ? Les mises à jour de sécurité de Dependabot (activées sur le dépôt) ouvrent d'elles-mêmes une PR quand un correctif existe ; si la version corrigée est plus jeune que 3 jours, voir la section précédente.

## Les scripts d'installation : aucune dépendance n'a le droit d'en exécuter

Un paquet peut faire exécuter du code à l'installation (`postinstall`, etc.) : c'est la voie la plus courante des paquets compromis. pnpm ne les exécute **que pour les paquets listés à `true` dans `allowBuilds`** (`pnpm-workspace.yaml`), et fait échouer l'installation quand un paquet avec script n'est pas listé du tout (`strictDepBuilds`, actif par défaut).

Inventaire (`pnpm ignored-builds`, version de pnpm et dépendances du 26 décembre 2026) : trois paquets ont un script d'installation, **aucun n'est autorisé** (`false`) :

| Paquet                       | Ce que fait son script                                                   | Pourquoi il n'est pas autorisé, et ce qui marche sans lui                                                                                                                                                         |
| ---------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `esbuild` (`tsx`, build du _service worker_) | `postinstall` : vérifie que le binaire de la plateforme est bien là. | Le binaire arrive comme dépendance optionnelle de la plateforme (`@esbuild/<plateforme>`), sans le script. Les scripts de la base de données et le build du _service worker_ tournent (CI et Vercel). |
| `sharp` (`next`)             | Script `build` : prépare la bibliothèque de traitement d'images.         | L'application n'utilise pas `next/image` (aucune image à optimiser côté serveur) ; la bibliothèque arrive de toute façon en binaire précompilé (`@img/sharp-*`).                                                  |
| `unrs-resolver` (ESLint)     | Script `build` : compilation du module natif. | Outil de développement seulement (`pnpm lint`) ; le binaire précompilé arrive en dépendance optionnelle (`@unrs/resolver-binding-*`).                                                                             |

**Ajouter une dépendance qui a un script** : l'installation échoue en nommant le paquet. Ne pas le passer à `true` par réflexe : lire ce que fait le script, essayer sans, et ne l'autoriser qu'avec une phrase de justification dans `pnpm-workspace.yaml` et dans ce tableau.
