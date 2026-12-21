---
id: backup-and-restore
title: Backup and Restore
sidebar_label: Backup and Restore
---

# Backup and restore of a self-hosted install

For the person who runs Ever Works on their own server or cluster. It says what
an install keeps, where, how to copy it, and how to bring it back.

A backup of one workspace made in the app is something else: it is a file for
the workspace owner, and no install can be rebuilt from it. See
[Workspace Backup](../features/workspace-backup.md).

## What was tried

Steps carry one of two marks. A step with no mark was not tried either.

- **Run:** done with the API of this repository and PostgreSQL 17: an account,
  an uploaded file and a plugin key written by one install, copied, and read by
  a second one. The plugin key was read with the API's own decryption code,
  once with the right key and once with another one.
- **Not run:** taken from the code, the Compose files and the manifests, and
  not tried. Try it on your side before you rely on it.

## What an install keeps

| What                        | Where it is                                                                                                                                                 | Back it up                                          |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Database                    | Compose: volume `postgres_data`. Demo: the SQLite file on `api_data`. Kubernetes: the server you point `DATABASE_*` at; the manifests contain none.         | Yes                                                 |
| Secrets                     | `.env.compose`, or the environment of the API on Kubernetes                                                                                                 | Yes, and apart from the database                    |
| Uploaded files              | `STORAGE_BACKEND=local-fs` (default): the folder `UPLOADS_DIR`. Otherwise your S3 bucket, MinIO bucket or GitHub repository                                 | Yes                                                 |
| Git repositories            | Your Git provider: `<slug>-data`, `<slug>` and `<slug>-website` for each Work                                                                               | Yes, if your provider's own copy is not enough      |
| Databases of deployed sites | One database `ew_<work-id>` for each Work with a database, on the server you chose in **Settings → Database**                                               | Yes, with the same commands, if you run that server |
| Agent packages              | Only with `FEATURE_AGENT_PLUGINS=true`: `AGENT_PLUGINS_DIR` (default `/app/agent-plugins`) and `AGENT_PLUGINS_DATA_DIR` (default `/app/agent-plugins-data`) | Yes, if you use them                                |
| Redis                       | Compose: volume `redis_data`. Rate limits, and the queue when background jobs run on BullMQ                                                                 | Only to keep jobs that are waiting                  |
| Local clones                | `/tmp/ever-works-repos`                                                                                                                                     | No, they are cloned again                           |

### Uploads are not on a volume by default

With `UPLOADS_DIR` empty, files go to the `ever-works-uploads` folder of the
container's temporary directory. No Compose file and no manifest mounts a volume
there, so those files are lost when the container is replaced, for example by
`docker compose pull` followed by `docker compose up -d`. Before people upload
anything, do one of these:

- set `STORAGE_BACKEND` to `aws-s3` or `minio`. This is the choice for more than
  one API replica, because each replica has its own disk. See
  [Storage Backends](../features/storage-backends.md);
- or give the API a volume. In `docker-compose.override.yml`:

    ```yaml
    services:
        ever-works-api:
            environment:
                UPLOADS_DIR: /app/uploads
            volumes:
                - uploads:/app/uploads

    volumes:
        uploads: {}
    ```

    The API runs as the user `node`, so that user must be able to write to the
    folder: `docker compose run --rm --user root --entrypoint chown ever-works-api node:node /app/uploads`.

**Not run.** To save files that are already in a running container, before you
change anything: `docker compose cp ever-works-api:/tmp/ever-works-uploads ./uploads`.

### The secrets that decide whether a backup is worth anything

| Variable                       | Without the old value                                                                                                                                                                                                                                                                                 |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PLUGIN_SECRET_ENCRYPTION_KEY` | Every plugin key and token people saved, environment files of repositories and notification channel settings can no longer be read. If it was never set, they sit in the database in plain text.                                                                                                      |
| `PLATFORM_ENCRYPTION_KEY`      | Webhook signing secrets and the runtime values of each deployed Work (database address, session keys) can no longer be read. Restore the exact value: with another one, the secrets saved before cannot be read, and a value that is not 64 hex characters can also stop new ones from being created. |
| `AUTH_SECRET`                  | People sign in again in the browser. A session token used directly against the API keeps working: sessions are in the database.                                                                                                                                                                       |
| Everything else in the file    | Sign-in with GitHub or Google, e-mail, AI and search providers stop until you enter new values. `GITHUB_APP_PRIVATE_KEY` and the OAuth secrets cannot be read again at the provider, only replaced there.                                                                                             |

Keep the file in a password manager or a secret store. A database dump next to
its own keys protects nothing.

## Back up

### 1. The database

**Run** with `pg_dump` against a PostgreSQL 17 server. **Not run** through
`docker compose exec`.

```bash
docker compose exec -T ever-works-db \
    pg_dump --username=postgres --format=custom --no-owner ever_works \
    > ever_works-$(date +%F).dump
