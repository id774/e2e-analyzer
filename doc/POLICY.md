# Policy: implementation and maintenance rules

This document defines the repository-wide implementation and maintenance rules
for `e2e-audit`.

The policy is intentionally organized in three layers.

- Section 0 states the governing principle that constrains every later rule.
- Section 1 states general policy that remains meaningful independently of this
  repository's product, domain, language, framework, cloud, and layout.
- Section 2 specializes those principles for `e2e-audit`.

Sections 0 and 1 are repository-independent policy principles. They are not a
template whose wording overrides repository-specific requirements. Section 2
contains the rules that follow from this repository's actual purpose,
requirements, architecture, operating model, compatibility commitments, and
release model.

This document stands on its own. It is the whole implementation policy of this
repository, and no rule here is completed by a document kept somewhere else. A
subject it does not cover is a gap in this document, to be filled here rather
than looked up elsewhere.

Where a rule is common across repositories, the rule is stated here. Where a
rule exists because of this repository, that specialization is stated in
Section 2.

## 0. Governing Principle

**Simplicity is robustness.**

This is the governing principle for every rule below. It does not authorize
dropping required behavior, compatibility, security, safety, documentation, or
validation. It requires satisfying those requirements with no more complexity
than the actual problem justifies.

Complexity is itself a source of failure, compatibility risk, operational risk,
security risk, and maintenance cost. Do not add a branch, state variable,
helper, abstraction, dependency, network boundary, retry, fallback, validation,
configuration state, or framework unless the specification requires it or it
addresses a realistic failure mode with meaningful consequence.

Do not re-check a condition already guaranteed by a preceding successful
operation or an established invariant. Do not create a layer merely to resemble
a possible future architecture.

When two designs satisfy the same requirements, choose the one with less
control flow, less state, fewer dependencies, fewer side effects, fewer moving
parts, and fewer operational assumptions. Simplicity is judged by the number of
necessary concepts and behaviors, not by line count alone.

**Write in natural English.**

All English text must follow standard English grammar, usage, and idiom.
Write clear, natural sentences that readers can understand without relying
on conventions or shorthand specific to programmers. Use technical terms
where necessary, but avoid unnatural phrasing, unnecessary metaphors,
personification, and excessive abbreviation.

Do not use semicolons in prose. Use separate sentences or restructure the
sentence instead. Semicolons are permitted only when required by programming
language syntax, machine-readable formats, or other unavoidable requirements,
such as preserving a verbatim quotation. Stylistic preference alone does not
justify their use.

This principle applies to all English text, including source code comments,
docstrings, help text, diagnostic messages, log messages, documentation,
commit messages, pull request titles and descriptions, and version histories.

## 1. General Policy

### 1.1 Purpose and Scope

This section defines implementation and maintenance rules that remain meaningful
independently of a particular product, domain, language, platform, release
model, or repository layout.

The rules apply when the stated scope of a change reaches the behavior or
structure they govern. They do not, by themselves, authorize revisiting
unrelated existing content.

A repository's concrete purpose, architecture, compatibility commitments,
domain contracts, runtime topology, release model, and other repository-specific
requirements belong in its repository-specific policy or another authoritative
document.

### 1.2 Decision Priorities and Maintainer Judgment

Where more than one choice satisfies the stated purpose, judge the alternatives
in this order:

1. Preserve the stated scope and the intended, valid observable behavior that
   the change was not asked to alter.
2. Preserve security, safety, and privacy: do not destroy, overwrite, expose,
   publish, or broaden access to anything the change was not asked to touch.
3. Preserve the applicable specification and source-of-truth boundaries.
4. Prefer the simpler implementation with fewer dependencies, moving parts,
   side effects, states, and operational assumptions.

Where the applicable specifications and local documentation leave more than one
valid choice, an explicit maintainer decision settles that choice. A generic
best practice, a convention from another repository, a newer technique, or an
automated tool's preference does not override that decision.

### 1.3 Wording Strength

