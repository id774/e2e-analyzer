# Releasing E2E Audit

This is the maintainer runbook for building and publishing the `e2e-audit`
package on npm. It describes a manual release. Building and inspecting a package
does not publish it. `npm publish` does, and must be run only for an explicitly
approved release.

The governing principles are:

- Build locally.
- Verify before publishing.
- Keep credentials out of the repository.
- Publish only an explicitly approved release.

Run the commands in the root directory of a clone, unless a step changes the
directory. Sections 5 to 11 share shell variables, so run them in the same shell
session.

## 1. Prerequisites

The releaser needs:

- Node.js 22 or newer, and npm.
- Write access to the source repository and permission to push tags.
- An npm account with two-factor authentication (2FA) enabled.
- Permission to publish `e2e-audit` on npm. For the first release, no package
  with this name may exist, and the account that publishes it becomes its owner.

Check the local tools before changing release metadata:

```sh
node --version
npm --version
```

Before the first release, confirm that the name is still available. The command
must fail with the error code `E404`:

```sh
npm view e2e-audit name
```

## 2. Authentication and credentials

Sign in to npm and confirm the account:

```sh
npm login
npm whoami
```

npm stores a credential in the `.npmrc` file of the user's home directory. Never
put a token, a password, a one-time password, or an `.npmrc` file that contains
a credential in this repository, a document, a commit, or a GitHub artifact. Do
not pass a credential as a literal command-line argument, because process
listings and shell history may retain it.

npm requires 2FA for an interactive publication. Complete the prompt when npm
shows it. This procedure does not need an access token that bypasses 2FA, so do
not create one for it.

Do not change package owners, access settings, or tokens as an incidental part
of this runbook.

## 3. Prepare the source version

