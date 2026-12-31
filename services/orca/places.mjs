// Where Orca keeps its data, and where its command can be, by platform. What does not begin
// with "/" is in the home folder. `setup.mjs` reads it before `npm ci` and on an old Node, so
// it imports nothing.
export const places = {
  linux: {
    folder: ".config/orca",
    paths: [
      ".local/bin/orca-ide",
      ".local/bin/orca",
      "/opt/Orca/resources/bin/orca-ide",
      "/opt/orca-ide/resources/bin/orca-ide",
    ],
  },
  darwin: {
    folder: "Library/Application Support/orca",
    paths: ["/Applications/Orca.app/Contents/Resources/bin/orca"],
  },
};

// `orca` alone is also the screen reader of GNOME, so nothing starts it by its name there.
export const screenReader = "/usr/bin/orca";
