{ pkgs ? import <nixpkgs> {} }:

pkgs.mkShell {
  packages = with pkgs; [
    nodejs_22
    rustc
    cargo
    pkg-config
    gnumake
    gcc
    curl
    wget
    file
    openssl
    xz
    librsvg
    webkitgtk_4_1
    gtk3
    glib
    libsoup_3
    libayatana-appindicator
    wrapGAppsHook4
  ];

  shellHook = ''
    export LD_LIBRARY_PATH="${pkgs.lib.makeLibraryPath (with pkgs; [
      webkitgtk_4_1 gtk3 glib libsoup_3 libayatana-appindicator xz
    ])}:$LD_LIBRARY_PATH"
    export XDG_DATA_DIRS="${pkgs.gsettings-desktop-schemas}/share:$XDG_DATA_DIRS"
  '';
}
