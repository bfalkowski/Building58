// The release rule: the tag's version must be package.json's "version" at the tagged commit.
// checkReleaseVersion(tag, packageJson) answers { ok: true } or { ok: false, message }. A tag is v and
// then 1.2.3, so v0.8.1 gives 0.8.1. The tag and the text are data and are never run.
// Run as `bun relay/release-version.ts <tag>` from the repo root, as the first step of
// .github/workflows/release.yml: it reads package.json, prints the message and exits 1 when not ok.
import fs from 'fs';

const TAG = /^v(\d+\.\d+\.\d+)$/;

const checkReleaseVersion = (tag, packageJson) => {
  const named = TAG.exec(String(tag));
  if (!named) return { ok: false, message: 'The tag must look like v0.8.1: a v, then three numbers. Tag again.' };
  let version;
  try {
    version = JSON.parse(String(packageJson)).version;
  } catch {
    return { ok: false, message: 'package.json at the tagged commit is not valid JSON.' };
  }
  if (version === named[1]) return { ok: true };
  return {
    ok: false,
    message: `The tag ${tag} says ${named[1]}, but package.json says ${JSON.stringify(version)}. Set "version" to ${named[1]} in a pull request, merge it, and tag again.`,
  };
};

if (import.meta.main) {
  const result = checkReleaseVersion(process.argv[2], fs.readFileSync('package.json', 'utf8'));
  if (!result.ok) {
    console.error(result.message);
    process.exit(1);
  }
}

export { checkReleaseVersion };