Use `must`, `always`, and `never` only for invariants that admit no reasonable
exception. Express preferences and situational decisions with `prefer`,
`should`, or other qualified wording.

Do not apply a rule literally where doing so would defeat the repository's
stated purpose, intended behavior, compatibility, safety, or approved change
scope.

Where the applicable specifications and policy leave a legitimate choice
open, an explicit maintainer decision governs that choice. General
conventions do not override it.

Where a lower-level wording and a higher-level policy purpose conflict, follow
the higher-level purpose and correct the lower-level wording.

This is not a formal MUST/SHOULD/MAY taxonomy.

### 1.4 Change Discipline and Observable Behavior

A change touches only what its stated purpose requires. Unrelated refactoring,
reformatting, modernization, cleanup, renaming, dependency work, feature work,
or documentation rewriting does not ride along with it, even when it would be a
reasonable change on its own.

Documentation work, policy work, review, diagnostics, cleanup, or another
task whose stated scope does not include an implementation change must not
expand into one merely because an improvement opportunity is discovered.

Before changing established behavior, weigh the probability and impact of the
failure being prevented against the added complexity, new failure modes,
compatibility risk, operational cost, maintenance cost, and rollback cost.

A safety-motivated change is not automatically justified by Safety having
priority over Efficiency. Added complexity can itself create new failure
modes, compatibility risk, operational risk, and maintenance cost. Evaluate
the proposed change as a whole.

Behavior that has operated reliably over time is evidence and has value of
its own. Do not refactor established infrastructure merely because another
design appears cleaner, more modern, or more defensive.

An implementation change is made only when that change has been explicitly
chosen as part of the work being performed. Before deployment, validate it in
the supported and representative environments affected by the change. A
successful check in one convenient environment is not sufficient evidence for
a change whose compatibility risk extends to other supported environments.

When the task does not require a behavior change, preserve the intended and
valid existing observable behavior of the affected content. That includes, as
applicable, control flow, processing order, continuation after failure, side
effects, output, exit status, options, defaults, configuration semantics,
persistent state, API behavior, file layout, generated results, and deployment
behavior.

A clear defect is not protected merely because current code exhibits it.
Correct it when correcting that defect is part of the stated purpose. Finding a
defect while doing unrelated work does not by itself add its correction to the
current scope.

When an authorized implementation change alters behavior or an interface that
the repository documents, update the directly affected documentation or
specification in the same coherent change. That requirement does not authorize
unrelated documentation cleanup.

The implementation is the primary evidence of what currently happens. It is
not, by itself, proof that the current behavior is the intended specification.

When implementation and documentation disagree, compare the implementation,
documented interface, component header, history, existing design, and
maintenance intent. If the implementation contains a regression, do not adopt
that regression as the specification merely because it is present in the
current code.

Changing documentation does not silently change executable behavior. If a
document and implementation disagree, determine which side is wrong from the
applicable source of truth and change only the side included in the approved
purpose.

### 1.5 Repository-Wide and Local Rules

Repository-wide policy is the floor. A rule that applies only to one component,
language, platform, tool, directory, generated project, or other narrower scope
is kept with that scope when doing so makes the rule easier to find and less
likely to be misapplied.

A local rule may narrow what is permitted in its scope. It does not relax a
repository-wide security, privacy, attribution, licensing, safety, or
change-discipline rule.

Do not impose one implementation style mechanically across different languages,
platforms, components, or tools. Apply the native convention and the local
contract unless doing so conflicts with a repository-wide invariant.

### 1.6 Dependencies and Optional Capabilities

Minimize dependencies when doing so does not compromise the stated purpose or
make the implementation unreasonable. Dependency reduction is a design
preference in service of simplicity, not an end in itself.

A dependency or capability is required only on an execution path that actually
needs it. Do not make an optional capability a repository-wide prerequisite
merely because one component can use it.

Detect an optional capability where its result affects behavior. Its absence
must select behavior already allowed by the applicable contract: use an
established alternative, skip an optional operation, or refuse the affected
operation. Do not invent a fallback merely to keep processing.

