# catenahq/contracts -- shared contracts for catena repos

This repo holds versioned contracts that more than one catena repo
depends on. See README.md for the layout + consumer model.

## Edit rules

- Consumers read this repo as a sibling checkout at their own branch, so
  a change reaches every consumer on its next build: run the consumers'
  gates before committing (README.md, "How to change a contract").
- Do not add app-specific copy, operator-only config, or anything
  with an unstable shape. Promote to a contract only once the same
  fact lives in two or more repos.
- JSON files MUST parse cleanly + match their documented shape.
  `scripts/validate-json.mjs` checks every JSON file; this repo's CI runs it
  in the check `test` (`bash ci/run test`).
- Bilingual content: every key with a string value carries `{en, fr}`
  side by side. No EN-only or FR-only contracts.
- No emojis or em-dashes in any artifact. Plain hyphens + straight
  quotes only.
- Legal and privacy text states the custody list: the operator holds the client's
  contact information and helpdesk tickets, nothing else.
- No edition price is written in a file: prices live on the Polar products
  (`pricing/README.md`). A pricing or legal edit names the three editions:
  Community, Catena Pro, Catena Business.

## Workspace hygiene gates (this repo owns them)

Every catena repo runs these, and they exist ONLY here. A consumer holds
no copy: its CI checks this repo out alongside it and runs the script
from there.

    node ../contracts/scripts/check-unicode.mjs     # unicode + banned words
    node ../contracts/scripts/check-prose.mjs       # comment prose
    node ../contracts/scripts/check-repo-rules.mjs  # repo rules (env files, .agent/ files, aidevops runtime state, branch names)
    node ../contracts/scripts/check-core-app-names.mjs [--exclude <path>]... <root>...  # no app names in core code

The node scripts take the CURRENT DIRECTORY as their scope, because they
enumerate with `git ls-files`. That is how the ops sales job scopes
itself to one subtree by running from it.

CI checks this repo out with `.github/actions/checkout-sibling`, which
every workflow uses for every cross-repo checkout: no workflow resolves
a sibling's branch on its own. A `uses:` line is read before expressions
are evaluated, so first-party actions and reusable workflows are named
`@main`, except `pr.yml`, which a caller pins by commit; that is the only
branch name a workflow holds outside its `on:` triggers and run conditions,
unless it is a release channel listed in `BRANCH_ALLOW`
(`scripts/check-repo-rules.mjs`).

