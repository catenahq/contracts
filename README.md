# catenahq/contracts

Single source of truth for everything that more than one catena repo
depends on. Consumers read this repo as a sibling checkout, so one copy
of each fact serves every repo.

## What lives here

| Directory | Contract | Primary consumers |
|-----------|----------|-------------------|
| `brand/`  | Design tokens (CSS variables) + Conthrax wordmark binary + catena logo SVG | catenahq/website, catenahq/docs |
| `screenshots/` | Panel screenshots per page, language and theme, the list of pages that are captured, and `screenshot(name, lang, theme)` to import one | catenahq/website, catenahq/docs (captured by a catenahq/ops test bench scenario) |
| `catalog/` | `readCatalog()`: the app catalog of the sibling catena-templates checkout, for a site build | catenahq/website, catenahq/docs |
| `pricing/`| Billing facts that are not an edition price: the a-la-carte hourly rate and its billing increment, and the Polar checkout link of each paid edition | catenahq/website (the pricing matrix's Subscribe buttons), catenahq/catena-admin (the Subscription section's checkout links) |
| `legal/`  | Canonical MSA markdown + version pin (commit SHA) + effective date + published URL | catenahq/website (renders `/legal/master-agreement`) |
| `default-apps/` | Wiring of the default apps (Beszel): stack, services, networks, ports, volumes, capabilities | catenahq/catena-ce, catenahq/catena-admin, catenahq/catena-templates, catenahq/ops |
| `host-layout/` | The folders and files of a Catena server: the data, configuration and state roots, the data folders, the files more than one repo names, the machine's protected folders and the backup set | catenahq/catena-ce, catenahq/catena-admin, catenahq/catena-templates, catenahq/ops |

Add a new directory whenever a fact lives in more than one repo. Do
NOT add app-specific copy, operator-only configuration, or anything
under active iteration that doesn't have a stable shape yet -- those
belong in the consuming repo until they stabilize.

## How consumers depend on it

Each web consumer (website, docs) declares a sibling-directory read in
its `package.json`:

```json
{
  "dependencies": {
    "@catenahq/contracts": "file:../contracts"
  }
}
```

npm symlinks `node_modules/@catenahq/contracts` to the sibling
checkout, so an edit here is visible on the consumer's next dev/build.
CI mirrors the layout: each consumer's workflow checks this repo out
alongside itself with `.github/actions/checkout-sibling`.

checkout-sibling takes the sibling's branch of the same name as the run's
branch when the sibling has it and a bot did not name it (`renovate/`,
`engine-bump/`, `scanctl/`, `merge-back/`); the base branch and the run's own
default branch do not apply. Otherwise a consumer with no
`.github/catenahq.lock` gets the sibling's default branch (the log reads
`catenahq/<repo>: default branch (no lock)`), and a consumer with the lock
gets the pinned commit. Deleting the lock is how a consumer follows the
siblings' tips.

A consumer pins each sibling in its own lock, one line per sibling, so a push
to a sibling changes no open pull request's result there:

```
catenahq/<repo> <40-hex sha> # <branch the sha was read from>
```

Blank lines and lines starting with `#` are ignored. A lock without a line
for the requested sibling, or with a malformed line, fails the step; the log
of a locked checkout reads `catenahq/<repo>: <sha> (lock)`. The `lock` input
names the file when it is not `.github/catenahq.lock` under the workspace
root (a consumer checked out under `ws/<repo>` passes
`ws/<repo>/.github/catenahq.lock`). The input `tip: 'true'` takes the
sibling's default branch and ignores the same-named branch and the lock. The
`ref` output is the branch or the commit checked out, empty for the default
branch.

The scripts under `scripts/` (unicode, prose, repo-rule and core-app-name
gates, and the brand-asset sync each site runs on install) run from that
checkout the same way. The repo-rule gate refuses a tracked env file, a
tracked `.agent` path (on every branch the repo's CI runs on, so an agent
branch that holds `.agent/` fails it until a later run removes it), a tracked
aidevops runtime-state path (`.agents/loop-state/`, `.agents/tmp/`,
`.agents/memory/`, `.agents/.full-loop-cleanup-deferred`) and a branch
name where something is checked out, installed or compared. The core-app-name gate takes the roots to scan as
arguments (catena-ce `.`; catena-admin `--exclude central/ .`) and keeps
its debt in the consumer's `.github/core-app-names-debt.json` and its
accepted uses in `.github/core-app-names-exceptions.json`.

