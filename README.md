# MailTester

Petit outil **local** pour tester l'envoi d'emails via n'importe quel serveur SMTP
(Office 365, VPS Mailcow, Gmail…). Aucune dépendance à un service tiers — juste
**Express + Nodemailer**.

## Fonctionnalités
- **Interface à onglets** (Envoyer / Vérification DNS / Historique), design propre.
- **Envoi SMTP** : host, chiffrement (port déduit automatiquement), identifiants, expéditeur, destinataire, message.
- **Presets** en un clic : Office 365, Gmail, VPS / Mailcow.
- Bouton **« Vérifier la connexion »** (teste l'auth SMTP sans envoyer de mail).
- **Vérification DNS** : adresses **IP (A/AAAA)**, **serveurs de noms (NS)**, infos de l'IP (hébergeur, ASN, pays, reverse DNS via ip-api.com), puis **SPF / DKIM / DMARC / MX**, avec statut (présent/absent) et valeur brute.
- **Historique des envois** persistant (`history.json`) : heure, statut, destinataire, sujet, serveur, erreur.
- Préremplissage des champs depuis un fichier `.env` (optionnel) + auto-détection du domaine pour l'analyse DNS.
- Option « certificat auto-signé » pour tester un VPS dont le certificat n'est pas encore approuvé.

## Architecture

```mermaid
flowchart LR
    UI["🌐 Navigateur<br/>index.html"] -->|API JSON| API["🖥️ Express<br/>server.js"]
    API -->|Nodemailer| SMTP["📮 Serveur SMTP"]
    API -->|module dns + ip-api| DNS["🔎 DNS / IP"]
    API <--> Data[(".env · history.json")]
```

## Onglet « Vérification DNS »
Entre un domaine (ex. `domaine.ma`) + un sélecteur DKIM (`selector1` pour O365, `dkim` pour Mailcow, `google` pour Gmail) → l'outil affiche :
- **MX** : serveurs de réception
- **SPF** : qui peut envoyer pour le domaine
- **DKIM** : la clé publique de signature (ou le CNAME pour O365)
- **DMARC** : la politique appliquée
C'est le complément parfait au test d'envoi pour diagnostiquer pourquoi un mail part en spam.

## Installation

```bash
cd MailTester
npm install
```

## Configuration (optionnel)

```bash
copy .env.example .env      # Windows
# cp .env.example .env      # macOS/Linux
```
Renseigne tes paramètres SMTP dans `.env` (ils préremplissent le formulaire).
Tu peux aussi tout saisir directement dans l'interface, sans `.env`.

## Lancement

```bash
npm start
```
Puis ouvre **http://localhost:3000**.

## Utilisation
1. Remplis les paramètres SMTP (ou ils viennent du `.env`).
2. Clique **Vérifier la connexion** → confirme que l'auth fonctionne.
3. Mets un destinataire + un message → **Envoyer le test**.
4. Vérifie la réception (inbox / spam).

> 💡 Pour tester la délivrabilité réelle, envoie vers l'adresse fournie par
> **mail-tester.com** : tu obtiens un score /10 avec le détail SPF / DKIM / DMARC.

## Choix du chiffrement
| Port | Option | Pour |
|------|--------|------|
| 587  | STARTTLS | le plus courant (Office 365, Mailcow…) |
| 465  | SSL/TLS  | TLS implicite |
| 25   | Aucun    | serveur→serveur (déconseillé pour l'envoi authentifié) |

## Déploiement Docker (port 8001)

L'application est conteneurisée et écoute sur le **port 8001** en production.

```bash
# Optionnel : paramètres SMTP par défaut
cp .env.example .env   # puis édite-le (le .env est lu automatiquement, mais facultatif)

# Build + lancement en arrière-plan
docker compose up -d --build
```

Puis ouvre **http://localhost:8001**.

| Détail | Valeur |
|--------|--------|
| Port exposé | `8001` (mappé `8001:8001`) |
| Image | `mailtester:latest` (Node 20 Alpine, deps de prod uniquement) |
| Utilisateur | `node` (non-root) |
| Persistance | volume `mailtester_data` monté sur `/data` → `history.json` survit aux redémarrages |
| Healthcheck | vérifie `/api/config` toutes les 30 s |

```bash
docker compose logs -f      # suivre les logs
docker compose down         # arrêter (le volume de données est conservé)
docker compose down -v      # arrêter ET supprimer l'historique
```

> Sans Docker Compose : `docker build -t mailtester . && docker run -d -p 8001:8001 -v mailtester_data:/data --env-file .env mailtester`

## Sécurité
- Le mot de passe saisi dans le formulaire n'est utilisé que pour l'envoi en cours ; il n'est pas stocké.
- Le `.env` (avec le mot de passe) est ignoré par git (`.gitignore`).
- À utiliser **en local** uniquement (pas d'authentification sur l'interface).
