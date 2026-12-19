# Vision

- Track reusable freight containers from registration to retirement, with one searchable history per container across trips.
- Support road, rail, and sea legs, including custody handovers, pickup holds and releases, empty returns, reuse, and maintenance.
- Use one smart contract to enforce registered ownership, custody, pickup authorization, holds, and retirement. Keep operational records in PostgreSQL and documents and personal data off-chain.
- Record milestones manually in the first release. Air cargo is a stretch goal. See [project scope](docs/scope.md) for details.

# Rules

1. Merge pull requests with a merge commit by default.
2. Name branches `<type>/<short-kebab-case-name>`, for example `feat/added-thing`.
3. Use Conventional Commit style for pull request titles: `<type>(<scope>): <short summary>`, for example `fix(web): correct the container search`. Omit the scope if no single area applies.
4. Use Conventional Commits for commit messages: `<type>(<scope>): <short imperative summary>`, for example `feat(api): add container registration`. The scope is optional.
