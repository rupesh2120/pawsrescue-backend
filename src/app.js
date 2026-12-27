const { appEnv, frontendUrl } = require("./config/environment");
const express = require("express");
const cookieParser = require("cookie-parser");
const cors = require("cors");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");
const connectDB = require("./config/database");

const app = express();
// Trust only explicitly configured proxy networks. Never trust arbitrary X-Forwarded-For.
if (process.env.TRUSTED_PROXY_CIDRS) {
  app.set("trust proxy", process.env.TRUSTED_PROXY_CIDRS);
}
app.use(helmet());
app.get("/health", (req, res) => res.json({ ok: true }));
app.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    const origin = req.get("Origin");
    if ((origin && origin !== frontendUrl) ||
        (!origin && (req.headers.cookie || req.get("Sec-Fetch-Site")))) {
      return res.status(403).json({ message: "Untrusted request origin" });
    }
  }
  next();
});
app.use(cors({ origin: frontendUrl, credentials: true }));
app.use(["/login", "/signup"], rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 15,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  skipSuccessfulRequests: true,
}));
app.use(cookieParser());
app.use(express.json({ limit: "100kb" }));
app.use(require("./routes/auth"));
app.use(require("./routes/post-adoption"));
app.use(require("./routes/feed"));
app.use(require("./routes/requests"));
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = [400, 413, 415].includes(err.status) ? err.status : 500;
  res.status(status).json({ message: "Could not process request" });
});

if (require.main === module) {
  connectDB().then(() => {
    app.listen(process.env.PORT || 7000, () => console.log("Backend started", appEnv));
  }).catch(() => {
    console.error("Database connection failed");
    process.exitCode = 1;
  });
}
module.exports = app;
