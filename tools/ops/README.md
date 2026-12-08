# sm: operations tool

Read-first commands for production, so an agent (or you) does not hand-write a script for each question.
No dependencies; Node 20+. Run from a checkout linked to Railway (`railway link`) for the worker status.

```
node tools/ops/sm.mjs deploy                 # versions, deploy states (and why one was skipped), last main runs
node tools/ops/sm.mjs ship <pr>              # wait for checks, report. Nothing is merged without --apply
node tools/ops/sm.mjs ship <pr> --apply      # squash-merge, then wait until production runs it
opx run --env-file ~/.config/sm/admin.env --reason "..." -- node tools/ops/sm.mjs login-check
opx run --env-file ~/.config/sm/admin.env --reason "..." -- node tools/ops/sm.mjs sync-status
opx run --env-file ~/.config/sm/admin.env --reason "..." -- node tools/ops/sm.mjs get /api/admin/<path>
```

## Rules the tool keeps
- **Reads only.** `get` accepts `/api/admin/` paths and refuses impersonate, bulk, refund, delete, reset, grant and revoke.
  The only write is `ship --apply` (a merge), and the dry run is the default.
- **Personal fields are redacted** (emails, phones, tokens, bodies, subjects; phone shapes in free text) unless `--raw`.
- **Credentials never touch disk or output.** The admin email, password and TOTP secret come from the environment, which
  `opx run` fills from the vault for one command. Copy `admin.env.example` outside the repo and fill in the item id.
- The admin account has the system's one admin role (full permissions). Treat its vault item like a production key.

## Tests
`node --test tools/ops`
