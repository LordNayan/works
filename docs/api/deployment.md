---
id: deployment
title: Deployment API
sidebar_label: Deployment
sidebar_position: 5
---

# Deployment API

The Deployment API handles deploying work websites to hosting providers. The API is provider-agnostic — it uses the active deployment plugin (e.g., Vercel) configured through the [plugin system](/plugin-system).

All endpoints require [authentication](./authentication.md).

## Endpoints

| Method   | Endpoint                                       | Description                                            |
| -------- | ---------------------------------------------- | ------------------------------------------------------ |
| `GET`    | `/api/deploy/providers`                        | List available deployment providers                    |
| `GET`    | `/api/deploy/providers/:providerId/configured` | Check if a provider is configured for the current user |
| `POST`   | `/api/deploy/works/:id`                        | Deploy a work                                          |
| `POST`   | `/api/deploy/works/:id/check`                  | Check if a work can be deployed                        |
| `POST`   | `/api/deploy/works/:id/lookup`                 | Look up existing deployment status                     |
| `POST`   | `/api/deploy/works/:id/teams`                  | List deployment teams for a work                       |
| `POST`   | `/api/deploy/validate-token`                   | Check that an enabled provider is configured           |
| `POST`   | `/api/deploy/teams`                            | Returns no teams; use `/works/:id/teams` instead       |
| `POST`   | `/api/deploy/batch`                            | Deploy multiple works at once                          |
| `GET`    | `/api/deploy/cluster-sources`                  | List the Kubernetes cluster sources the user may pick  |
| `GET`    | `/api/deploy/works/:id/runtime-env`            | Get the site's database URL and env vars, masked       |
| `PUT`    | `/api/deploy/works/:id/runtime-env`            | Set the site's database URL and/or allowed env vars    |
| `POST`   | `/api/deploy/works/:id/db/test`                | Test a custom database connection                      |
| `GET`    | `/api/deploy/works/:id/domains`                | List the custom domains of a work                      |
| `POST`   | `/api/deploy/works/:id/domains`                | Add a custom domain to a work                          |
| `DELETE` | `/api/deploy/works/:id/domains/:domain`        | Remove a custom domain from a work                     |
| `POST`   | `/api/deploy/works/:id/domains/:domain/verify` | Run DNS verification for a domain                      |
| `GET`    | `/api/deploy/works/:id/template-redeploy`      | Tell whether template updates can redeploy the site    |
| `GET`    | `/api/deploy/works/:id/subdomain`              | Get the managed subdomain of a work                    |
| `PUT`    | `/api/deploy/works/:id/subdomain`              | Change the managed subdomain of a work                 |
| `GET`    | `/api/deploy/works/:id/deployments`            | List a work's deployments (production and previews)    |
| `POST`   | `/api/deploy/works/:id/rollback`               | Redeploy a previous production deployment              |

## Deploy a Work

Trigger a deployment for a specific work:

```bash
curl -X POST http://localhost:3100/api/deploy/works/:id \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"teamScope": "optional-team-id"}'
```

**Body:**

| Field       | Type   | Required | Description                  |
| ----------- | ------ | -------- | ---------------------------- |
| `teamScope` | string | No       | Deploy under a specific team |

## Check Deployment Capability

Check if the current user has the necessary provider configuration to deploy a work:

```bash
curl -X POST http://localhost:3100/api/deploy/works/:id/check \
  -H "Authorization: Bearer <token>"
```

## Validate Token

Check whether one of the current user's deployment providers is enabled and configured. The token itself is checked at deploy time:

```bash
curl -X POST http://localhost:3100/api/deploy/validate-token \
  -H "Authorization: Bearer <token>"
```

## Batch Deployment

Deploy multiple works at once:

```bash
curl -X POST http://localhost:3100/api/deploy/batch \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{
    "works": [
      { "workId": "id-1", "teamScope": "optional-team" },
      { "workId": "id-2" }
    ],
    "teamScope": "optional-default-team"
  }'
```