```

The API can keep running: `pg_dump` reads one consistent state. On your own
server, run `pg_dump` with the host, user and database of your `DATABASE_*`
values. Its version must not be older than the server's.

For the demo stack, stop the API so the file is complete, then copy it.
**Not run.**

```bash
docker compose -f docker-compose.demo.yml stop ever-works-api
docker compose -f docker-compose.demo.yml cp ever-works-api:/app/apps/api/data ./api_data
docker compose -f docker-compose.demo.yml start ever-works-api
```

### 2. The secrets

Copy `.env.compose` (and `.env.compose.local` or `docker-compose.override.yml`
if you made one) to your secret store. On Kubernetes, the manifests write each
value straight into the Deployment, so keep the list you export before
`envsubst`.

Write down the version you run: `curl http://localhost:3100/api/version`
answers it, and `docker compose images` shows the image digests. The Compose
files pull `:latest`, so the tag alone does not say which version that was. A
dump belongs to the version that wrote it.

### 3. The uploaded files

**Run** as a plain copy of the folder. With an S3 or MinIO bucket, use its own
versioning or replication.

Copy the files right after the dump. A file without its row is harmless; a row
without its file is an upload that answers 404.

### 4. The Git repositories

The database holds settings, Tasks, Agents and history. The content and the code
of a Work live in Git. This query lists the Works with their owner.

```sql
SELECT slug, "gitProvider", owner, "sourceRepository" FROM works ORDER BY slug;
```

When `owner` is empty, the repositories are under the connected account of the
person who made the Work. `sourceRepository` names other repositories when a
Work uses them. **Not run:**

```bash
for repo in my-work-data my-work my-work-website; do
    git clone --mirror "https://github.com/<owner>/$repo.git"
done
```

A mirror holds the files, branches and tags. It does not hold issues, pull
requests, Actions secrets or repository settings.

### 5. Make it a habit

Run steps 1 and 3 every day from your scheduler, keep the copies on another
machine, and delete old ones by age. Nothing in Ever Works does this for you.

## Restore

The order matters: secrets, database, files, then the API.

### 1. Prepare the new install

Use the same version as the backup, with the secrets from your secret store.
Start only the database. **Not run.**

```bash
docker compose up -d ever-works-db ever-works-redis
```

### 2. Load the dump

**Run** with `createdb` and `pg_restore` against a PostgreSQL 17 server.
**Not run** through `docker compose exec`.

```bash
docker compose exec -T ever-works-db createdb --username=postgres ever_works_restored
docker compose exec -T ever-works-db \
    pg_restore --username=postgres --dbname=ever_works_restored --no-owner --exit-on-error \
    < ever_works-2026-12-20.dump
```

Restore into an empty database, never over one that is in use. Then set
`DATABASE_NAME=ever_works_restored` for the API. The old database stays as it
was until you drop it yourself.

If your knowledge base uses the `pgvector` extension, install it on the new
server first: a dump only names an extension, it does not carry it.

### 3. Put the files back

Copy them to the folder `UPLOADS_DIR` names, owned by the user the API runs as.
**Run** as a plain copy of the folder.

### 4. Start the API and check

```bash
docker compose up -d
docker compose logs -f ever-works-api
curl http://localhost:3100/api/health/ready
```

Then check what a person would notice:

1. Sign in with an account from the backup. **Run.**
2. Open a file that was uploaded before. **Run.**
3. Open a plugin with a saved key under **Settings → Plugins** and use it. The
   message `Plugin secret decryption failed` in the API log means that
   `PLUGIN_SECRET_ENCRYPTION_KEY` is not the one of the backup. **Run** on the
   restored row: the old key reads the saved value, another key gives this
   message. The API itself starts and people can sign in with either, so this
   check is the one that finds a wrong key.
4. Open a Work and its **Deploy** tab. **Not run.**

Background jobs start again as soon as the API is up: schedules and Agent
heartbeats whose time has passed will run. When the old install still works,
stop it first, or both will write to the same repositories.

### 5. A newer version than the backup

Restore with the version of the backup first, check it, then update. With
`DATABASE_AUTOMIGRATE=true`, the setting of `.env.compose`, the API brings the
tables up to date when it starts. Keep that setting on a restored
database: switching it to migrations stops the API with
`relation "..." already exists` (**Run**). See
[Upgrades](../guides/self-host-docker-kubernetes.md#upgrades).

## Prove it

Restore a copy into a second database every few months and sign in to it. A
backup nobody has restored is a guess.
