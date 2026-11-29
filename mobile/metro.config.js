// The app reads the kit's list from the website's data (../site/kit.json and sources.json), and the switch for tips it's
// built with from ../site/public/phone.json, so Metro looks there too. Sentry's version of Expo's config gives each
// bundle the ID its source map is found by.
const path = require("path");
const { getSentryExpoConfig } = require("@sentry/react-native/metro");

const config = getSentryExpoConfig(__dirname);
const site = path.resolve(__dirname, "../site");
config.watchFolders = [site];
config.resolver.blockList = [new RegExp(`${site}/(node_modules|\\.next|out)/.*`)];
module.exports = config;
