const requiredVersion = require("../package.json").engines.node;

function assertNodeVersion(version = process.versions.node) {
  if (version !== requiredVersion) {
    throw new Error(`TranslationBot requires Node.js ${requiredVersion}; running ${version}. Select the pinned runtime before continuing.`);
  }
}

if (require.main === module) {
  try {
    assertNodeVersion();
    console.log(`Node.js ${requiredVersion} verified.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { assertNodeVersion };
