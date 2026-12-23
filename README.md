# Legacy PHP checkout → TypeScript microservice

A strangler-pattern migration of a Laravel checkout to a NestJS service, one
endpoint at a time, behind feature flags.

Requests go through a small [gateway](gateway/README.md) to either the
[legacy app](legacy/README.md) or the new service.

Work lands in small pull requests; see `docs/plan.md` for the order.