Direct file imports:

```js
import tiers from "@catenahq/contracts/pricing/tiers.json";
import msa from "@catenahq/contracts/legal/msa.json";
// Canonical MSA markdown -- consumed by the website via fs.readFileSync
// (the Astro page renders it through @astrojs/markdown-remark).
```

The MSA markdown ships as a file under the package; consumers read
it with `fs.readFileSync(require.resolve("@catenahq/contracts/legal/master-agreement.md"))`
(Node) or the equivalent vite / Astro asset import.

CSS:

```css
@import "@catenahq/contracts/brand/tokens/all.css";
```

## Changes fail only on new failures

`.github/actions/new-failures-only` runs a gate command so that a change is
judged on what it introduces. The base commit is the `base` input; else, on a
pull request, the first parent of the merge commit checked out at `repo-path`
(the current tip of the base branch, read from the raw commit so a 1-deep
clone works); else, when the checkout is not that merge commit, the event's
`base.sha`, which can be an older commit of the base branch. With none (a push
without `base`) the command runs and
its exit status is the verdict: the absolute gate. With a base the command
runs at the head and passes if it passes. If it fails, the action fetches the
base commit (depth 1), checks it
out detached in `repo-path`, runs the command again, and checks the head
back out. The job then fails only when the head output has a failure line the
base output lacks. New lines print as `::error::`, lines the base carries as
`::warning::`, and a summary line gives the counts. Untracked files in
`repo-path` are removed before each checkout; nested repositories (sibling
checkouts) and ignored files stay.

| Input | Meaning |
| --- | --- |
| `run` | Required. The gate command (multi-line allowed), run with `bash -eo pipefail`; output is shown live. |
| `working-directory` | Where `run` runs. Default `.`. |
| `repo-path` | Required. The checkout that moves to the base commit. |
| `failure-lines` | Extended regex. Each matched part of an output line is one failure's identity, so a regex that stops before a timing or a line number keeps identities stable between runs. Empty (or no match in the head output): the exit status alone, and a failing base passes the pull request. |
| `base` | The commit the change is judged from. Empty: on a pull request, the first parent of the merge commit checked out at `repo-path`, else the event's base commit; any other event keeps the absolute gate. |
| `token` | Fetches the base commit (default `github.token`; sent as an http extraheader on that one fetch). |

```yaml
      - uses: catenahq/contracts/.github/actions/new-failures-only@main
        with:
          working-directory: catena-admin
          repo-path: catena-admin
          failure-lines: '^--- FAIL: [^ ]+|^FAIL[[:space:]]+[^[:space:]]+'
          run: go test ./...
```

`scripts/new-failures-only.test.mjs` drives the action's script
(`new-failures-only.sh`) over a scratch repository.

## Shared PR workflow

`.github/workflows/pr.yml` is the reusable workflow a repository's CI calls. The
caller's `ci.yml` holds the triggers and the permissions, and names contracts
at `@main` or at a commit (`@<40-hex sha> # <branch>`). At `@main` every run
takes the contracts tip it starts on, and a reuse record counts only while that
tip stays the same (see "Per-check reuse"):

```yaml
name: ci
on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review]
  schedule:
    - cron: '17 6 * * *'
permissions: {}
concurrency:
  group: ci-${{ github.event_name }}-${{ github.ref }}
  cancel-in-progress: true
jobs:
  ci:
    uses: catenahq/contracts/.github/workflows/pr.yml@main
    permissions:
      contents: read
      actions: read
      security-events: write
      pull-requests: write
      issues: write
    with: {runner: catena-ci}
```

GitHub refuses to start a run whose called jobs ask for a permission the caller
does not grant, so the caller grants every permission a job of `pr.yml` asks
for, a scan job's included, whether or not the scan runs.

`pr.yml` also declares `RENOVATE_APP_CLIENT_ID` and `RENOVATE_APP_PRIVATE_KEY`,
which a caller with `apps: true` passes (see "App checks and tags"), and
three more optional secrets: `CATENA_EE_READ_TOKEN`, which only
`plan` reads (see "Private siblings"), and `DOCKERHUB_USERNAME` and
`DOCKERHUB_TOKEN`, which only `scan-daily` reads (see "Scan"). The caller
passes each under `secrets:` in the job that calls `pr.yml`.

The input `runner` is the label of `plan`, `gate`, the scan jobs and every
check that names no `runs-on`. These jobs run:

