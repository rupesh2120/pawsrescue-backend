const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

// Run route handlers with database doubles: no server or live database needed.
function loadRoutes(filename, models) {
  const routes = [];
  const router = {
    get(url, ...handlers) { routes.push({ url, handler: handlers.at(-1) }); },
    post(url, ...handlers) { routes.push({ url, handler: handlers.at(-1) }); },
  };
  const sandbox = {
    module: { exports: {} },
    require(name) {
      if (name === "express") return { Router: () => router };
      if (name === "mongoose") return { isValidObjectId: () => true };
      if (name.includes("middlewares/auth")) return { userAuth() {}, optionalUserAuth() {} };
      if (name.includes("models/animals")) return models.Animal;
      if (name.includes("models/users")) return models.User;
      if (name.includes("models/contact-request")) return models.Request;
      throw new Error(`Unexpected import: ${name}`);
    },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", filename), "utf8"), sandbox);
  return (url) => routes.find((route) => route.url === url).handler;
}

function query(result) {
  const chain = {};
  for (const method of ["select", "sort", "skip", "limit"]) chain[method] = () => chain;
  chain.lean = async () => result;
  chain.then = (resolve, reject) => Promise.resolve(result).then(resolve, reject);
  return chain;
}

function response() {
  return { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; }, send(body) { this.body = body; return this; } };
}

for (const mode of ["recent", "nearby", "global fallback", "anonymous"]) {
  test(`feed excludes contacted animals before pagination: ${mode}`, async () => {
    const filters = [];
    let distinctCalls = 0;
    const routes = loadRoutes("src/routes/feed.js", {
      Animal: {
        find(filter) { filters.push(filter); return query([]); },
        async aggregate(stages) {
          filters.push(stages[0].$geoNear.query);
          return mode === "nearby" ? [{ _id: "new-animal", name: "Luna" }] : [];
        },
      },
      User: { find: () => query([]) },
      Request: { async distinct(field, filter) {
        distinctCalls++;
        assert.equal(field, "animal");
        assert.equal(filter.requester, "rahul");
        assert.equal(filter.status, undefined); // Closed threads stay excluded too.
        return ["bruno"];
      } },
    });
    const res = response();
    await routes("/animal/feed")({
      user: mode === "anonymous" ? undefined : { _id: "rahul" },
      query: ["nearby", "global fallback"].includes(mode) ? { lat: "12", lng: "77" } : {},
    }, res);
    assert.equal(res.statusCode, 200);
    assert.ok(filters.length);
    for (const filter of filters) {
      assert.equal(filter.status, "published");
      if (mode === "anonymous") assert.equal(filter._id, undefined);
      else {
        assert.deepEqual(Array.from(filter._id.$nin), ["bruno"]);
        assert.equal(filter.postedBy.$ne, "rahul");
      }
    }
    assert.equal(distinctCalls, mode === "anonymous" ? 0 : 1);
    if (mode === "global fallback") assert.equal(res.body.meta.expandedToGlobal, true);
  });
}

test("interested list is scoped to requester, deduplicated and ordered with thread links", async () => {
  const routes = loadRoutes("src/routes/feed.js", {
    Request: { find(filter) {
      assert.equal(filter.requester, "rahul");
      return query([
        { _id: "thread-new", animal: "bruno", status: "cancelled" },
        { _id: "thread-old", animal: "bruno", status: "pending" },
        { _id: "thread-other", animal: "luna", status: "accepted" },
        { _id: "deleted-thread", animal: "deleted", status: "pending" },
      ]);
    } },
    Animal: { find(filter) {
      assert.deepEqual(Array.from(filter._id.$in), ["bruno", "luna", "deleted"]);
      return query([{ _id: "luna", name: "Luna" }, { _id: "bruno", name: "Bruno" }]);
    } },
  });
  const res = response();
  await routes("/animal/interested")({ user: { _id: "rahul" } }, res);
  assert.equal(res.body.data.length, 2);
  assert.equal(res.body.data[0]._id, "bruno");
  assert.equal(res.body.data[0].contactRequestId, "thread-new");
  assert.equal(res.body.data[0].contactRequestStatus, "cancelled");
});

test("changing adoption to enquiry reuses existing contact without appending a message", async () => {
  const existing = {
    _id: "thread", animal: "bruno", requester: "rahul", poster: "priya",
    status: "pending", kind: "adoption", blockedBy: [], reports: [], messages: [],
    posterShare: "in_app_only", requesterShare: "in_app_only",
  };
  const routes = loadRoutes("src/routes/requests.js", {
    Animal: {
      findOne: async () => ({ _id: "bruno", postedBy: "priya" }),
      findById: () => query({ _id: "bruno", name: "Bruno" }),
    },
    Request: {
      findOne(filter) {
        assert.equal(filter.requester, "rahul");
        assert.equal(filter.animal, "bruno");
        assert.equal(filter.kind, undefined);
        return query(existing);
      },
      exists: async () => false,
      create() { assert.fail("Should reuse the conversation"); },
    },
  });
  const res = response();
  await routes("/animal/:animalId/requests")({
    user: { _id: "rahul" }, params: { animalId: "bruno" },
    body: { kind: "enquiry", message: "Contact again" },
  }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.existing, true);
  assert.equal(res.body.data._id, "thread");
  assert.equal(existing.messages.length, 0);
});
