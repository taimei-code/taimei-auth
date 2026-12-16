import sdkPackage from "../../packages/auth-client/package.json";

for (const key of Object.keys(sdkPackage.exports)) {
  const specifier = `@taimei-code/auth-client${key.replace(/^\./, "")}`;
  console.log(`ITEM ${specifier}`);
  try {
    await import(specifier);
    console.log(`OK ${specifier}`);
  } catch (error) {
    console.log(`FAIL ${specifier} :: ${String(error).replace(/\s+/g, " ")}`);
  }
}
