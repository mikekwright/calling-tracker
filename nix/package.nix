# The built app: Next.js "standalone" output plus a `calling-tracker` launcher.
{
  lib,
  buildNpmPackage,
  importNpmLock,
  makeWrapper,
  nodejs,
}:

let
  fs = lib.fileset;
in
buildNpmPackage {
  pname = "calling-tracker";
  version = (lib.importJSON ../package.json).version;

  # Only what the build and the tests read, so that editing docs or the Nix
  # files does not rebuild the app.
  src = fs.toSource {
    root = ../.;
    fileset = fs.unions [
      ../package.json
      ../package-lock.json
      ../next.config.ts
      ../tsconfig.json
      ../vitest.config.ts
      ../src
      ../data
      ../scripts
      ../tests
      (fs.maybeMissing ../public)
    ];
  };

  inherit nodejs;
  nativeBuildInputs = [ makeWrapper ];

  # Every dependency is fetched by the integrity hash already in
  # package-lock.json, so there is no separate hash to keep in sync.
  npmDeps = importNpmLock { npmRoot = ../.; };
  npmConfigHook = importNpmLock.npmConfigHook;

  env.NEXT_TELEMETRY_DISABLED = "1";

  # `npm run build` is `next build`. It needs no network: the fonts are npm packages.
  npmBuildScript = "build";

  installPhase = ''
    runHook preInstall

    app=$out/lib/calling-tracker
    mkdir -p $app $out/bin
    cp -r .next/standalone/. $app/
    cp -r .next/static $app/.next/static
    if [ -d public ]; then cp -r public $app/public; fi

    # PORT and HOSTNAME are read by server.js itself (defaults 3000 and 0.0.0.0).
    # Without DATABASE_URL the app uses an in-process database stored in a
    # folder; the Nix store is read-only, so default that folder to the
    # per-user state directory.
    makeWrapper ${lib.getExe nodejs} $out/bin/calling-tracker \
      --add-flags $app/server.js \
      --set NODE_ENV production \
      --set NEXT_TELEMETRY_DISABLED 1 \
      --run 'if [ -z "''${DATABASE_URL:-}" ] && [ -z "''${PGLITE_DIR:-}" ]; then export PGLITE_DIR="''${XDG_STATE_HOME:-$HOME/.local/state}/calling-tracker/pglite"; mkdir -p "$PGLITE_DIR"; fi'

    runHook postInstall
  '';

  meta = {
    description = "A board for a ward's calling changes, from proposal to complete";
    mainProgram = "calling-tracker";
    platforms = lib.platforms.linux ++ lib.platforms.darwin;
  };
}