| Path | What it is |
| --- | --- |
| `scripts/check-unicode.mjs` | No em dashes, smart quotes or decorative Unicode, in any tracked file outside a `vendor/` folder (third-party copies). Plus the banned-word scan. |
| `scripts/check-prose.mjs` | Runs Vale over code comments, skipping `vendor/` folders. Batches, because Vale leaks a tree-sitter query per file and dies on a large tree. |
| `scripts/check-repo-rules.mjs` | Rules every repo keeps: the root `.gitignore` carries the env-file rule and no real env file is tracked; no `.agent` path is tracked, on any branch its CI runs on, and none of the aidevops runtime state `.agents/loop-state/`, `.agents/tmp/`, `.agents/memory/` and `.agents/.full-loop-cleanup-deferred`; no workflow or script names a branch where something is checked out, installed or compared, and no catenahq link names one. |
| `scripts/check-core-app-names.mjs` | Counts the app names of `core-app-names.json` (whole words, any case) per file under the roots it is given, and compares with the consumer's `core-app-names-debt.json` (path -> count). A rise or a new path fails; a fall fails until `--update` lowers the debt. `--update` refuses a rise. The consumer's `core-app-names-exceptions.json` lists accepted uses (path -> names, reason); a stale entry fails and `--update` drops it, but never adds one. A `bench:` gate pointer is not counted. A root of `.` scans the repository; `--exclude <path>` drops a prefix. |
| `core-app-names.json` | `apps`: the names the gate finds. `structural`: the services core may name; no name is in both. |
| `.github/actions/checkout-sibling/` | Checks out a sibling repo. The sibling's branch of the run's branch name (not a bot's, not the run's own default branch), else the commit the consumer's `.github/catenahq.lock` pins, else (no lock file) the sibling's default branch; a lock with no line for the sibling or a malformed line fails; `tip: 'true'` takes the default branch and ignores the same-named branch and the lock. The `ref` output is the branch or the commit. `resolve.sh` picks the ref and `reuse.mjs` calls it (README.md, "How consumers depend on it"). |
| `.github/actions/new-failures-only/` | Runs a gate command: with no base commit it keeps the absolute gate; with one (the `base` input, else a pull request's merge commit first parent, else the event's base) it fails only on failure lines that commit lacks (README.md, "Changes fail only on new failures"). |
| `.github/actions/image-pin-pr/` | Moves the pin of an app's own image to a version in the named files of a templates repository, pushes the branch `image-pin/<app>`, and opens the pull request or updates the open one; a repository that already pins the version gets none. |
| `.github/workflows/pr.yml` | The shared PR workflow a caller's `ci.yml` calls: `plan` turns the caller's `.github/checks.yml` into a matrix and the scan settings, drops each entry and the scan that an earlier run passed with the same key, and bundles each private sibling with `CATENA_EE_READ_TOKEN`, the only job that receives it; `check (<name>)` clones those bundles and runs `bash ci/run <name>` or the contracts gates, then uploads its reuse record, restores the Go caches of a `go-cache` entry and saves them on a `schedule` run only, `scan` and `scan-daily` run scanctl, `gate` is the required status. It loads its own code at `job.workflow_sha`, never `@main` or a `./` path into the caller (README.md, "Shared PR workflow"). |
| `.github/workflows/app-tests.yml` | The reusable app-tests workflow a repository of apps calls with `ids`, `sha`, `ref` and `runs-on`: one job per app installs the newest Catena release's payload on its runner and runs `catena-app-test`, then uploads the artifact `app-tests-<id>`; exit code 0 alone passes. A `carry` runs no app job and takes the carried run's pass (a failure is never carried); `post-status` false posts no status. `verdict` combines the artifacts, posts the status `app-tests`, writes the app issues and sends the events `app-test` and `app-passed`, each with a GitHub App token of one permission, and runs no code of the caller (README.md, "App-tests workflow"). |
| `scripts/ci/app-tests-release.mjs` | The release check of `app-tests.yml`: the newest release is at or above the app's `requires_catena`. |
| `app_tests/` | The Python of the `verdict` job, standard library only: `combine.py` makes one verdict out of the apps' results or a carried pass, `report_failure.py` opens, updates and closes the app issues. Its unit tests are in `tests/`; `pyproject.toml` and `uv.lock` make the uv project it runs in. |
| `.github/workflows/apps-renovate.yml` | The reusable workflow that runs self-hosted Renovate for an app repository, with the caller's GitHub App token, Docker Hub credentials and the post-upgrade commands it allows (README.md, "App update workflow"). |
| `renovate/apps.json` | The Renovate preset an app repository extends: the docker-compose manager on each `services.yml`, the generated compose ignored, no release age, no automerge. |
| `.github/actions/scan/` | The steps of the `scan` and `scan-daily` jobs: the caller and its scan siblings, scanctl, the own-image build when an image input changed or on a schedule, `scanctl run`, the SARIF upload, the artifact and the pull request comment (README.md, "Scan"). |
| `.github/actions/scanctl/` | Builds scanctl with `go build` at a commit, or from `ws/scanctl` in catenahq/scanctl. |
| `.github/catenahq.lock` | The scanctl commit the scan builds, `catenahq/scanctl <sha> # main`. |
| `scripts/ci/checks-matrix.mjs` | The parser `plan` runs with the caller's `--repo` and `--runner`: the matrix and the scan settings. A key it does not know fails, named; a sibling with a `token` is a `bundle`, the token is `CATENA_EE_READ_TOKEN` and no other secret, and a scan sibling takes none. With `--repo contracts` the gates run from the caller's own tree. npm `yaml` is locked in `scripts/ci/package-lock.json`; a sibling or tool `pr.yml` gains is added to both, and a sibling to the scan action too. |
| `scripts/ci/reuse.mjs` | Per-check reuse in `pr.yml`: `plan` keys each entry and the scan on its inputs at the merge commit, its siblings' commits, `pr.yml`'s commit and, for the scan, the date, and drops those a passing run of the same key recorded; `record` computes the key in `check` and `scan` for the upload after a pass. A failed lookup fails the step (README.md, "Per-check reuse"). |
| `scripts/sync-brand-assets.mjs` | Copies the logo into the consuming site's `public/favicon.svg`. Each site's `postinstall`. |
| `scripts/lib/yaml-comments.mjs` | Reduces a YAML file to a comment skeleton so Vale can read it. Vale ships no YAML grammar. |
| `scripts/lib/shell-comments.mjs` | The same for shell, suppressing heredocs and the shebang. |
| `vale/Catena/*.yml` | The rules. Comments only: prose files record history on purpose. |
| `.vale-version` | The pinned binary. `check-prose.mjs` refuses to run against a different one, because the grammars decide which comments are visible. |
| `banned-words.json` | Tokens and stem flags, RENDERED from `ops/automation/audit/banned-words.yml` by a generator in ops. Do not hand-edit. |

