// Expo's default Metro config, with Sentry's debug IDs so release builds' crash reports map
// back to source (D89). Source maps are uploaded by the Expo plugin when SENTRY_AUTH_TOKEN is
// set as an EAS secret; without it the build is unchanged.
const { getSentryExpoConfig } = require("@sentry/react-native/metro");

module.exports = getSentryExpoConfig(__dirname);