Do not add a check whose only purpose is to reconfirm a state already guaranteed
by an established invariant or by a preceding successful operation. Add a
separate check only when the condition can vary independently and its result
changes safe behavior, reporting, fallback, or another observable choice.

Do not add two libraries that serve the same responsibility unless a concrete
requirement needs both.

### 1.7 Environment Differences

When the question is whether a capability exists or is usable, detect that
capability rather than using an operating-system, distribution, runtime,
terminal, or environment name as a proxy.

Use an environment identity only when the identity itself determines the fact
that varies, such as a platform-specific path, file format, API, system call, or
other genuinely environment-specific contract.

Keep one logical capability decision in one place. Do not answer the same
environment question independently in several locations when one established
decision can be reused.

### 1.8 Failure, Continuation, and Reporting

Treat these as separate decisions:

- whether an operation succeeded
- whether later work may continue and
- whether anything should be reported.

A missing required dependency or input, invalid state, failed invariant, or
another condition that makes correct completion impossible or would make
continuation invalid, inconsistent, destructive, or unsafe stops the affected
logical operation.

Do not turn a required failure into a warning merely to keep processing.

Independent later work may continue only when the applicable contract permits
it and the remaining result can still be coherent and valid.

A normal no-op, guard, intentionally inapplicable path, or supported absence is
not a warning merely because no work was performed and may be silent.

Do not add output merely to narrate ordinary control-flow choices. Report a
condition when a user or operator can act on the information, when diagnosis
requires it, or when an established interface requires it.

Do not hide an actual failure merely to keep logs quiet.

### 1.9 Security and Privacy

#### 1.9.1 Secrets

No API key, password, access token, refresh token, session credential, private
key, client secret, signing material, or equivalent secret, whether live,
expired, or of unknown status, is committed to the repository.

Examples and fixtures use invented values or clearly marked placeholders.

#### 1.9.2 Private Information

No private infrastructure information, customer information, non-public
organizational information, personal information not intended for publication,
or private production payload is committed to a public repository.

Where source, documentation, configuration, fixtures, or examples need such a
value, they use an invented value or an obvious placeholder.

#### 1.9.3 Existing Content

Where a secret or private information described above is found in existing
content, preservation of historical content does not justify keeping it.

Removal of an exposed secret from the current tree does not by itself revoke or
rotate that secret. Credential response follows the relevant provider or
operational process.

### 1.10 Safety and Side Effects

Code, tooling, or automation whose purpose is inherently destructive is not
prohibited merely because it is destructive. It must, however, act only on the
scope deliberately supplied to it or established by its contract rather than
broadening the target on its own.

Where destructive behavior is intentional, make that behavior and its affected
scope evident before execution through the applicable interface or
documentation.

Do not add a side effect that the stated purpose does not require. A safer- or
more defensive-looking implementation is not an improvement if it silently
widens the files, state, network resources, credentials, or external systems the
change can affect.

### 1.11 Privilege

Use only the privilege required by the work being performed.

Do not run an entire program, installer, build, test, or operation with elevated
privilege merely because one step requires it when elevated scope can be
confined to that step.

Do not add privilege acquisition, a broader execution identity, or wider access
as a defensive convenience.

Where elevated privilege or an alternate execution identity is part of intended
behavior, make that requirement and its affected scope explicit rather than
leaving it to be discovered during execution.

### 1.12 Naming, Comments, and Language

A new directory, file, identifier, endpoint, setting, or other named thing takes
a name that identifies it accurately and stably in the way it is ordinarily
referred to.

Name a thing by what it is, not by one incidental representation, interface, or
container it happens to use.

An existing public or stable path is not renamed only to bring it into line with
a later convention. Uniformity alone does not justify breaking references.

Comments and identifiers are written in English except where non-English text
is required by the product, protocol, localization, fixture, test data, or
text-processing behavior.

