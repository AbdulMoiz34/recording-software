# Démo Taleem Lens : script de présentation

> **Obsolète** : ce script décrit la version « école » (matières, classes, codes enseignants). Le produit actuel enregistre par **cabine** (`Cabin_03/11-12-2026/09-00-04.webm`) : voir README.md et HANDOVER.md.

Durée : environ 10 minutes. Les phrases en anglais sont à dire au client.

## Avant la réunion (5 min)

1. Double-cliquer sur l'icône **Taleem Lens** du Bureau. Le serveur démarre dans une petite fenêtre réduite dans la barre des tâches (**« Taleem Lens - serveur (ne pas fermer) »**), et l'application s'ouvre dans sa propre fenêtre Chrome.
2. Faire un essai de 1 minute pour vérifier que le micro marche. Garder 1 ou 2 leçons : un tableau de bord rempli est plus parlant.
3. Ouvrir l'explorateur Windows sur le dossier `Bureau\taleem-lens\EDUCATION_SERVER`.

## Déroulé

### 1. Le problème (1 min), page Overview
> "You want to see how teachers teach and how students learn, to improve the education. Teachers use Chromebooks, so we can't install a Windows app. Everything runs in Chrome."
- Montrer le schéma **How it works** : Chromebook, Wi-Fi, PC admin, disque de 1 To.

### 2. Côté enseignant (3 min), menu Record a lesson
- Choisir l'enseignant, la matière et la classe. Pour la démo, mettre **New file every = 1 min**.
- Cliquer **Start recording**, choisir **Entire screen** et activer **Also share system audio**.
> "Chrome always asks permission and shows a banner, so the teacher knows recording is on. No hidden recording."
- Montrer le badge rouge **REC**, le chrono, l'indicateur du micro et le badge **Synced with server**.
> "Every 5 seconds, a small piece is sent to the admin laptop. We don't wait 30 minutes."

### 3. Le moment fort : la coupure (1 min)
- Ici le serveur tourne sur le même PC : couper le Wi-Fi ne servirait à rien. Dans la barre des tâches, ouvrir la fenêtre **« Taleem Lens - serveur »** et la **fermer** (cela arrête le serveur).
- La page affiche **Offline · N waiting**, et l'enregistrement continue.
- Double-cliquer de nouveau sur l'icône **Taleem Lens** du Bureau : le serveur redémarre. Une 2e fenêtre de l'app s'ouvre : la fermer et revenir à la première. Le badge repasse à **Synced with server**.
> "With load-shedding, power or Wi-Fi will drop. Nothing is lost: the pieces wait on the Chromebook and are sent again automatically."

### 4. Côté admin (3 min), menu Admin dashboard
- L'enregistrement continue pendant qu'on change de page : le menu de gauche affiche le chrono en rouge.
- **Live now** : l'enseignant apparaît en direct.
- Après 1 minute, **lesson_001** passe à *Saved* et **lesson_002** démarre tout seul.
- Vue **Folders** : c'est exactement son arborescence `2026 / November / Teacher_001 / Mathematics / Class_6A / 2026-11-05 / lesson_001.webm`. Montrer le même dossier dans l'explorateur Windows.
- Cliquer sur une ligne : la leçon se lit dans un lecteur.

### 5. Sa question : local ou cloud ? (2 min), bloc Storage
- Taper son nombre réel d'enseignants et d'heures par jour.
> "One hour of lesson is about X MB. With 10 teachers, 5 hours a day, the 1 TB drive is full in about N school days. Sending the same amount to the cloud every day needs a very stable internet connection."
- Recommandation : **local first** (disque de 1 To + 2e disque de sauvegarde chaque semaine + UPS sur le PC admin et le routeur), **cloud later** seulement pour les leçons sélectionnées.

### 6. Bonus si un 2e appareil est disponible : « Ça marche sur Chromebook ? »
Un Chromebook, ou un 2e PC Windows avec Chrome. Pas un téléphone : Chrome sur Android ne sait pas partager l'écran.
- Les deux appareils sur **le même Wi-Fi**. Admin dashboard → bloc **Connect a Chromebook** : suivre les 3 étapes affichées.
  - Sur un 2e PC Windows, l'étape 2 se fait ainsi : double-cliquer sur `taleem-lens-ca.crt` → Installer le certificat → Utilisateur actuel → Placer dans **Autorités de certification racines de confiance** → Terminer. Puis redémarrer Chrome.
- Ouvrir l'adresse `https://…:4443` sur le 2e appareil → Record a lesson → Start. La leçon apparaît en direct sur le tableau de bord de ton PC.
> "The teacher's device records, the admin laptop receives and stores. This is the real setup of your school."
- **À faire avant la réunion**, une fois : la première fois que le serveur démarre, Windows peut demander d'autoriser **Node.js** sur le réseau : cliquer **Autoriser** (réseaux privés). Ton Wi-Fi doit être en profil **Privé**.
- Important : l'adresse change si ton PC change de Wi-Fi (par exemple chez le client). Le certificat se met à jour tout seul au redémarrage, mais il faut réinstaller le certificat sur l'autre appareil seulement si tu supprimes le dossier `certs`.

## Ce que la démo ne fait pas encore (à dire honnêtement)

- **Installation sur des dizaines de Chromebooks** : en démo, le certificat s'installe à la main. Pour toute une école, on le déploie d'un coup via la console Google Admin, si leurs Chromebooks sont gérés.
- **Connexion des enseignants** (login), gestion des enseignants, matières et classes depuis l'admin.
- Les morceaux en attente sont gardés **en mémoire** : si l'onglet est fermé pendant une coupure, ils sont perdus. Dans la vraie version, ils seront stockés sur le Chromebook (IndexedDB).
- **Règle de conservation** automatique (archivage / suppression après X jours), copie automatique vers `backups/`.
- Le **son du système** sur Chromebook dépend de la version de ChromeOS : à tester sur leurs appareils.

## Questions à lui poser à la fin

1. How many teachers record at the same time?
2. Are the Chromebooks managed with a Google Admin console?
3. Are lessons in class or online (Zoom/Meet)? Do you also need the webcam?
4. Who watches the recordings, and how long must we keep them?
5. Do teachers and parents give written consent? (Students are minors.)
