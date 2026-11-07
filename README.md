# Taleem Lens

Application web pour enregistrer les cours depuis les Chromebooks des enseignants
et les envoyer vers un PC administrateur du réseau local de l'école.

- **Enseignant** : choisit enseignant / matière / classe, partage son écran et le son depuis Chrome.
  Des morceaux sont envoyés toutes les 5 secondes ; en cas de coupure, ils sont renvoyés automatiquement.
- **Admin** : tableau de bord en direct, arborescence des leçons, lecteur vidéo, corbeille, estimation du stockage.

## Prérequis

- [Node.js](https://nodejs.org) 18 ou plus récent
- Google Chrome

## Installation et lancement

```bash
npm install
npm start        # construit l'interface puis lance le serveur
```

- Sur le PC admin : http://localhost:4000
- Sur les Chromebooks : l'adresse HTTPS affichée dans la console du serveur (port 4443).
  Le certificat de l'école (`/ca.crt`) doit être installé une seule fois sur chaque Chromebook.

Sous Windows, `Lancer Taleem Lens.bat` démarre le serveur et ouvre l'application.

## Données et sécurité

Au premier lancement, le serveur crée automatiquement :

- `certs/` : autorité de certification locale et certificat serveur (**ne jamais publier ces clés**)
- `EDUCATION_SERVER/` : enregistrements, logs, corbeille (**données sensibles, non versionnées**)

Ces deux dossiers sont exclus du dépôt via `.gitignore`.
Variables d'environnement : `PORT` (4000), `HTTPS_PORT` (4443), `RECORDINGS_ROOT`.

Voir `PRESENTATION.md` pour le script de démonstration.