A comment preserves a reason, constraint, non-obvious intent, or decision that
a later change could otherwise undo. Do not use comments merely to restate code
whose operation is already evident.

Write English explanatory prose in clear, natural sentences. Do not replace a
sentence with a label and a colon, a status prefix such as `Implement:` or
`Incompatible:`, a symbol, or an unexplained abbreviation.

Apply this to English prose in comments, docstrings, documentation, version
histories, release notes, commit messages, and pull request descriptions.

This rule does not alter the established forms of headings, list labels,
tables, code, configuration syntax, machine-readable fields, literal
interface strings, or non-English content required by the repository's
purpose.

Wrap ordinary prose at approximately 80 columns where practical. Preserve
the logical structure of paragraphs, lists, and other document elements.
Do not break URLs, code, tables, identifiers, or other elements whose
structure requires a longer line.

Shared boilerplate must retain its common wording, line breaks, blank lines,
and formatting. Do not reformat it independently in individual repositories.
Its established common form takes precedence over the ordinary line-wrapping
guideline.

Do not rewrite historical entries or unrelated text merely to align their
style.

### 1.13 Documentation

#### 1.13.1 Repository README

The root README is the repository entry point. It describes the repository's
purpose, the shortest supported path to use it, its high-level structure, and
the authoritative documents a user, contributor, or operator needs to find.

It does not duplicate detailed specifications whose source of truth is
elsewhere.

#### 1.13.2 Local Documentation

Behavior, interfaces, constraints, setup, or operating information that applies
only to one component, directory, tool, or other local scope is documented at
the narrowest stable location where a reader working in that scope will find it.

#### 1.13.3 Local Constraints

A local constraint may narrow what is permitted within its scope, but it does
not relax a repository-wide rule. Keep a local constraint with the scope that
owns it rather than duplicating it throughout unrelated documentation.

#### 1.13.4 Single Source of Truth

A concrete specification has exactly one authoritative home appropriate to the
responsibility that owns it. Other documents may link to or summarize that
specification for navigation, but they do not create a competing normative
copy.

Policy states implementation and maintenance rules. It does not duplicate
product, domain, architecture, protocol, API, or detailed behavioral
specifications whose source of truth belongs elsewhere.

#### 1.13.5 Reproducibility

User-facing instructions describe enough information for the intended reader to
perform the documented operation without repository-specific guesswork.

A quick start, tutorial, deployment guide, or operating procedure is incomplete
if a required repository-specific step exists only in source code, tribal
knowledge, a previous conversation, or an unstated assumption.

### 1.14 Pull Request Scope and History

A pull request presents the change it proposes, not the sequence of corrections
that produced it.

A pull request carries one coherent higher-level purpose, which may require
coordinated changes across several files or responsibilities.

Do not split one approved purpose mechanically by individual finding, file,
or review comment, and do not include unrelated cleanup, formatting, or
feature work.

Represent one coherent change as one commit and amend review corrections
instead of accumulating follow-up commits.

Rewriting the history of a branch under review requires an explicit
instruction from the maintainer. When such a rewrite is authorized, use
`--force-with-lease` and limit the operation to the branch under review.

Check the final branch against its base to remove abandoned intermediate
wording and work. Merge only with explicit maintainer approval.

#### 1.14.1 One Purpose to a Pull Request

- `Purpose` means the higher-level reason the pull request exists, not one
  finding, file, function, review comment, or mechanical edit.
- Several findings may belong to one purpose when they are part of the same
  cross-cutting investigation, maintenance task, defect class, migration,
  repository reorganization, or quality correction.
- Do not split a pull request mechanically by finding or file. Before splitting
  an approved work group, consider semantic coherence, shared files, merge
  conflicts, duplicated validation, branch and pull-request management cost,
  and whether the parts truly need independent review, rollback, or acceptance.
- Changes that serve different purposes are proposed separately, as a rule,
  even when they touch one file.
- An unrelated change noticed in passing is proposed separately.
- Tidying, renaming, reformatting, modernization, or cleanup that the approved
  purpose does not require is a different purpose and does not ride along.
