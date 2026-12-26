# Ghost Sound Studio (V0!DM1XX)

Site du studio : présentation, réservation en ligne, espace client et administration. Le site est en version bêta.

## Changer les photos

Remplace le fichier dans `public/images/` en gardant exactement le même nom.

| Fichier | Où elle apparaît | Format conseillé |
| --- | --- | --- |
| `regie.jpg` | Grande photo de l'accueil | Horizontale, 2400 px de large ou plus |
| `cabine.jpg` | Section « La cabine » et page de connexion | Verticale, 1100 px de large ou plus |
| `micro.jpg` | Section « Neumann U87 » | Verticale, fond noir de préférence |

Garde chaque photo sous 500 Ko pour que le site reste rapide. Si le sujet de la photo change, corrige aussi son texte `alt` dans la page d'accueil.

## Changer l'horaire et les tarifs

Tout est dans `src/studio-settings.mjs` : heures d'ouverture par jour, tarif à l'heure, prix du mix, durée minimale et maximale. L'accueil et le calendrier suivent. Seule exception : le tarif est aussi écrit dans la description pour Google, en haut de la page d'accueil.

## Changer un texte (français et anglais)

Le français est dans les pages. L'anglais est dans `public/translations.js`, une ligne par texte. Quand tu changes un texte français, change aussi sa ligne dans ce fichier. `npm test` donne la liste des textes sans version anglaise.

## Lancer le site sur ton ordinateur

```sh
npm install
cp .env.example .env   # puis remplace AUTH_SECRET
npm run dev
```

Le site s'ouvre sur http://localhost:3000. `npm test` lance les tests.

## Réglages en ligne (Vercel)

Les variables sont décrites dans `.env.example`.

- **Administration** : crée d'abord ton compte sur le site, puis ajoute son adresse dans `ADMIN_EMAILS`.
- **Courriels** : ajoute `SMTP_HOST`, `SMTP_USER` et `SMTP_PASSWORD` pour activer les avis de réservation et « Mot de passe oublié ».
- **Google Agenda** : voir la section suivante.

## Relier l'agenda

**Abonnement, sans réglage.** Dans Administration, section « Ton agenda », abonne ton iPhone, ton Android ou ton ordinateur. Les demandes et les sessions confirmées s'affichent dans ton agenda. L'adresse est secrète, car elle montre les noms de tes clients. Pour la remplacer, change `AUTH_SECRET` dans Vercel : tout le monde devra se reconnecter.

**Connexion directe à Google Agenda.** Une session confirmée s'ajoute tout de suite, et un événement marqué « Occupé » dans Google bloque ces heures sur le site.

1. Dans [Google Cloud](https://console.cloud.google.com/), crée un projet et active « Google Calendar API ».
2. Crée un compte de service, puis une clé JSON pour ce compte. Ne mets jamais ce fichier sur GitHub.
3. Dans Google Agenda, partage l'agenda du studio avec l'adresse du compte de service, avec le droit de modifier les événements.
4. Dans Vercel, ajoute `GOOGLE_CALENDAR_ID` (l'identifiant de l'agenda), `GOOGLE_SERVICE_ACCOUNT_EMAIL` (`client_email` dans le fichier JSON) et `GOOGLE_PRIVATE_KEY` (`private_key`), puis redéploie.
5. Dans Administration, vérifie que « Google Agenda est connecté » s'affiche, puis appuie sur « Synchroniser maintenant » pour ajouter les sessions déjà confirmées.

Si la connexion à Google échoue, les clients peuvent quand même réserver, et « Ton agenda » indique quoi corriger.

Annule toujours une session depuis le site : la supprimer dans Google ne prévient pas le client.

Le dossier `data/` contient les comptes et les réservations de ton ordinateur. Il n'est jamais envoyé sur GitHub.
