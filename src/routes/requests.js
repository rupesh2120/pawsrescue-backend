const express = require("express");
const mongoose = require("mongoose");
const { userAuth } = require("../middlewares/auth");
const Request = require("../models/contact-request");
const Animal = require("../models/animals");
const User = require("../models/users");

const requestsRouter = express.Router();

// MongoDB IDs are objects, so compare their string values.
const isSameUser = (firstId, secondId) => {
  return String(firstId) === String(secondId);
};

const createRequestError = (status, message) => {
  const error = new Error(message);
  error.status = status;
  error.expose = true;
  return error;
};

const getValidText = (value, maxLength) => {
  if (typeof value !== "string") {
    return null;
  }
  const text = value.trim();
  if (text.length === 0 || text.length > maxLength) {
    return null;
  }
  return text;
};

// A block in either direction applies across conversations between these users.
const isContactBlocked = request => {
  return Request.exists({
    $or: [{
      requester: request.requester,
      poster: request.poster
    }, {
      requester: request.poster,
      poster: request.requester
    }],
    "blockedBy.0": {
      $exists: true
    }
  });
};

const isConversationActive = request => {
  return ["pending", "accepted"].includes(request.status) && request.blockedBy.length === 0;
};

// Every route uses the same error responses.
const handleRequestError = (error, res) => {
  let status = error.status || 500;
  let message = error.expose ? error.message : "Could not process request.";
  if (error.code === 11000) {
    status = 409;
    message = "This request already exists. Open your inbox.";
  } else if (error.name === "VersionError") {
    status = 409;
    message = "This conversation changed. Refresh and try again.";
  } else {
    if (!error.status && error.name === "ValidationError") {
      status = 400;
    }
    if (status === 500) {
      message = "Could not process this request. Please try again.";
    }
  }
  res.status(status).json({
    message
  });
};

// Only the requester and poster can open this conversation.
const loadRequest = async req => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    throw createRequestError(400, "Invalid request ID.");
  }
  const request = await Request.findOne({
    _id: req.params.id,
    $or: [{
      requester: req.user._id
    }, {
      poster: req.user._id
    }]
  });
  if (!request) {
    throw createRequestError(404, "Request not found.");
  }
  return request;
};

const formatRequestForUser = async (request, viewer) => {
  const isPoster = isSameUser(request.poster, viewer._id);
  const animal = await Animal.findById(request.animal).select("name species photos").lean();
  const contact = {};

  const blocked = Boolean(await isContactBlocked(request));
  // Acceptance alone never shares anything. Only that person's explicit choice does.
  const choice = isPoster ? request.requesterShare : request.posterShare;
  if (request.status === "accepted" && !blocked && ["email", "phone"].includes(choice)) {
    const other = await User.findById(isPoster ? request.requester : request.poster).select(choice).lean();
    if (other?.[choice]) {
      contact[choice] = other[choice];
    }
  }
  return {
    _id: request._id,
    animal: animal ? {
      _id: animal._id,
      name: animal.name,
      species: animal.species,
      photo: animal.photos?.[0]
    } : {
      name: "Unavailable listing"
    },
    kind: request.kind,
    status: request.status,
    isPoster,
    blocked,
    blockedByMe: request.blockedBy.some(id => isSameUser(id, viewer._id)),
    reportedByMe: request.reports.some(report => isSameUser(report.reporter, viewer._id)),
    myShare: isPoster ? request.posterShare : request.requesterShare,
    myContactPreference: viewer.contactPreference || "in_app_only",
    contact,
    messages: request.messages.map(message => ({
      _id: message._id,
      text: message.text,
      mine: isSameUser(message.sender, viewer._id),
      createdAt: message.createdAt
    })),
    updatedAt: request.updatedAt
  };

};