- Work that cannot stand without the change is not a second purpose. Directly
  required documentation and an existing or explicitly approved test that
  proves the changed behavior belong to the change that requires them.
- Where separating parts would be artificial because neither part is correct or
  reviewable without the other, keep them together and state the shared
  purpose.

#### 1.14.2 One Coherent Change to One Commit

A branch contains several commits only when it genuinely contains several
independent changes and the maintainer has explicitly chosen to group those
changes in one branch. The normal rule for this repository family is one
purpose, one pull request, one commit.

#### 1.14.3 Leaving No Trace of the Correction

Read each revision against the base branch, not merely against the previous
revision, so abandoned wording, code, comments, files, and temporary work do not
remain in the final diff.

A correction withdraws what it replaces rather than leaving both versions
standing.

Resolve conflicts with the base branch without introducing an unnecessary merge
commit into the review branch.

### 1.15 Validation and Judging a Change

Validation matches what changed and proves the property the change is meant to
preserve or establish.

- A documentation-only or policy-only change is not held to unrelated runtime
  tests.
- A source change is checked with the language- or project-appropriate syntax,
  build, static, test, or runtime validation that directly exercises what
  changed.
- Do not add a test framework, harness, mock infrastructure, dependency, or
  validation mechanism merely to make a small unrelated change look more
  formal.
- Passing an automated checker is evidence about an implementation. It is not
  permission to violate policy, specification, or scope.
- Review the final diff against the base branch and confirm that every changed
  file and every changed line belongs to the approved purpose.
- Validate documentation consistency whenever code and documentation describe
  the same changed behavior.
- A mandatory validation that was not run is not reported as PASS.
- Do not weaken an assertion, expected result, static rule, or validation scope
  merely to make a change pass.

Before accepting a change, ask whether it is the smallest coherent change that
serves its purpose, whether it alters behavior outside that purpose, whether it
adds an unnecessary dependency or side effect, whether it exposes private
information, and whether directly affected documentation remains correct.

### 1.16 Attribution and Licensing

Content adapted from an external article, answer, documentation example, source
file, dataset, or other third-party material credits its source and respects
the license or redistribution terms that apply to it.

Repository-owned content follows the repository's declared license. Third-party
code, data, documentation, assets, and dependencies retain or satisfy their
applicable licensing and attribution requirements.

The concrete repository license choice, license-text paths, copyright details,
and source-header metadata are repository-specific. They belong in the
repository-specific policy or authoritative license documents rather than in
this reusable General Policy.

## 2. `e2e-audit`-Specific Policy

### 2.1 Product Position and Sources of Truth

`e2e-audit` is a local tool that checks whether the results of Playwright
end-to-end tests can be trusted. It reads test source and recorded results, and
points at tests that can pass without verifying anything and at code that makes a
result unstable. The timing analysis and a small checkout benchmark support this
purpose. The benchmark measures the cost of fixed waits and repeated steps and
verifies that a faster setup still detects injected faults.

E2E Audit is derived from version 0.1.0 of `ma-eguchi/e2e-analyzer` and is
developed independently.

The authoritative responsibilities are separated as follows:

- [`REQUIREMENTS.md`](REQUIREMENTS.md) defines purpose, scope, required
  behavior, and supported boundaries.
- [`BASIC_DESIGN.md`](BASIC_DESIGN.md) defines components, their
  responsibilities, data flow, and architectural invariants.
- [`DETAILED_DESIGN.md`](DETAILED_DESIGN.md) defines file selection, analysis
  rules, verdicts, statistics, and output formats.
- [`CONFIGURATION.md`](CONFIGURATION.md) defines command options, environment
  variables, and their defaults.
- [`RELEASING.md`](RELEASING.md) defines the manual procedure for publishing the
  npm package.
- this `POLICY.md` defines implementation and maintenance rules.
- the getting started, user, and development guides explain how to use and
  change the implementation. They do not override the documents above.