Editing rules: change `vale/Catena/`, re-run the gate in a consumer to
see the blast radius, and expect debt files to move. **Never use a Vale
`raw` key.** It replaces a rule's `tokens` list, and its own entries
concatenate rather than alternate, so a multi-entry `raw` rule matches
nothing and reports nothing.

Each consumer owns four files and nothing else: `banned-words-debt.txt`
and `prose-debt.txt`, one `path -- reason` per line, and
`core-app-names-debt.json` and `core-app-names-exceptions.json` for the
app-name gate (only repos that run it). The exceptions file holds the
accepted uses and their reasons. A listed file that is already clean FAILS
the gate, so a drained entry has to be deleted.

Each script looks for its files in `.ci/`, then `.github/`, then the top of
the scan scope, and takes the first that exists. Consumer repos keep them
under `.github/`; a scope that is a subtree rather than a repo, such as
`ops/internal_docs/sales`, keeps them at its top.

`banned-words.json` carries tokens and stem flags only. This repo is
public, and the manifest's replacement prose is operator-facing: it names
on-box paths and states what protects the panel binary. Keep it out.

A rule change re-seeds every consumer's `prose-debt.txt`: regenerate it
from a fresh `check-prose.mjs --all` run rather than editing it by hand.
A rule whose count will not fall is describing the language, not a
defect.

## The standard the comment gate stands for

A comment describes the code as it stands. What the code did before, and
why that changed, belongs in the commit message. The rules match tokens,
so they find the tense and miss the subject: a comment can pass them and
still document a system that is gone.

- Restate a design's reasoning as the rule the code holds now. Deleting
  a comment because it is phrased as a story loses the reasoning.
- Do not launder the chronology into a counterfactual. "X rather than
  Y" and "doing Y would cause Z" pass the rules and keep the ghost: the
  reader still has to reconstruct an absent design. The test is whether
  the comment stands alone for someone who never saw the old shape.
- A "would" aimed at an edit the reader might make (re-adding a probe,
  reversing a merge order) is fine.
- Keep the evidence: the error string or failure a guard exists for is
  what makes it trustworthy. Test docstrings state the invariant guarded,
  with the regression as evidence.
- Delete prose about a thing that does not exist; do not rewrite it to
  say the thing is absent. Search a file for the names of retired systems
  when working in it, since the rules do not see them.

About a third of findings are the rule catching another sense of the same
words. Debt these with the reason rather than rewriting them:

- "used to" meaning "in order to" in the active voice;
- runtime state ("fails if the live findings no longer match");
- live data, such as a date identifying rows in a database;
- upstream version facts ("the Synapse default from 1.0 onward").

## Add a new contract directory

Checklist before merging:

1. Two or more consumers genuinely need the same shape today.
2. README at `<dir>/README.md` describes: purpose, schema, consumers,
   how to bump.
3. Schema file or `.d.ts` carries the type contract.
4. Top-level README.md table gets a new row.
5. Initial values + at least one consumer wired up in the same PR
   (proves the contract is actually consumed).

## Security invariants (machine-enforced -- do not weaken silently)

- This repo is PUBLIC and canonical for legal/pricing/brand: no
  secrets, no operator config, no client data, ever (gitleaks scans
  the whole history on every change).
- Legal text changes only together with its pin in `legal/msa.json`:
  the pinned version is what clients accepted.
