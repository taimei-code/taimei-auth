import { Schema } from "effect";
import { requireLocalDatabase } from "../db/testing/local-database";
import { testAppEnvUnlessGivenProduction } from "./serve-only-outside-production";

export const GivenByConsumer = Schema.Struct({
  DATABASE_URL: Schema.NonEmptyString,
  TAIMEI_AUTH_URL: Schema.NonEmptyString,
  TAIMEI_AUTH_COOKIE_DOMAIN: Schema.String,
  TAIMEI_AUTH_CONSUMER_ORIGINS: Schema.NonEmptyString,
  TAIMEI_AUTH_APP_NAME: Schema.NonEmptyString,
  TAIMEI_AUTH_PORT: Schema.optionalKey(Schema.String),
  TAIMEI_AUTH_SECRET: Schema.optionalKey(Schema.String),
});

export const hostEnvironment = (
  given: Readonly<Record<string, string | undefined>>,
): Readonly<Record<string, string>> => {
  const consumer = Schema.decodeUnknownSync(GivenByConsumer, { errors: "all" })(given);
  requireLocalDatabase(consumer.DATABASE_URL);
  return {
    ...testAppEnvUnlessGivenProduction(given),
    DATABASE_URL: consumer.DATABASE_URL,
    PORT: consumer.TAIMEI_AUTH_PORT || "3100",
    AUTH_SERVICE_URL: consumer.TAIMEI_AUTH_URL,
    AUTH_COOKIE_DOMAIN: consumer.TAIMEI_AUTH_COOKIE_DOMAIN,
    AUTH_TRUSTED_ORIGINS: `${consumer.TAIMEI_AUTH_URL},${consumer.TAIMEI_AUTH_CONSUMER_ORIGINS}`,
    AUTH_SECRET: consumer.TAIMEI_AUTH_SECRET || "test-auth-secret-for-bun-test-and-e2e-32chars",
    AUTH_TRUSTED_PROXY_HOPS: "0",
    APP_NAME: consumer.TAIMEI_AUTH_APP_NAME,
    MFA_TOTP_ENCRYPTION_KEYS: "v1:MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
  };
};