If implementation reveals a contradiction among these documents, correct it in
the document that owns the subject before changing behavior.

### 2.2 Scope and Boundaries

The source scan does not execute the tests, configuration files, or modules of
the project it inspects. E2E Audit does not edit, skip, or reorder the tests
of that project.

Findings and layer suggestions are advice. They do not claim that a change is
safe or that a test can be removed.

Benchmark results describe one local experiment. Do not present them as the
speed or cost of a real service or of a whole CI job.

### 2.3 Repository Structure and Ownership Boundaries

- `bin/` owns the entry point of the `e2e-audit` command.
- `lib/` owns analysis, measurement, verdicts, rendering, the reporter, and the
  shared Playwright fixtures.
- `cli.cjs` owns the command line interface for timing analysis and benchmarks.
- `app/` owns the local sample shop.
- `cases.cjs` owns the expected results of the sample cases.
- `tests/` owns the Playwright tests of the sample shop.
- `checks/` owns the tests and checks of E2E Audit itself.
- `doc/` owns the specifications, guides, policy, license record, and version
  history.
- `.github/workflows/` owns continuous integration.

The expected results in `cases.cjs` stay independent of the calculation in the
sample shop. Do not derive one from the other.

### 2.4 Source Code

#### 2.4.1 Language and Conventions

Source files are CommonJS modules for Node.js 22 or newer and run without a
build step. Keep `'use strict'` where a file already has it, and follow the
existing style of the file being changed.

#### 2.4.2 Comments

Comments explain a reason, an invariant, a safety or privacy boundary, or a
decision that a later change could undo. They are written in English.

#### 2.4.3 Header Documentation

Every repository-authored source file carries a header in the comment syntax of
its language. A shebang line stays first and the header follows it.

The header contains:

- a first line with the file name and a summary of its responsibility
- a `Description` section
- `Usage` and `Requirements` sections when the file is run directly or is
  named on a command line
- `Author: Masahiro Eguchi`
- `Author: id774 (More info: https://id774.net)`
- `Source Code: https://github.com/id774/e2e-audit`
- `License: The MIT License.`
- `Contact: idnanashi@gmail.com`
- a `Version History` section

`playwright.config.cjs` and the CI workflow are declarative configuration and
carry no `Version History` section. `lib/report.css` carries no header because
its whole content is embedded into every generated report. JSON files,
`.gitignore`, `LICENSE`, and documents receive no header.

#### 2.4.4 Source File Versions

The header `Version History` is the history of that file only. It is separate
from the repository history in [`VERSIONS`](VERSIONS).

Source file versions use a two-level `major.minor` scheme that starts at
`v1.0`. A version changes only when the behavior or specification of the file
changes. A header, comment, or formatting correction does not raise it.

When `minor` would reach `10`, increase `major` by one and reset `minor` to
`0`. Raising `major` for any other reason is a decision of the maintainer.

Do not add more than one version of the same file on the same date.

### 2.5 Analysis Behavior and Safety

Keep the limits that protect the machine and the reader of a report: file size
limits, the refusal to follow symbolic links while reading a project, the
refusal to write reports through links or special files, and HTML escaping of
all external text.

A missing observation stays distinct from a measured value of zero. A failed or
missing run withholds the comparison rather than improving it.

A change to verdicts, statistics, or output fields is a behavior change. Update
`DETAILED_DESIGN.md` and the affected tests in the same change.

### 2.6 Data Handling and External Services

E2E Audit works locally. The only request to an external service is made by
`--layers openai`, which sends matcher names and signal labels to the OpenAI
Decisions API. Do not add source text, test titles, selectors, expected values,
paths, or URLs to that request.

Reports can contain file paths, project names, and step names. Documentation
tells users to review them before sharing.

The sample shop, its cases, and all fixtures use invented data.

### 2.7 Dependencies and Packaging

The runtime dependency is `@babel/parser` and the development dependency is
`@playwright/test`. Both are pinned to exact versions. Keep the lockfile in step
with `package.json`.

