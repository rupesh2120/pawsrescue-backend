const mongoose = require("mongoose");
// One document stores one conversation about an animal listing.
const contactRequestSchema = new mongoose.Schema({
  animal: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Animal",
    required: true
  },
  requester: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true
  },
  poster: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true
  },
  kind: {
    type: String,
    enum: ["adoption", "enquiry"],
    required: true
  },
  status: {
    type: String,
    enum: ["pending", "accepted", "declined", "cancelled"],
    default: "pending"
  },
  // Messages stay inside this conversation.
  messages: [{
    sender: {
      type: mongoose.Schema.Types.ObjectId,
      required: true
    },
    text: {
      type: String,
      required: true,
      maxlength: 2000
    },
    createdAt: {
      type: Date,
      default: Date.now
    }
  }],
  // Each participant controls sharing of their own contact details.
  posterShare: {
    type: String,
    enum: ["in_app_only", "email", "phone"],
    default: "in_app_only"
  },
  requesterShare: {
    type: String,
    enum: ["in_app_only", "email", "phone"],
    default: "in_app_only"
  },
  blockedBy: [{
    type: mongoose.Schema.Types.ObjectId
  }],
  reports: [{
    reporter: {
      type: mongoose.Schema.Types.ObjectId
    },
    reason: {
      type: String,
      maxlength: 1000
    },
    createdAt: {
      type: Date,
      default: Date.now
    }
  }]
}, {
  timestamps: true,
  optimisticConcurrency: true
});
// Prevent duplicate requests for the same animal, requester, and kind.
contactRequestSchema.index({
  animal: 1,
  requester: 1,
  kind: 1
}, {
  unique: true
});
contactRequestSchema.index({
  poster: 1,
  updatedAt: -1
});
contactRequestSchema.index({
  requester: 1,
  createdAt: -1
});

module.exports = mongoose.model("ContactRequest", contactRequestSchema);
