const express = require("express");

const feedRouter = express.Router();

const { userAuth, optionalUserAuth } = require("../middlewares/auth");
const Animal = require("../models/animals");
const User = require("../models/users");
const ContactRequest = require("../models/contact-request");

// Never expose personal contact details in the animal feed.
const withContactDetails = async (animals, viewer) => {
  const rows = animals.map((animal) => animal.toObject ? animal.toObject() : { ...animal });
  const ownerIds = [...new Set(rows.map((animal) => animal.postedBy?.toString()).filter(Boolean))];
  const owners = viewer && ownerIds.length
    ? await User.find({ _id: { $in: ownerIds } }).select("orgName").lean()
    : [];
  const byId = new Map(owners.map((owner) => [owner._id.toString(), owner]));
  return rows.map(({ postedBy, ...animal }) => {
    const owner = byId.get(postedBy?.toString());
    if (!owner) return animal;
    const contact = {};
    if (owner.orgName) contact.orgName = owner.orgName;
    return { ...animal, contact };
  });
};

feedRouter.get("/animal/feed", optionalUserAuth, async (req, res) => {
  try {
    const { species, lat, lng, page = 1, limit = 20 } = req.query;

    const pageNum = Math.max(parseInt(page), 1);
    const limitNum = Math.min(parseInt(limit) || 20, 50); // cap — don't let clients request 10,000 at once
    const skip = (pageNum - 1) * limitNum;

    // ---- Base filter: NEVER let the client control this ----
    // A public feed must only ever show published animals — regardless of
    // what query params someone sends, draft/adopted/archived animals of
    // OTHER users should never leak through this route.
    const filter = { status: "published" };

    if (req.user) {
      filter.postedBy = { $ne: req.user._id };

      // Once contacted, an animal belongs in this user's interested list.
      // Apply this before pagination, including geo searches and global fallback.
      const contactedAnimalIds = await ContactRequest.distinct("animal", {
        requester: req.user._id,
      });
      filter._id = { $nin: contactedAnimalIds };
    }

    if (species && species !== "All") {
      const allowedSpecies = ["Dog", "Cat", "Bird", "Rabbit", "Other"];
      if (!allowedSpecies.includes(species)) {
        return res.status(400).json({ message: "Invalid species: " + species });
      }
      filter.species = species;
    }

    const projection = {
      name: 1, species: 1, breed: 1, age: 1,
      "location.city": 1, "location.address": 1, photos: 1, attributes: 1,
      "health.vaccinated": 1, "health.status": 1, createdAt: 1,
      about: 1, gender: 1, rescuedDate: 1, availableSince: 1, adoptionFee: 1, postedBy: 1,
    };

    // ---- CASE 1: location provided → geo search with progressive radius fallback ----
    if (lat && lng) {
      const latitude = parseFloat(lat);
      const longitude = parseFloat(lng);

      if (
        isNaN(latitude) || isNaN(longitude) ||
        latitude < -90 || latitude > 90 ||
        longitude < -180 || longitude > 180
      ) {
        return res.status(400).json({ message: "Invalid coordinates" });
      }

      const radiusStepsKm = [60, 150, 300]; // try 60km first, expand if nothing found
      let animals = [];
      let usedRadius = null;

      for (const radiusKm of radiusStepsKm) {
        animals = await Animal.aggregate([
          {
            $geoNear: {
              near: { type: "Point", coordinates: [longitude, latitude] },
              distanceField: "distanceInMeters",
              maxDistance: radiusKm * 1000, // $geoNear works in meters
              query: filter, // species + status filter applied INSIDE the geo stage
              spherical: true,
            },
          },
          { $skip: skip },
          { $limit: limitNum },
          { $project: projection },
        ]);

        if (animals.length > 0) {
          usedRadius = radiusKm;
          break;
        }
      }

      // Nothing found even at 300km — fall back to a global list rather than showing nothing
      let expandedToGlobal = false;
      if (animals.length === 0) {
        animals = await Animal.find(filter)
          .select(projection)
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limitNum);
        expandedToGlobal = true;
      }

      return res.json({
        message: "Animal feed fetched",
        meta: { locationBased: true, radiusUsedKm: usedRadius, expandedToGlobal },
        data: await withContactDetails(animals, req.user),
      });
    }

    // ---- CASE 2: no location given → generic recent feed + nudge flag ----
    const animals = await Animal.find(filter)
      .select(projection)
      .sort({ createdAt: -1 }) // most recently posted first — sensible default with no location context
      .skip(skip)
      .limit(limitNum);

    return res.json({
      message: "Animal feed fetched",
      meta: { locationBased: false, locationPromptSuggested: true },
      data: await withContactDetails(animals, req.user),
    });
  } catch (err) {
    res.status(400).send("Error: " + err.message);
  }
});