The `files` list in `package.json` defines the npm package. A module that the
`e2e-audit` command loads must be listed there, and `npm run check:package`
must pass.

Publishing the npm package is an explicit maintainer action, not a side effect
of a build, a test, or a merge. Follow the manual procedure in
[`RELEASING.md`](RELEASING.md).

### 2.8 Tests and Validation

- `npm run check` runs the tests of E2E Audit without a browser.
- `npm run check:package` checks the package contents and a local install.
- `npm run e2e` runs the sample checkout tests in Chromium.
- `npm run verify:faults` verifies that each method detects the injected faults.
- `checks/acceptance.cjs` compares the documented benchmark sequence with its
  reports.

Run the checks that exercise what changed. A change to the sample shop, the
cases, the checkout tests, or the measurement code also needs the fault
verification.

### 2.9 Continuous Integration

The workflow runs the checks that need no browser and the `lean` project for
pull requests. The full benchmark runs only on request. Keep its token
read-only and its uploaded files limited to the exported summary and report.

### 2.10 Documentation

Documentation is written in English. `README.md` is the entry point and keeps
the `Primary Branch` and `License` sections. The documents in `doc/` keep the
responsibilities listed in Section 2.1.

Commands, options, output names, and limitations in the documents stay in step
with the implementation.

### 2.11 Generated Files and Local Artifacts

Reports and run data under `artifacts/`, Playwright output, and
`node_modules/` are not committed.

### 2.12 License and Attribution

The repository is distributed under the MIT License as recorded in
[`LICENSE.md`](LICENSE.md) and [`../LICENSE`](../LICENSE). Keep the copyright
notices of all holders. Third-party dependencies keep their own terms.

### 2.13 Versioning and Release State

The repository history is [`VERSIONS`](VERSIONS). The repository version is the
same as the `version` field of `package.json` and `package-lock.json`, and the
three are changed together.

The version number has no compatibility meaning. An incompatible change is
described in the entry of its version in [`VERSIONS`](VERSIONS) and is not
indicated by the number.

A version is created only when the maintainer establishes a release boundary.
Do not create more than one repository version for the same calendar date.

Recording a version does not create or authorize a Git tag, a GitHub Release,
or an npm release.

Before a version is published, the pull request check for the release must
succeed, and the built package must be inspected and installed locally. A
published version is immutable. Release commits and tags are not rewritten to
conceal a publication error.

### 2.14 Primary Branch and Change Integration

The primary branch is `master`. A change starts from the current `master` and is
proposed to `master` of this repository. Do not open a pull request against the
repository this one was forked from unless the maintainer asks for it.

One coherent purpose is one pull request and one commit, as Section 1.14
describes.

An automated agent commits authorized changes to a work branch and submits them
through a pull request. It does not push to `master`, merge, or enable
auto-merge without an explicit instruction.

### 2.15 Maintenance Standard

This is a maintained public repository. A command, option, or example that the
documents describe is kept working. That standard does not justify speculative
features or unrelated rewrites.

### 2.16 Backward Compatibility

CI jobs depend on the following interfaces of the `e2e-audit` command. They stay
compatible unless the maintainer explicitly decides otherwise.

| Interface | Commitment |
|---|---|
| Options | A documented option keeps its name, meaning, and default value |
| Exit codes | The codes 0, 1, and 2 keep the meanings defined in [`CONFIGURATION.md`](CONFIGURATION.md#exit-codes) |
| Format of the baseline file | The command can still read a baseline file that an earlier version wrote |

Describe an incompatible change to one of these interfaces in
[`VERSIONS`](VERSIONS), and state what users must change. Adding an option is
compatible when the behavior without that option stays the same.

Other interfaces are not part of this commitment. Examples are the names of the
rules, which also appear in a baseline file, and the fields of the JSON output.

A new rule, or a scan that finds more, is not an incompatible change, even when
it causes a CI job that uses `--fail-on` to fail. Describe such a change in
[`VERSIONS`](VERSIONS) as well.
