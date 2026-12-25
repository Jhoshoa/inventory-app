// Metro detecta el workspace de pnpm (packages/core) solo: Expo lo configura desde SDK 52.
const { getDefaultConfig } = require("expo/metro-config");

module.exports = getDefaultConfig(__dirname);
