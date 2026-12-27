const path = require("node:path");

// Select the file BEFORE loading it. Hosting environment variables take priority.
const appEnv = process.env.APP_ENV || (process.env.NODE_ENV === "production" ? "production" : "development");
if (!["development", "staging", "production"].includes(appEnv)) {
  throw new Error("APP_ENV must be development, staging, or production");
}
require("dotenv").config({
  quiet: true,
  path: path.resolve(__dirname, `../../.env.${appEnv}`),
});
process.env.APP_ENV = appEnv;

for (const key of ["MONGODB_URI", "JWT_SECRET", "FRONTEND_URL"]) {
  if (!process.env[key]) throw new Error(`${key} is required for ${appEnv}`);
}

const sameSite = process.env.COOKIE_SAME_SITE || "lax";
if (!["lax", "strict", "none"].includes(sameSite)) {
  throw new Error("COOKIE_SAME_SITE must be lax, strict, or none");
}
if (process.env.COOKIE_SECURE && !["true", "false"].includes(process.env.COOKIE_SECURE)) {
  throw new Error("COOKIE_SECURE must be true or false");
}
const secure = process.env.COOKIE_SECURE
  ? process.env.COOKIE_SECURE === "true"
  : appEnv === "production" || process.env.NODE_ENV === "production";
if (sameSite === "none" && !secure) {
  throw new Error("COOKIE_SAME_SITE=none requires COOKIE_SECURE=true and HTTPS");
}

module.exports = {
  appEnv,
  frontendUrl: process.env.FRONTEND_URL,
  cookieOptions: { httpOnly: true, secure, sameSite },
};

const deployed = appEnv === "production" || process.env.NODE_ENV === "production";
if (deployed && appEnv === "development") {
  throw new Error("Cannot run development configuration in production");
}
if (!/^[a-f0-9]{128}$/i.test(process.env.JWT_SECRET) ||
    new Set(process.env.JWT_SECRET.toLowerCase()).size < 10) {
  throw new Error("Generate an independent JWT_SECRET with openssl rand -hex 64");
}
let origin;
try {
  origin = new URL(process.env.FRONTEND_URL);
} catch {
  throw new Error("Invalid FRONTEND_URL");
}
if (origin.origin !== process.env.FRONTEND_URL || !/^https?:$/.test(origin.protocol)) {
  throw new Error("FRONTEND_URL must be a single HTTP(S) origin without a trailing slash");
}
if (deployed && (!secure || origin.protocol !== "https:" ||
    /(^|\.)(localhost|your-domain\.com|example\.com)$/.test(origin.hostname))) {
  throw new Error("Deployment requires a real HTTPS frontend origin and secure cookies");
}
