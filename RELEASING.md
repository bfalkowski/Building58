# Releasing

A release is a version tag on main. The tag starts [`.github/workflows/release.yml`](.github/workflows/release.yml),
which builds the room's image and publishes it to `ghcr.io/bfalkowski/building58`. Nothing else
publishes an image.

## Steps

1. **Merge to main with CI green.** The release builds the commit the tag names, so everything in it
   must already be on main. That includes `"version"` in `package.json`, set to the version you will tag
   (`0.7.2` for `v0.7.2`). Settings, About this room, warns when the two disagree.
2. **Tag main from your own clone.** Use the next version, such as `v0.7.2`:

   ```
   git fetch origin && git tag v0.7.2 origin/main && git push origin v0.7.2
   ```

   Claude sessions cannot push tags here. GitHub refuses a tag push from them, so the person pushes
   every tag.
3. **Watch the release.** In Actions, open the **Release image** run for the tag. It has three jobs:
   - **build and test the image on amd64**, on an amd64 runner.
   - **build and test the image on arm64**, on an arm64 runner. Each image builds on its own kind of
     machine, with no emulation, and each passes the container smoke test (`docker/smoke.sh`).
   - **publish the image for arm64 and amd64**, which runs only when both pass. It tags the two
     images as one, as `0.7.2`, `0.7` and `latest`, then checks that the tag lists both.
4. **Check the image.** `docker buildx imagetools inspect ghcr.io/bfalkowski/building58:0.7.2` lists
   `linux/amd64` and `linux/arm64`.
5. **Update the room.** On the computer or server that runs it, in the clone:

   ```
   docker compose pull && docker compose up -d
   ```

   That takes `latest`, or the version `BUILDING58_VERSION` names in `.env`. A new image brings new
   tools, such as Bun and Claude Code, and the plugins `plugins.json` pins (`relay/install-plugins.ts`: the build fails when one is not at its pin, so a pin change needs a new image). It does not change the room's own code: a room keeps the code
   in its Building58 volume (`docker/start.sh`). So press **Update** in the room after the restart,
   to bring that code to main.

## Version numbers until 1.0

1.0.0 is kept for the finished move to Bun and TypeScript (ticket 1402). Until then every release is a minor
or patch version of 0 (0.9.0, 0.10.0, ...), however large. Tag 1.0.0 only when all of these hold:

- every relay file is .ts (relay/test/commonjs-left.test.ts says LEFT is 0);
- the tests and tools are off CommonJS too, and package.json says "type": "module";
- no createRequire bridge is left in relay/;
- the image has no Node and no npm (true from 0.9.0).

## When a release fails

Nothing is published unless both images pass, so a failed release leaves the registry as it was.

Do not run the failed tag again. A run for a tag uses the workflow and the code at that tag, so it
fails the same way. Fix the cause on main in a pull request, then tag the next patch version, such
as `v0.7.3`.

To test a change to the release before tagging, run **Release image** by hand (Actions, Run
workflow) on your branch. It builds and smoke tests both images and publishes nothing.
