# Changelog

## 1.0.4 - 2026-11-27

- Fix the CI and publish workflows

## 1.0.3 - 2026-11-27

- Add CI and publish workflows

## 1.0.2 - 2026-11-27

- README and package description say SDK.

## 1.0.1 - 2026-11-27

- README title and wording.

## 1.0.0 - 2026-11-27

- Client for every `/api/v1` route, with typed responses including the full entity snapshot
- Async iterators for paginated lists, and `findByAcn` / `findByAbn`
- Typed errors, with retries and backoff that never repeat a `POST` or `PUT` after a 5xx or timeout
- PDF report download with a size cap
- Webhook signature verification on Web Crypto, and a typed `constructWebhookEvent`
- Zero dependencies, ESM and CommonJS builds
