export default {
  test: {
    // The Function bundles code from the repo's shared folder
    forceRerunTriggers: ["**/tests/fixtures/**", "**/src/**", "**/shared/**"],
  },
};
