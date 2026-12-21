module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  setupFiles: ["<rootDir>/src/__tests__/setup.ts"],
  testMatch: ["**/src/__tests__/**/*.test.ts"]
};
