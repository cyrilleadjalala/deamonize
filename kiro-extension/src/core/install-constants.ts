/** Constants of the one-click install of the Daemonize program (G0 seam, final values). */

/** The name of the package: the folder `npm install` creates for it in `node_modules`. */
export const DAEMONIZE_PACKAGE = 'daemonize';
/**
 * What `npm install` fetches: the project's own repository, which builds itself after the download (`prepare`). Never
 * the bare name: this project publishes no npm package, so a package of that name there would be someone else's code.
 */
export const DAEMONIZE_SOURCE = 'github:cyrilleadjalala/deamonize';
/** The oldest Node major version that can run the program. */
export const MIN_NODE_MAJOR = 20;
