/**
 * Unit and component tests (D73: jest-expo with React Native Testing Library). pnpm keeps
 * packages under node_modules/.pnpm, so the transform allow-list accepts that prefix.
 */
const transformed = [
  "react-native",
  "@react-native",
  "expo",
  "@expo",
  "expo-[a-z-]+",
  "react-native-[a-z-]+",
  "@react-navigation",
  "better-auth",
  "@better-auth",
  "@dmhr",
  "@sentry",
].join("|");

export default {
  preset: "jest-expo",
  testMatch: ["<rootDir>/test/**/*.test.ts?(x)"],
  transformIgnorePatterns: [`node_modules/(?!(?:\\.pnpm/[^/]+/node_modules/)?(?:${transformed}))`],
};