Review the changes since the previous release and the top entry in
[VERSIONS](VERSIONS). The rules for versions are in
[Section 2.13 of the policy](POLICY.md#213-versioning-and-release-state).

A release updates these sources together in one commit:

- The `version` field of `package.json`.
- Both version fields for this package in `package-lock.json`.
- The top heading in `doc/VERSIONS`.

Finalize the unreleased entry in `doc/VERSIONS` as a release summary, not a
development diary. Replace `(Release Date: TBD)` with the date of publication in
the form `(YYYY-MM-DD)`, and adjust the underline to the length of the heading.
Do not add a bullet merely for finalizing the date. If publication moves to
another day, correct the date before publishing.

Review the statements about npm in `README.md`, `doc/USER_GUIDE.md`, and
`doc/POLICY.md` in the same commit. They must be correct after publication.
`README.md` is part of the package, so its text cannot be corrected in a version
that is already published.

Propose the commit to `master` in a pull request. The workflow in
[`.github/workflows/ci.yml`](../.github/workflows/ci.yml) must succeed for it
before the maintainer merges it.

## 4. Run release checks

Update the local `master` after the merge, and confirm that the working tree is
clean. `git status --short` must print nothing:

```sh
git switch master
git pull --ff-only
git status --short
```

Confirm that the version sources agree. The first command must end without an
error, and the second one must print the heading with the release date:

```sh
node -e "
const { version } = require('./package.json');
const lock = require('./package-lock.json');
require('node:assert').deepEqual([lock.version, lock.packages[''].version], [version, version]);
"
grep "^v$(node -p "require('./package.json').version") (" doc/VERSIONS
```

The workflow does not run for `master` after a merge. Run the checks on the
merged commit yourself:

```sh
npm ci
npm run check
npm run check:package
```

These checks are mandatory. The `prepublishOnly` script does not run them when
the package file is passed to `npm publish`, as described in Section 10.

## 5. Build the package

Build the package file outside the working tree:

```sh
version=$(node -p "require('./package.json').version")
build_dir=$(mktemp -d)
npm pack --pack-destination "$build_dir"
package="$build_dir/e2e-audit-$version.tgz"
test -f "$package"
```

The package file is not source. Never commit it.

## 6. Inspect package contents

List the files in the package:

```sh
tar -tzf "$package" | sort
```

Confirm that the package contains only:

- The files in the `files` list of `package.json`.
- `package.json`, `README.md`, and `LICENSE`.

Confirm that it does not contain tests, the sample shop, recorded reports,
credentials, or temporary files. npm publishes the built file and not the
intended list, so inspect every package file.

## 7. Inspect package metadata

Read the metadata from the package file, not only from the source tree:

```sh
tar -xOzf "$package" package/package.json
```

Confirm that:

- The name is `e2e-audit`, and the version is the one being released.
- The description, repository, and homepage describe this project.
- `bin` defines only the `e2e-audit` command.
- `engines` states the supported versions of Node.js.
- The license is `MIT`, and the author and contributors are correct.
- `dependencies` contains only `@babel/parser` with an exact version.
- `publishConfig.access` is `public`.

## 8. Test an isolated local installation

Install the package file into a temporary project, so that the test does not
load modules from the clone. npm may need network access to download the
dependency.

```sh
test_dir=$(mktemp -d)
mkdir "$test_dir/e2e"
echo '{ "private": true }' > "$test_dir/package.json"
echo "export default { testDir: 'e2e' };" > "$test_dir/playwright.config.ts"
cat > "$test_dir/e2e/cart.spec.ts" <<'SPEC'
import { test } from '@playwright/test';
test('cart', async ({ page }) => { await page.waitForTimeout(123); });
SPEC
(
  cd "$test_dir"
  npm install --save-dev "$package"
  npx --no -- e2e-audit --version
  npx --no -- e2e-audit .
)
```

The first `npx` command must print the version being released. The second one
must report one `fixed-wait` warning in `e2e/cart.spec.ts` and end with exit
code 0.

## 9. Create the release tag

Create an annotated tag on the commit from which the package was built. Prefix
the version with `v`:

```sh
git tag -a "v$version" -m "Release $version"
```

Do not push the tag yet. If npm rejects the package, the correction needs a new
commit, and a local tag can still be deleted without changing a published
record.

## 10. Publish to npm

Reconfirm the approval, the package name, the version, and the account
immediately before this step. A dry run shows what npm would publish:

```sh
npm whoami
npm publish "$package" --dry-run
```

The following command performs the real publication:

```sh
npm publish "$package"
```

**Running this command actually publishes the package.** Do not run it as a test
or merely because the build succeeded. Pass the package file that was inspected,
so that npm does not build another one.

A published version is immutable. npm does not accept a second publication of
the same name and version, even after the version is unpublished.

## 11. Verify publication

Open <https://www.npmjs.com/package/e2e-audit> and confirm that the new version
and its README are shown. Then compare the published package with the inspected
file. Both commands must print the same value:

```sh
npm view "e2e-audit@$version" dist.integrity
echo "sha512-$(openssl dgst -sha512 -binary "$package" | openssl base64 -A)"
```

The registry may need a short time before it shows a new version. Install the
published version into another temporary project:

```sh
verify_dir=$(mktemp -d)
echo '{ "private": true }' > "$verify_dir/package.json"
(
  cd "$verify_dir"
  npm install --save-dev "e2e-audit@$version"
  npx --no -- e2e-audit --version
)
```

The command must print the released version. Push the tag, and remove the
temporary directories:

```sh
git push origin "v$version"
rm -rf "$build_dir" "$test_dir" "$verify_dir"
```

Do not move or delete a release tag after it is pushed. A GitHub Release is not
part of this procedure. If the maintainer asks for one, create it from the same
tag and use the entry in `doc/VERSIONS` as its notes.

## 12. Publication failures and corrections

Stop on an error and diagnose it. Do not bypass the security controls of npm.

- **Authentication failure:** Run `npm login` for the correct account, and check
  the result with `npm whoami`.
- **2FA failure:** Use a current code or security key, and retry only the failed
  publication. Do not disable 2FA.
- **Permission failure:** Have an existing owner grant access to the intended
  account. Do not publish under another name.
- **Rejected name:** npm can reject a new name that is too similar to an
  existing one. Delete the local tag and stop. Another name changes the package,
  the documents, and possibly the command, so the maintainer decides how to
  proceed.
- **Version already exists:** Do not try to overwrite it. Find out whether it
  was already published correctly. If it was not, publish a correction under a
  new version.
- **Error found before publication:** Delete the local tag, correct the source
  in a new pull request, and repeat every step from Section 4. The version stays
  the same, because it was not published.
- **Error found after publication:** Correct the source, and publish a new
  version. The policy allows only one version for each calendar date, so publish
  it on a later date.

To warn users about a faulty version, deprecate it:

```sh
npm deprecate "e2e-audit@X.Y.Z" "Describe the problem and the version to use."
```

Replace `X.Y.Z` with the faulty version. Users can still install a deprecated
version, but npm shows them the message.

`npm unpublish` removes a version from the registry. Use it only for an
exceptional serious error, such as an exposed secret. npm limits when a version
can be unpublished, the version number cannot be used again, and copies that
were already downloaded remain. Revoke an exposed secret immediately, whether or
not the version is removed.

Publication state and Git history are separate. Never rewrite a published
commit, force-push `master`, or move a release tag to simulate a rollback.

Automatic publication, including trusted publishing from GitHub Actions, is a
separate change that needs its own review.

## Official npm references

Recheck these references when preparing a release, because account and security
behavior can change independently of this repository:

- [Creating and publishing unscoped public packages](https://docs.npmjs.com/creating-and-publishing-unscoped-public-packages/)
- [About two-factor authentication](https://docs.npmjs.com/about-two-factor-authentication/)
- [Requiring 2FA for package publishing](https://docs.npmjs.com/requiring-2fa-for-package-publishing-and-settings-modification/)
- [`npm publish` command reference](https://docs.npmjs.com/cli/v11/commands/npm-publish)
- [npm unpublish policy](https://docs.npmjs.com/policies/unpublish)
- [Trusted publishing](https://docs.npmjs.com/trusted-publishers/)

## Quick checklist

- [ ] The version in `package.json`, `package-lock.json`, and `doc/VERSIONS`
      agrees.
- [ ] The release date and the release summary are final.
- [ ] The statements about npm are correct for the state after publication.
- [ ] The pull request check succeeded, and the working tree is clean.
- [ ] `npm run check` and `npm run check:package` pass on the merged commit.
- [ ] The contents and metadata of the package file have been inspected.
- [ ] The isolated local installation works.
- [ ] The release tag identifies the commit from which the package was built.
- [ ] Publication has explicit approval, and `npm publish` succeeds.
- [ ] The published package matches the inspected file and can be installed.
- [ ] The release tag has been pushed.
