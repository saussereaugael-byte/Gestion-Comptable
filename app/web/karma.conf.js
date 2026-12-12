// Karma — tests unitaires Angular (Jasmine) en headless.
// ChromeHeadlessNoSandbox : fenêtre 1280x900 (pour tester le layout 2 colonnes >= 900px) sans sandbox (CI/conteneur).
module.exports = function (config) {
  config.set({
    basePath: "",
    frameworks: ["jasmine", "@angular-devkit/build-angular"],
    plugins: [
      require("karma-jasmine"),
      require("karma-chrome-launcher"),
      require("karma-jasmine-html-reporter"),
      require("karma-coverage"),
      require("@angular-devkit/build-angular/plugins/karma"),
    ],
    client: {
      jasmine: {},
      clearContext: false,
    },
    jasmineHtmlReporter: { suppressAll: true },
    coverageReporter: { dir: require("path").join(__dirname, "./coverage"), subdir: ".", reporters: [{ type: "html" }, { type: "text-summary" }] },
    reporters: ["progress"],
    browsers: ["ChromeHeadlessNoSandbox"],
    customLaunchers: {
      ChromeHeadlessNoSandbox: {
        base: "ChromeHeadless",
        flags: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--window-size=1280,900"],
      },
    },
    restartOnFileChange: true,
  });
};