// Restore contacted animals after refresh without exposing private user fields.
feedRouter.get("/animal/interested", userAuth, async (req, res) => {
  try {
    const requests = await ContactRequest.find({ requester: req.user._id })
      .select("animal status kind updatedAt")
      .sort({ updatedAt: -1 })
      .lean();

    // Older data may contain both enquiry and adoption threads for one animal.
    const latestByAnimal = new Map();
    for (const request of requests) {
      const animalId = request.animal.toString();
      if (!latestByAnimal.has(animalId)) {
        latestByAnimal.set(animalId, request);
      }
    }

    const animals = await Animal.find({
      _id: { $in: [...latestByAnimal.keys()] },
    }).select("name species breed age location.city location.address photos attributes health.vaccinated health.status about gender rescuedDate availableSince adoptionFee status").lean();

    const animalsById = new Map(animals.map((animal) => [animal._id.toString(), animal]));
    const data = [];
    for (const [animalId, request] of latestByAnimal) {
      const animal = animalsById.get(animalId);
      if (animal) {
        data.push({
          ...animal,
          contactRequestId: request._id,
          contactRequestStatus: request.status,
        });
      }
    }

    res.json({ data });
  } catch (error) {
    res.status(500).json({ message: "Could not load your interested animals." });
  }
});

module.exports = feedRouter;


/**
 * Query1: why we have added this in animal schema: 

```javascript
address: { type: String },
      coordinates: {
        type: {
          type: String,
          enum: ["Point"],
          default: "Point",
        },
        coordinates: {
          type: [Number], // [longitude, latitude] — MongoDB wants lng first, not lat first
        },
      },
```

I don't think so user is going to type or fill lat and long for animal, it is hard to remember the number. And why we don't have any such location type in user schema, suppose user enters the city or his area name or if we show a choose current location and user clicks on that to see the animals nearby. So how we are handling this.

Query2: in this code

```javascript
const filter = { status: "published" };

    if (species && species !== "All") {
      const allowedSpecies = ["Dog", "Cat", "Bird", "Rabbit", "Other"];
      if (!allowedSpecies.includes(species)) {
        return res.status(400).json({ message: "Invalid species: " + species });
      }
      filter.species = species;
    }
```

how we are filtering based on status, i don't understand the code, can you explain with example.

Query3: 

```javascript
const { species, lat, lng, page = 1, limit = 20 } = req.query;
```

how we are going to get lat and lng here if the user is not logged in and wants to see the animals list by near by

Qr4: What is this code means: 

```javascript
const projection = {
      name: 1, species: 1, breed: 1, age: 1,
      "location.city": 1, "location.address": 1, photos: 1, attributes: 1,
      "health.vaccinated": 1, "health.status": 1, createdAt: 1,
      about: 1, gender: 1, rescuedDate: 1, availableSince: 1, adoptionFee: 1, postedBy: 1,
    };
```

what is 1 denotes here.

Qr5: please explain me this code, how aggregate works and explain with examples:

```javascript
animals = await Animal.aggregate([
          {
            $geoNear: {
              near: { type: "Point", coordinates: [longitude, latitude] },
              distanceField: "distanceInMeters",
              maxDistance: radiusKm * 1000, // $geoNear works in meters
              query: filter, // species + status filter applied INSIDE the geo stage
              spherical: true,
            },
          },
          { $skip: skip },
          { $limit: limitNum },
          { $project: projection },
        ]);
```
 */