// Start a request from a published animal listing.
requestsRouter.post("/animal/:animalId/requests", userAuth, async (req, res) => {
  try {
    const { animalId } = req.params;
    const { kind } = req.body;
    const text = getValidText(req.body.message, 2000);
    if (!mongoose.isValidObjectId(animalId) || !["adoption", "enquiry"].includes(kind) || !text) {
      throw createRequestError(400, "Choose a request type and enter a message of 1–2000 characters.");
    }
    const animal = await Animal.findOne({
      _id: animalId,
      status: "published"
    });
    if (!animal) {
      throw createRequestError(404, "This animal is no longer available.");
    }
    if (isSameUser(animal.postedBy, req.user._id)) {
      throw createRequestError(400, "You cannot contact yourself about your own listing.");
    }
    const existing = await Request.findOne({
      animal: animal._id,
      requester: req.user._id
    }).sort({ updatedAt: -1 });
    if (existing) {
      return res.json({
        data: await formatRequestForUser(existing, req.user),
        existing: true
      });
    }
    const blocked = await Request.exists({
      $or: [{
        requester: req.user._id,
        poster: animal.postedBy
      }, {
        poster: req.user._id,
        requester: animal.postedBy
      }],
      "blockedBy.0": {
        $exists: true
      }
    });
    if (blocked) {
      throw createRequestError(403, "Contact is blocked between these accounts.");
    }
    if ((await Request.countDocuments({
      requester: req.user._id,
      createdAt: {
        $gte: new Date(Date.now() - 60000)
      }
    })) >= 5) {
      throw createRequestError(429, "Please wait a minute before starting another request.");
    }
    const request = await Request.create({
      animal: animal._id,
      poster: animal.postedBy,
      requester: req.user._id,
      kind,
      messages: [{
        sender: req.user._id,
        text
      }]
    });
    res.status(201).json({
      data: await formatRequestForUser(request, req.user)
    });
  } catch (error) {
    handleRequestError(error, res);
  }
});

// List the logged-in user's conversations, most recently updated first.
requestsRouter.get("/requests", userAuth, async (req, res) => {
  try {
    const requests = await Request.find({
      $or: [{
        requester: req.user._id
      }, {
        poster: req.user._id
      }]
    }).sort({
      updatedAt: -1
    }).limit(100);
    res.json({
      data: await Promise.all(requests.map(request => formatRequestForUser(request, req.user)))
    });
  } catch (error) {
    handleRequestError(error, res);
  }
});

// Add a message to an open, unblocked conversation.
requestsRouter.post("/requests/:id/messages", userAuth, async (req, res) => {
  try {
    const request = await loadRequest(req);
    const text = getValidText(req.body.message, 2000);
    if (!isConversationActive(request) || (await isContactBlocked(request))) {
      throw createRequestError(403, "This conversation is closed or blocked.");
    }
    if (!text) {
      throw createRequestError(400, "Enter a message of 1–2000 characters.");
    }
    if (request.messages.length >= 100) {
      throw createRequestError(400, "This conversation has reached its message limit.");
    }
    request.messages.push({
      sender: req.user._id,
      text
    });
    await request.save();
    res.json({
      data: await formatRequestForUser(request, req.user)
    });
  } catch (error) {
    handleRequestError(error, res);
  }
});

// Accept, decline, cancel, share contact details, block, or report.
requestsRouter.post("/requests/:id/actions", userAuth, async (req, res) => {
  try {
    const request = await loadRequest(req);
    const { action } = req.body;
    const isPoster = isSameUser(request.poster, req.user._id);
    if (["accept", "decline"].includes(action)) {
      if (!isPoster || request.status !== "pending" || (await isContactBlocked(request))) {
        throw createRequestError(403, "Only the poster can decide a pending, unblocked request.");
      }
      request.status = action === "accept" ? "accepted" : "declined";
    } else if (action === "cancel") {
      if (isPoster || !isConversationActive(request) || (await isContactBlocked(request))) {
        throw createRequestError(403, "This request cannot be cancelled.");
      }
      request.status = "cancelled";
    } else if (action === "share") {
      const { channel } = req.body;
      if (!["in_app_only", "email", "phone"].includes(channel)) {
        throw createRequestError(400, "Invalid sharing choice.");
      }
      if (channel !== "in_app_only" && (request.status !== "accepted" || (await isContactBlocked(request)))) {
        throw createRequestError(403, "Contact sharing requires an accepted, unblocked request.");
      }
      if (channel !== "in_app_only" && !req.user[channel]) {
        throw createRequestError(400, `Add your ${channel} to your profile first.`);
      }
      request[isPoster ? "posterShare" : "requesterShare"] = channel;
    } else if (action === "block") {
      if (!request.blockedBy.some(id => isSameUser(id, req.user._id))) {
        request.blockedBy.push(req.user._id);
      }
      request.posterShare = "in_app_only";
      request.requesterShare = "in_app_only";
    } else if (action === "report") {
      const reason = getValidText(req.body.reason, 1000);
      if (!reason) {
        throw createRequestError(400, "Enter a report reason of 1–1000 characters.");
      }
      if (!request.reports.some(report => isSameUser(report.reporter, req.user._id))) {
        request.reports.push({
          reporter: req.user._id,
          reason
        });
      }
    } else {
      throw createRequestError(400, "Unknown action.");
    }
    await request.save();
    res.json({
      data: await formatRequestForUser(request, req.user)
    });
  } catch (error) {
    handleRequestError(error, res);
  }
});
module.exports = requestsRouter;
