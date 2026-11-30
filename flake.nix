{
  description = "Calling Tracker: a board for a ward's calling changes";

  # NixOS 26.05 is the last nixpkgs release that still builds for x86_64-darwin
  # (Intel Macs). To move to a newer channel, change the name here, remove
  # "x86_64-darwin" from `systems` below and run `nix flake update`.
  #
  # The channel tarball is used rather than `github:NixOS/nixpkgs/nixos-26.05`;
  # it is the same tree, pinned by flake.lock, and needs no GitHub API access.
  inputs.nixpkgs.url = "https://channels.nixos.org/nixos-26.05/nixexprs.tar.xz";

  outputs =
    { self, nixpkgs }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "aarch64-darwin"
        "x86_64-darwin"
      ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f (packagesFor system));

      packagesFor =
        system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
          nodejs = pkgs.nodejs_22;
          # One major version on purpose: the local data directory is reused
          # between runs, and Postgres will not open another major's files.
          postgresql = pkgs.postgresql_17;
        in
        rec {
          inherit pkgs nodejs postgresql;

          calling-tracker = pkgs.callPackage ./nix/package.nix { inherit nodejs; };

          # `nix run`: the packaged app on a private local Postgres with sample data.
          run-local = pkgs.writeShellApplication {
            name = "calling-tracker-local";
            runtimeInputs = [
              postgresql
              pkgs.coreutils
            ];
            runtimeEnv.CALLING_TRACKER_BIN = nixpkgs.lib.getExe calling-tracker;
            text = builtins.readFile ./nix/run-local.sh;
            meta.description = "Calling Tracker on a private local Postgres with sample data and no sign-in";
          };

          # `npm run typecheck` and `npm test`, in the build sandbox. The tests use
          # an in-process database (PGlite), so they need no network or Postgres.
          tests = calling-tracker.overrideAttrs (old: {
            name = "calling-tracker-tests-${old.version}";
            buildPhase = ''
              runHook preBuild
              npm run typecheck
              npm test
              runHook postBuild
            '';
            installPhase = ''
              touch $out
            '';
            dontFixup = true;
          });
        };
    in
    {
      packages = forAllSystems (p: {
        default = p.calling-tracker;
        inherit (p) calling-tracker run-local;
      });

      apps = forAllSystems (p: {
        default = {
          type = "app";
          program = nixpkgs.lib.getExe p.run-local;
          meta.description = p.run-local.meta.description;
        };
      });

      devShells = forAllSystems (p: {
        default = p.pkgs.mkShell {
          # Node brings npm; Postgres brings psql, initdb and pg_ctl.
          packages = [
            p.nodejs
            p.postgresql
          ];
          env.NEXT_TELEMETRY_DISABLED = "1";
        };
      });

      checks = forAllSystems (p: {
        package = p.calling-tracker;
        inherit (p) run-local tests;
      });

      formatter = forAllSystems (p: p.pkgs.nixfmt-tree);
    };
}
