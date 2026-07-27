# Mettre le backend en ligne (guide simple)

Ce que j'ai déjà fait pour toi : le code est corrigé et testé — inscription, connexion,
création de produits/bons fonctionnent réellement (voir README.md).

Ce qu'il reste à faire ne peut être fait que par toi : créer un compte d'hébergement.
Je ne peux pas créer de compte ni entrer tes informations de paiement à ta place — c'est
une limite volontaire, pas un oubli. Voici le chemin le plus simple, étape par étape.

## Option recommandée : Render.com (gratuit pour démarrer)

### 1. Mettre le code sur GitHub
1. Crée un compte sur https://github.com si tu n'en as pas
2. Clique "New repository", nomme-le `smartstock-backend`, laisse-le privé
3. Sur ton ordinateur, dans le dossier `smartstock-backend` :
   ```bash
   git init
   git add .
   git commit -m "Premier commit"
   git branch -M main
   git remote add origin https://github.com/TON-NOM/smartstock-backend.git
   git push -u origin main
   ```
   (remplace `TON-NOM` par ton nom d'utilisateur GitHub)

### 2. Déployer sur Render
1. Crée un compte sur https://render.com (connexion possible directement avec GitHub)
2. Clique "New +" → "Web Service"
3. Sélectionne ton dépôt `smartstock-backend`
4. Configure :
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - **Instance Type**: Free
5. Dans l'onglet "Environment", ajoute les variables (copie-les depuis `.env.example`) :
   - `JWT_SECRET` → génère une valeur avec `openssl rand -hex 32` dans un terminal
   - `CORS_ORIGIN` → l'adresse de ton futur site web (ou `*` en attendant)
   - `DB_PATH` → `./data/smartstock.db`
6. Clique "Create Web Service"

Après quelques minutes, Render te donne une adresse du type
`https://smartstock-backend.onrender.com` — c'est ton backend en ligne, accessible depuis
n'importe où.

### Attention (plan gratuit Render)
- Le service "s'endort" après 15 minutes sans trafic et met ~30 secondes à se réveiller à la
  prochaine requête — acceptable en pilote, pas idéal pour de vrais clients payants
- La base SQLite est stockée sur un disque qui peut être réinitialisé aux redéploiements côté
  gratuit — pour de vraies données clients, prévoir un disque persistant payant (quelques
  euros/mois) ou migrer vers une vraie base hébergée (Render Postgres, Neon, Supabase)

## Si tu bloques sur une étape

Dis-moi précisément où ça coince (message d'erreur, capture d'écran) et je te guide pour
cette étape précise — je ne peux pas cliquer à ta place, mais je peux te dire exactement
quoi cliquer.