- `plan` checks the caller out under `ws/<repo>` (two commits deep) and
  contracts at `job.workflow_sha` (the commit the caller's ref resolves to) under
  `.catena-ci/`, turns the caller's `.github/checks.yml` into a matrix with
  `scripts/ci/checks-matrix.mjs`, and drops each entry, and the scan, that an
  earlier run passed with the same key (see "Per-check reuse"). Its output
  `matrix` holds the entries left, `run` is `false` when none is left, `scan`
  is the scan settings (JSON) and `scan-run` is `true` when checks.yml has a
  `scan` key and the scan is not reused. It also bundles each private sibling
  an entry left names (see "Private siblings").
- `check (<name>)`, one per matrix entry, when `run` is `true`: the caller (two
  commits deep) and `.catena-ci/` again, each sibling the entry names through
  checkout-sibling, or from its bundle, the entry's tools
  (Node 26 when it names no Node), the reuse record, then `bash ci/run <name>` in
  `ws/<repo>`. The entry `gates` runs the contracts gates of the contracts
  checkout instead: unicode, repo rules and whole-tree prose always,
  the core-app-name gate with its arguments, jscpd 4.3.0 with `duplication`.
  An entry with `go-cache: true` restores the Go build and module caches
  after setting up Go: key `go-<hash of go.sum>-<run id>-<run attempt>`,
  restored by the prefixes `go-<hash>-` and `go-`, where the `go.sum` is the
  one beside the go file (`ws/<repo>/go.sum`, or `ws/<sibling>/go.sum` for
  `go: <sibling>/go.mod`, and `ws/<repo>/go.sum` for an exact version). A
  build cache over 3 GiB is emptied before the check runs. Only a `schedule`
  run saves the caches, after the check, whether it passed or not; a
  `schedule` run never reuses a result, so the daily run runs every check and
  refreshes the cache, and a pull request run only restores. A check
  that passed uploads its reuse record.
- `scan`, when `scan-run` is `true` on any event but `schedule`, and
  `scan-daily`, when it is `true` on `schedule`, run scanctl (see "Scan"). A
  `scan` that passed uploads its reuse record; `scan-daily` records nothing.
- `gate` is the status a branch rule requires. It runs unless the run is
  cancelled and fails on a draft pull request, on a `plan` that did not
  succeed, or on a `check`, `scan`, `scan-daily`, `app-ci` or `app-tests`
  result other than success or skipped. An `app-tests` job that ran passes it
  only with the verdict `success`: while a retry is in flight it fails, and
  "Re-run all jobs" runs it again.
- `app-ci` and `app-tests`, with `apps: true`, on a pull request that is not a
  draft (see "App checks and tags").

`.github/checks.yml` is data; the parser fails on any key it does not know and
names it:

```yaml
gates:                       # the contracts gates, as the check named gates
  core-app-names: [--exclude, central/, .]   # the script's arguments
  duplication: true
checks:
  go:                        # bash ci/run go
    runs-on: catena-ci       # default: the runner input
    timeout-minutes: 40      # default 20
    tools: {go: go.mod}      # node, uv: exact; go: go.mod, <sibling>/go.mod or exact; staticcheck: {version, sha256}
    siblings: {catena-ce: {fetch-depth: 0}, contracts: {}}   # or {token: CATENA_EE_READ_TOKEN}
    inputs: [.]              # git pathspecs the check reads
    go-cache: true           # restore the Go caches; the scheduled run saves them
scan:                        # absent: no scan
  profile: full              # full (default) or sellable, passed to scanctl run --profile
  own-images: [catena-admin:ci]   # built by bash ci/run image; needs image-inputs
  image-inputs: [Dockerfile, go.mod, go.sum, scanctl.yml, .scanctl/]   # git pathspecs
  siblings: {catena-ce: {fetch-depth: 0}}   # what ci/run image reads
  tools: {go: go.mod}        # go only
apps: true                   # a repository of apps: app-ci, then app-tests
```

A sibling is one of `catena-admin`, `catena-ce`, `catena-templates`,
`contracts`, `docs` and `ops`, and needs a line in the caller's lock when the
caller has one; `gates` needs the contracts line then. A check sibling's `token` is `CATENA_EE_READ_TOKEN`
and no other secret, which `pr.yml` declares in `on.workflow_call.secrets`. A
scan sibling takes no `token`. A check's `go: <sibling>/go.mod` needs that sibling in the
check's `siblings`. A check with `go-cache: true` needs `tools.go`. No check may
be named `gates`.

This repository's own `ci.yml` calls `pr.yml` as `./.github/workflows/pr.yml`, on
`pull_request` and daily, with the runner `ubuntu-26.04`.
Its `checks.yml` names `gates` with `duplication`, the check `test`
(`bash ci/run test`: `npm test` over the brand smoke test, the JSON artifacts
and the tests of every script) and `scan`. A repository is never its own
sibling, so with `--repo contracts` the gates run from the caller's own tree:
no contracts line in the lock and no contracts checkout.

The parser prints one line of JSON: `include`, the matrix, and `scan`. Each
entry carries `inputs` (`["."]` when the check names none, and for `gates`)
and every tool, sibling and gate key; a sibling's value is its fetch
depth, `bundle` for one with a `token`, or empty when the check does not use
it. `go-file` is the go.mod setup-go reads, `ws/<repo>/go.mod` for `go.mod`
and `ws/<sibling>/go.mod` for `<sibling>/go.mod`, empty for an exact version.
`scan` carries every key too, with `enabled` false when checks.yml has none,
and `own-images` joined by spaces. With `apps: true` the line also holds
`apps`: `{"enabled": true, "catalog": <bool>, "own-images": "<a,b>"}`, where
`catalog` is true for `--repo catena-templates` and `own-images` holds the
repositories of `scan.own-images`, without tag or digest; a repository other
than the catalog needs the catena-templates line in its lock:

```json
{"include":[{"name":"go","runs-on":"catena-ci","timeout":40,"go-cache":true,"inputs":["."],
  "tools":{"node":"","uv":"","go":"go.mod","go-file":"ws/catena-admin/go.mod","staticcheck":"","staticcheck-sha256":""},
  "sib":{"catena-admin":"","catena-ce":"0","catena-templates":"","contracts":"1","docs":"","ops":""},
  "gates":{"core-app-names":[],"duplication":false}}],
 "scan":{"enabled":true,"profile":"full","own-images":"catena-admin:ci","image-inputs":["Dockerfile"],
  "sib":{"catena-admin":"","catena-ce":"0","catena-templates":"","contracts":"","docs":"","ops":""},
  "tools":{"go":"go.mod"}}}
```

Run the parser from a caller's checkout to see its plan; `--repo` is the
caller's repository name:

    node ../contracts/scripts/ci/checks-matrix.mjs --repo catena-admin --runner catena-ci

It needs `npm ci --prefix scripts/ci` once (npm `yaml`, locked in
`scripts/ci/`, outside the package consumers link).
`scripts/ci/checks-matrix.test.mjs` runs it over the checks of ci-runner,
catena-admin, ops and contracts, their scan settings, and each key it refuses.

### Per-check reuse

`scripts/ci/reuse.mjs` lets a run skip each check, and the scan, that an
earlier run passed on the same inputs. The key of an entry is the sha256 of
these lines:

- `entry=<the matrix entry as JSON, keys sorted>` (the scan settings for the
  scan);
- `tree=<git diff-tree -r <empty tree> HEAD -- <inputs> .github/checks.yml
  .github/catenahq.lock ci/run>`: every file the check reads, with its mode
  and blob, at the merge commit; the scan's inputs are `.`. `diff-tree` reads
  git pathspecs, globs included;
- `sib:<repo>=<commit>` for each sibling the entry names, sorted;
- `workflow=<job.workflow_sha>`; `workflow=self` when the workflow repository
  is the repository under test (this repository's own `ci.yml`), whose `tree`
  also covers its CI code: `.github/workflows/pr.yml`, `.github/actions` and
  `scripts/ci`;
- `date=<UTC yyyy-mm-dd>` for the scan, whose findings follow the
  vulnerability feed.

The record of a key is an artifact named `ci-check.<name>.<first 40 hex of the
key's sha256>` holding the key, kept 30 days.

`node reuse.mjs plan --matrix <parser output> --repo <owner/name>` runs in
`plan`. It resolves each sibling's commit as checkout-sibling does
(`resolve.sh`: the branch of the run's name, else the lock's commit, else the
default branch's tip read at that moment) and lists
the artifacts of each record name, newest first. A record counts when it is
not expired; its run is of this repository and not a fork's, is not this run,
ran `.github/workflows/ci.yml` on `pull_request` or `schedule`, and names
`pr.yml` at this commit in its `referenced_workflows` (at any commit, for a
self run); its job `ci / check
(<name>)` (`ci / scan` for the scan) concluded success; and the inputs at the
run's head commit, fetched by sha when the checkout lacks it, equal ours. Any
run of the repository can upload an artifact of any name, so the record alone
proves nothing. A counted record drops the entry, prints `reused <name> from
<url>` and writes it to the job summary. The outputs are `matrix` (the entries
left), `run` (`false` when none is left), `bundles` (the bundle siblings of the
entries left) and `scan-reused`. A `schedule` run looks nothing up and runs
every entry. A GitHub API or git error fails the step: a failed lookup is
never read as "no record".

`node reuse.mjs record --entry <entry>` runs in `check` before any code of the
caller, and `record --scan <scan settings>` in `scan` after the scan action. It
computes the key from the checkouts, the caller's and each sibling's beside
it, and writes it to a file. On a pull request it sets `record` only when the
merge commit's inputs equal those of the pull request head (`HEAD^2`), the
commit a later lookup compares; other events always record. Once the check
or the scan passed, an `upload-artifact` step uploads the file under the
record name; a `run:` step holds no runtime token, so only that step uploads.

A pull request whose base moved runs again only the checks whose inputs the
base change touched. A caller's `ci.yml` runs on `pull_request` and
`schedule` only: a merge runs no checks on the default branch, and the daily
run checks its tip.

`.github/checks.yml`, `ci/run` and `.github/catenahq.lock` are in every key
and are reviewed as code: checks.yml decides what each key covers, so a
change that narrows a check's inputs lets the next runs reuse a record across
a change to a file the check reads but no longer names.

`scripts/ci/reuse.test.mjs` drives the script over
scratch repositories with a `gh` stub on `PATH` and a `git` stub that answers
`ls-remote` and runs git for the rest.

### Private siblings

A check reads a private sibling without holding a token. Its checks.yml names
the sibling with `token: CATENA_EE_READ_TOKEN`, and the caller passes the
secret:

```yaml
jobs:
  ci:
    uses: catenahq/contracts/.github/workflows/pr.yml@main
    secrets:
      CATENA_EE_READ_TOKEN: ${{ secrets.CATENA_EE_READ_TOKEN }}
```

`plan` is the one job that receives the secret, and it runs none of the
caller's code. For each such sibling an entry left after reuse names, it checks
the sibling out through checkout-sibling with the token (`fetch-depth: 0`), writes `git bundle create <repo>.bundle HEAD`, and uploads
the bundles as the artifact `sibling-bundles`, kept 1 day. Its output
`bundle-shas` maps each bundled sibling to its commit
(`{"catena-admin":"<sha>"}`). Reuse reads the siblings' branches with the same
token. A check that names a bundle sibling downloads the artifact, runs
`git clone --no-checkout` of the sibling's bundle into `ws/<repo>`, and checks
the recorded commit out detached.

`plan` fails when a check names a bundle sibling and the caller passes no
secret, or the caller is a public repository: anyone who can read a public
repository can download its artifacts.

### Scan

`scan` and `scan-daily` check contracts out under `.catena-ci/` at
`job.workflow_sha` and run `.github/actions/scan` with the plan's `scan`
output. The action:

- checks the caller out under `ws/<repo>` with its whole history, and each
  sibling of `scan.siblings` through checkout-sibling;
- builds scanctl with `.github/actions/scanctl` at the commit of the
  `catenahq/scanctl` line of this repository's `.github/catenahq.lock`, read
  from `.catena-ci/`; in catenahq/scanctl it builds the caller's own checkout;
- sets up uv 0.13.9 for the Python scanners, and Go when `scan.tools` names it;
- with `own-images`, runs `bash ci/run image` in `ws/<repo>` on a scheduled
  run, or when `git diff --name-only HEAD^1 HEAD -- <image-inputs>` is not
  empty; GitHub's cache service is exposed for that build, and later steps
  blank its token;
- runs `scanctl run --profile <profile> --baseline .scanctl/baseline.sarif
  --dismiss-baseline --upload-dir scanctl-sarif`, with `--own-image <ref>` for
  each own image it built; the directory holds the SARIF split into files of
  at most 20 runs;
- uploads every file of the split set to code scanning on a public repository,
  one `code-scanning/sarifs` request per file, so no submission holds more than
  20 runs; the SARIF (whole and split) and SBOM as the artifact `scanctl-results`, and
  on a pull request writes the summary into one comment it updates in place.

`scan` grants `contents: read`, `security-events: write` and
`pull-requests: write`. `scan-daily` adds `issues: write`. When the caller
passes the secrets `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN`, its image pulls
log in to Docker Hub; without them they pull anonymously and the log says so.
`scan-daily` runs on `schedule`, which runs the default branch's code; `scan`
pulls anonymously. A failed `scan-daily` opens an issue labelled `scan`, or
comments on the open one.
No scan job receives `CATENA_EE_READ_TOKEN`.

## App-tests workflow

`.github/workflows/app-tests.yml` is the reusable workflow a repository of
apps calls to prove its apps on the Catena code that runs them, with no Catena
server. The caller's workflow holds the triggers and grants the permissions:

```yaml
jobs:
  app-tests:
    uses: catenahq/contracts/.github/workflows/app-tests.yml@main
    permissions:
      contents: read
      actions: read
    with:
      runs-on: catena-ci           # default ubuntu-26.04
      ids: '["gatus", "erpnext"]'  # a JSON array of blueprints/<id> folder names; [] for no app
      sha: <40-hex commit>         # the commit tested; it gets the status app-tests
      ref: <branch>                # the branch the commit is on
      attempt: 1                   # default 1; the retry event carries the next one
      prior: ''                    # default empty; the retry event carries it
      carry: ''                    # default empty; a run of the caller that passed the same change
      post-status: true            # default true; false posts no commit status
    secrets:
      DOCKERHUB_USERNAME: ${{ secrets.DOCKERHUB_USERNAME }}   # optional
      DOCKERHUB_TOKEN: ${{ secrets.DOCKERHUB_TOKEN }}         # optional
      RENOVATE_APP_CLIENT_ID: ${{ secrets.RENOVATE_APP_CLIENT_ID }}
      RENOVATE_APP_PRIVATE_KEY: ${{ secrets.RENOVATE_APP_PRIVATE_KEY }}
```

One job per id, `app-tests (<id>)`, on the `runs-on` label, with a 90-minute
limit and `contents: read`, unless `carry` is set or `ids` is empty:

- checks the caller out at `sha` with its tags under `ws/apps`, contracts at
  `job.workflow_sha` under `.catena-ci/`, and catena-ce's default branch under
  `ws/catena-ce` (checkout-sibling with `tip`);
- resolves the newest Catena release, the highest `vX.Y.Z` tag of
  `ghcr.io/catenahq/catena-admin`, to its digest with catena-ce
  `ansible/helpers/fetch_release.py --resolve-only`, and fails when the app's
  `requires_catena` (its compose block `x-catena`) is above it
  (`scripts/ci/app-tests-release.mjs`);
- unpacks that image's payload and catena-ce tree with the same fetcher,
  installs the payload with its own `install-ee-payload.sh --stage` then
  `--flip`, and copies the catena-ce tree to `/usr/local/share/catena-ce`;
- makes a uv environment with jinja2, MarkupSafe and PyYAML at the versions of
  catena-ce `ansible/uv.lock`, for Keycloak's render script;
- logs root in to Docker Hub when the caller passes both secrets, else pulls
  anonymously;
- runs `docker swarm init`, reads `api.github.com/meta` with the job's token
  into a file, then runs `sudo catena-app-test run --app <id> --repository
  ws/apps --result <dir> --image <release@digest> --python <the environment's
  python> --github-meta <that file>`, so the harness takes GitHub's web ranges
  from the file and never holds the token;
- writes the app's `summary.md` to the job summary and uploads `<id>/result.json`,
  `<id>/summary.md` and `<id>/run.log` (the command's log) as the artifact
  `app-tests-<id>`, kept 7 days.

The job passes on exit code 0 only. 1 is a failed leg, 2 bad input, 3 no
verdict (the host failed, not the app) and 4 a runner whose setup is wrong for
the app; each fails the job, so no verdict never reads as a pass. A job that
fails with no `result.json` (the release check refused the app, the harness
wrote none, a step before it failed) uploads one that holds only the exit code
and the reason: 2 when the app cannot run, else 3.

Then one job, `verdict`, with `contents: read` and `actions: read`, which runs
no code of the caller:

- downloads the artifacts and runs `app_tests/combine.py` over them with the
  ids, `attempt`, `prior` and the ids whose job was cancelled, read from the
  run's jobs. The verdict, first match wins: a failing app, in this attempt or
  in `prior`, is `failure`; a setup fault or a cancelled job is `error`; apps
  with no result are `pending` and sent again, and `error` at the third
  attempt; else `success`; an empty `ids` is `success`, "no app in scope". Its
  summary goes to the job summary. With `carry` it reads no artifact: `carry`
  must be a run of the caller's repository, for exactly one id at attempt 1.
  The verdict is `success`, its description names the carried run (`passed 1
  app(s): <id> (the same change as run <n>)`), and every link below is the
  carried run's. A failure is never carried;
- posts the verdict as the commit status `app-tests` on `sha`, with the run as
  its link, unless `post-status` is false; a verdict job that fails before the
  verdict posts `error`. "no app in scope" never replaces an `app-tests`
  verdict the commit already has;
- on the default branch, opens or updates the issue `app-tests failing:
  <id>` (label `app:<id>`) of each failing app with its failed legs and the
  tail of their detail, and closes the open issue of each app that passed
  (`app_tests/report_failure.py`);
- sends the event `app-test` to the caller with `client_payload` `{sha, ref,
  ids, attempt, prior, post_status}` (`ids` a JSON array, `attempt` the next
  one, `prior` every verdict so far as `a:pass,b:fail`, `post_status` the
  string `true` or `false`) for the apps with no result, up to
  the third attempt. On the default branch an app whose `blueprints/<id>` has
  a commit after `sha` is dropped: a later run tests that commit;
- on the default branch, sends the event `app-passed` with `client_payload`
  `{sha, apps, run}` (`apps` comma-separated, `run` the run's link) for the
  apps that passed, for the caller to tag;
- fails on `failure` and `error`.

Each call is made with a token of the caller's GitHub App
(`RENOVATE_APP_CLIENT_ID`), minted in the step before it for the caller's
repository with the one permission the call needs: statuses, issues or
contents. The caller grants the run's own token reads only.

`app_tests/` holds the Python of the verdict job, on the standard library
alone; `pyproject.toml` and `uv.lock` make its uv project, run with `uv run
--locked`. `tests/` holds its unit tests, which `bash ci/run test` runs.
`scripts/ci/app-tests-release.test.mjs` runs the release check over compose
blocks with a floor below, at and above the release, none, and one that is not
`X.Y.Z`.

### App checks and tags

With `apps: true`, `pr.yml` calls `.github/workflows/app-ci.yml`, then
`app-tests.yml` on the pull request head with the ids app-ci scoped and its
`carry`. The catalog tools (`build/*.py`) come from the caller's tree when it
is the catalog, else from catena-templates as checkout-sibling resolves it (the
commit of the caller's lock). `app-ci` runs:

- `make and app checker`: catena-applint over `blueprints/`, and
  `docker stack config` over each stack file;
- `scope`: a pull request changes at most one app;
- `changed apps`: the ids the change touches and still has;
- `app (<id>)`: the app checker of the release the app requires, and, when the
  change touches the runtime, its images, provenance, scanctl (at the commit of
  this repository's lock) and ClamAV;
- `carried verdict`: for one app, the run that already passed the same change
  (`app_tests/carry.py`), read with a token of the caller's GitHub App.

`app-tag.yml` tags the apps a push to the default branch passed. The caller
calls it from its own push trigger:

```yaml
on:
  push:
    branches: [main]
permissions: {}
jobs:
  tag:
    uses: catenahq/contracts/.github/workflows/app-tag.yml@main
    permissions:
      contents: read
      actions: read
    with:
      catalog: false
    secrets:
      RENOVATE_APP_CLIENT_ID: ${{ secrets.RENOVATE_APP_CLIENT_ID }}
      RENOVATE_APP_PRIVATE_KEY: ${{ secrets.RENOVATE_APP_PRIVATE_KEY }}
```

It reads each pushed commit's apps from the `app-tests` status of the head of
the pull request merged as that commit (`app_tests/passed.py`), writes their
tags, and opens or updates each tagged app's sizing pull request. It runs no
app again.

`.github/actions/scanctl` builds scanctl into `$RUNNER_TEMP/bin/scanctl` with
`go build`: `sha` checks catenahq/scanctl out under `.scanctl-src`, `self:
'true'` builds `ws/scanctl`. Go comes from the go.mod of the tree it builds.

## App update workflow

`.github/workflows/apps-renovate.yml` is the reusable workflow that runs self-hosted Renovate
for an app repository (catena-templates, ops-templates). The caller holds the triggers and
the permissions, and names contracts at `@main` or at a commit like `pr.yml`:

```yaml
name: apps-renovate
on:
  schedule:
    - cron: '23 */6 * * *'
  workflow_dispatch:
permissions: {}
jobs:
  renovate:
    uses: catenahq/contracts/.github/workflows/apps-renovate.yml@main
    with: {runs-on: ubuntu-26.04}
    secrets:
      RENOVATE_APP_CLIENT_ID: ${{ secrets.RENOVATE_APP_CLIENT_ID }}
      RENOVATE_APP_PRIVATE_KEY: ${{ secrets.RENOVATE_APP_PRIVATE_KEY }}
      DOCKER_USERNAME: ${{ secrets.DOCKER_USERNAME }}
      DOCKER_PASSWORD: ${{ secrets.DOCKER_PASSWORD }}
```

The input `runs-on` (default `ubuntu-26.04`) is the runner label: a private repository passes
its own. The input `allowed-commands` is the JSON array of regular expressions Renovate may
run as `postUpgradeTasks`; its default is `uv run --locked build/render.py` and
`uv run --locked build/renovate_rules.py`, the catena-templates render. The secrets
`RENOVATE_APP_CLIENT_ID` and `RENOVATE_APP_PRIVATE_KEY` mint the GitHub App token that pushes
branches and opens pull requests, scoped to the caller's repository; `DOCKER_USERNAME` and
`DOCKER_PASSWORD` are optional and log Renovate in to Docker Hub for the tag lists. One run
per caller repository at a time; a queued run waits and a running one is never cancelled.

The caller's `renovate.json` extends the preset `renovate/apps.json`
(`github>catenahq/contracts//renovate/apps`) and names its own `postUpgradeTasks`, with
`installTools` for the tools the commands need. The preset reads each
`blueprints/*/services.yml` with the docker-compose manager, ignores the generated
`blueprints/*/docker-compose.yml`, sets no release age, merges nothing, opens a pull request
per major version, and allows 10 new pull requests an hour and 40 open at once. The branch of
an app is the group its generated rules name (`groupName` is the app id).

## CODEOWNERS

`.github/CODEOWNERS` requests the owner's review of the paths that decide what
CI runs. No review is required.
Every repository covers `.github/**` and `ci/**`; the list per
repository adds:

| Repository | Also covers |
| --- | --- |
| contracts | `.github/actions/**`, `scripts/**`, `.github/catenahq.lock` |
| catena-templates | `build/**`, `lib/**`, `.github/catenahq.lock` |
| every other repository | `.github/catenahq.lock` where it has one |

## Secrets

PR jobs hold no secret that publishes. Publish and tag jobs read theirs from
GitHub environments limited to `main`, `release` and tags; PR scans pull
anonymously through the registry mirror; the private-sibling read token is held
only by the fetch job of `pr.yml`, which runs no pull request code and hands a
bundle on; website PR builds run without the Polar token. `gh api
repos/catenahq/<repo>/environments` lists each environment with its branch
rule.

## How to change a contract

1. Update the artifact (e.g. `pricing/tiers.json`) and run this repo's
   gates: `npm test`, `npm run check:unicode`, `npm run check:prose`.
   A change to `core-app-names.json` moves the consumers' app-name debt:
   run their `check-core-app-names.mjs --update` after it, then add by
   hand each new name an accepted file holds.
2. Run each consumer's own gates against the change: they read this
   checkout, so the change reaches them on their next build.
3. Put a change that consumers must follow on a branch of the same name
   in each repo. CI checks each sibling out at the consumer's branch, so
   the change and its consumer migrations are tested together and land
   together.

## What does NOT live here

- App-specific copy or layout. Per-app strings stay in each app's
  own `src/i18n/`.
- Secrets, env vars, deployment configuration. Those live in
  catenahq/ops.
- Stripe / Keycloak / Cloudflare API keys. Same as above.
- Backlog, runbooks, or any prose that is documentation rather
  than data.

## LICENSE

CC BY-SA 4.0 -- see [LICENSE](LICENSE). This repo is public: the legal
texts, pricing metadata and brand tokens rendered on catena.run are
verifiable here at their exact accepted versions (see `legal/msa.json`
for the commit-SHA pin).
