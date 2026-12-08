# Kanso MDM Backend — indicateurs de sécurité

Axe de priorité retenu : **sécurité**. Voir la note de choix complète (justification, cible par indicateur) dans le document de rendu du projet — ce dossier couvre uniquement l'exécution technique des 3 indicateurs qui y sont définis.

## 0. Prérequis

- Docker, le plugin Docker Compose (`docker compose version`), `curl`, `node` (le même que celui utilisé pour le backend).
- Les ports locaux **3302** (API de test) et **55433** (PostgreSQL de test) disponibles — distincts de la stack dev (3000/5432) et de la stack `performance/` (3301/55432), pour pouvoir faire tourner les trois en parallèle sans collision.

## 1. Première configuration (une seule fois)

```bash
cd kanso-mdm-backend
cp -n security/.env.sec.example security/.env.sec
chmod 600 security/.env.sec
nano security/.env.sec
```

Remplace **toutes** les valeurs `change_me` par des valeurs propres aux tests :

```bash
openssl rand -base64 48   # JWT_SECRET
openssl rand -base64 32   # TOTP_ENCRYPTION_KEY (exactement 32 octets)
```

## 2. Démarrer la stack de test

```bash
bash security/run.sh up
docker compose --env-file security/.env.sec -p kanso-sec -f security/compose.sec.yml ps
curl -i http://127.0.0.1:3302/v1
```

`up` construit l'image de production, démarre `app` + `db` dans un **projet Compose séparé** (`kanso-sec`), et applique les migrations Prisma. Comme pour `performance/`, vérifie `ps` et `curl` avant de lancer un indicateur — un build réussi ne garantit pas que `app` tourne encore.

## 3. Lancer les indicateurs

```bash
# Indicateur 1 — vulnérabilités connues (ne nécessite pas la stack `up`)
bash security/run.sh dependency-audit

# Indicateur 2 — délai de révocation de session
bash security/run.sh revocation-latency

# Indicateur 3 — couverture du verrouillage anti-brute-force
bash security/run.sh brute-force-lockout

# Les trois d'affilée
bash security/run.sh all
```

Chaque commande affiche `PASS`/`FAIL` et écrit un horodatage dans `security/results/`.

### Ce que vérifie chaque script

| Indicateur | Script | Vérifie | Cible |
|---|---|---|---|
| 1 | `indicators/dependency-audit.sh` | `npm audit --audit-level=high`, compte les vulnérabilités high/critical | 0 |
| 2 | `indicators/revocation-latency.js` | signup → login → logout → retente l'ancien cookie, mesure le délai jusqu'au rejet (401) | < 1000 ms |
| 3 | `indicators/brute-force-lockout.js` | 6 tentatives invalides sur `/auth/login`, `/auth/login/totp`, `/auth/login/recovery` : les 5 premières doivent renvoyer 401, la 6e doit renvoyer 429 | 3/3 routes couvertes |

`revocation-latency.js` et `brute-force-lockout.js` sont des scripts Node autonomes (pas de dépendance npm supplémentaire, pas de framework de test) — ils créent leurs propres comptes de test à chaque exécution et ne touchent à rien d'autre dans la base.

## 4. Nettoyer l'environnement de test

```bash
# Arrêter API + DB de sécurité, garder les données
bash security/run.sh down
# DESTRUCTIF : supprimer uniquement le volume du projet de sécurité
CONFIRM_SEC_RESET=YES bash security/run.sh reset-test-data
```

## 5. Limites connues

- `dependency-audit.sh` audite les dépendances de production **et** de développement telles que `npm audit` les voit — il ne distingue pas encore les deux.
- `brute-force-lockout.js` vérifie le verrouillage après 5 tentatives (la valeur actuellement codée dans `AuthService`/`TotpService`) ; si ce seuil change dans le code, pense à l'ajuster aussi dans le script (`MAX_ATTEMPTS`).
- `revocation-latency.js` mesure sur un seul appel, en local, sans charge concurrente — pas une moyenne statistique. Pour une mesure plus robuste (plusieurs runs, percentiles), il faudrait l'étendre ou le combiner avec les profils `performance/`.
- Ces scripts ne remplacent pas une revue de sécurité manuelle ou un pentest — ils vérifient mécaniquement 3 propriétés précises, pas l'ensemble de la surface d'attaque de l'API.
