const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");

Object.assign(process.env, {
  APP_ENV: "production", NODE_ENV: "production",
  MONGODB_URI: "mongodb://localhost:27017/test",
  JWT_SECRET: randomBytes(64).toString("hex"),
  FRONTEND_URL: "https://frontend.test",
  COOKIE_SECURE: "true", COOKIE_SAME_SITE: "lax",
});

test("production rejects insecure settings", () => {
  const file = require.resolve("../src/config/environment");
  for (const [key, value] of Object.entries({
    JWT_SECRET: "short", COOKIE_SECURE: "false", FRONTEND_URL: "http://frontend.test",
  })) {
    const saved = process.env[key];
    process.env[key] = value;
    delete require.cache[file];
    assert.throws(() => require(file));
    process.env[key] = saved;
  }
  assert.equal(require(file).cookieOptions.httpOnly, true);
});

test("HTTP security controls without a live database", async t => {
  const app = require("../src/app");
  const server = app.listen(0, "127.0.0.1");
  await require("node:events").once(server, "listening");
  t.after(() => server.close());
  const url = "http://127.0.0.1:" + server.address().port;
  const health = await fetch(url + "/health");
  assert.equal(health.status, 200);
  assert.equal(health.headers.get("x-powered-by"), null);
  assert.equal(health.headers.get("x-content-type-options"), "nosniff");
  const post = (origin, body) => fetch(url + "/login", {
    method: "POST", headers: { origin, "content-type": "application/json" }, body,
  });
  assert.equal((await post("https://untrusted.test", "{}")).status, 403);
  const invalid = await post(process.env.FRONTEND_URL, "{private");
  assert.equal(invalid.status, 400);
  assert.doesNotMatch(await invalid.text(), /private|SyntaxError/);
  for (let i = 0; i < 14; i++) {
    assert.equal((await post(process.env.FRONTEND_URL, "{}")).status, 400);
  }
  assert.equal((await post(process.env.FRONTEND_URL, "{}")).status, 429);
});

test("rotating the JWT key rejects existing sessions", async () => {
  const User = require("../src/models/users");
  const jwt = require("jsonwebtoken");
  const { userAuth } = require("../src/middlewares/auth");
  const key = process.env.JWT_SECRET;
  const token = await new User().getJWT();
  const claims = jwt.verify(token, key, { algorithms: ["HS256"] });
  assert.equal(claims.exp - claims.iat, 8 * 3600);
  try {
    process.env.JWT_SECRET = randomBytes(64).toString("hex");
    let status;
    await userAuth({ cookies: { token } }, {
      status(code) { status = code; return this; },
      json() {},
    }, () => assert.fail("Old session accepted"));
    assert.equal(status, 401);
  } finally {
    process.env.JWT_SECRET = key;
  }
});
