// The game's version, shown on the menu so players can tell which build they are looking at
// (and whether the published site has caught up with the latest push).
//   VERSION  changes when the game changes in a big way. The owner decides when.
//   RELEASE  goes up by one at most once per push to main, and only when the game's code has
//            changed since the last push; commits in between leave it alone. Shown after the
//            version with two digits: version 0.1, release 7 reads "0.1.07". It starts again
//            when VERSION changes (at 0 since 0.4, the owner's plan: 0.4.00; at 0 again since 0.5,
//            the owner's plan for the two floors that stop blocking each other: 0.5.00).
export const VERSION = '0.5';
export const RELEASE = 2;

/** The whole thing as text, e.g. "0.1.07". */
export const versionText = () => `${VERSION}.${String(RELEASE).padStart(2, '0')}`;
