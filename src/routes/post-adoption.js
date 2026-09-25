const express = require("express");
const geocodeAddress = require("../utils/geocode");

const postAdoptionRouter = express.Router();

const { userAuth } = require("../middlewares/auth");
const Animal = require("../models/animals");

postAdoptionRouter.post("/animal/post-adoption", userAuth, async (req, res) => {
  try {
    const postedBy = req.user._id;

    // ---- 1. Whitelist what the user is allowed to send ----
    const {
      name,
      species,
      location,
      photos,
      breed,
      age,
      gender,
      about,
      attributes,
      health,
      rescuedDate,
      adoptionFee,
    } = req.body;

    if (!location || !location.city || !photos?.length) {
      return res.status(400).json({
        message: "Name, species, location.city, and at least one photo are required",
      });
    }

    let finalCoordinates = location.coordinates; // if GPS was used, this already exists

    // if the user typed an address and did NOT click "use current location",
    // location.coordinates will be undefined — so geocode it here instead
    if (!finalCoordinates) {
      const fullAddress = `${location.address}, ${location.city}`;
      const geoResult = await geocodeAddress(fullAddress);

      if (geoResult) {
        finalCoordinates = {
          type: "Point",
          coordinates: [geoResult.lng, geoResult.lat],
        };
      }
      // if geoResult is null (address not found), finalCoordinates stays undefined —
      // the animal still saves fine, just won't appear in radius searches later
    }

    const requiredFields = { name, species, location, photos };

    const missingFields = Object.keys(requiredFields).filter(
      (key) =>
        !requiredFields[key] ||
        (Array.isArray(requiredFields[key]) &&
          requiredFields[key].length === 0),
    );

    if (missingFields.length > 0) {
      return res.status(400).json({
        message: `Missing required field(s): ${missingFields.join(", ")}`,
      });
    }

    // ---- 3. Build the document — status is always 'draft' at creation, never user-supplied ----
    const animal = new Animal({
      name,
      species,
      location: {
        city: location.city,
        address: location.address,
        coordinates: finalCoordinates, // either from GPS or freshly geocoded, or absent
      },
      photos,
      breed,
      age,
      gender,
      about,
      attributes,
      health,
      rescuedDate,
      adoptionFee,
      postedBy,
      status: "draft",
    });

    const data = await animal.save();

    res.status(201).json({
      message:
        "Animal posted successfully! Add more details anytime before publishing.",
      data,
    });
  } catch (error) {
    res
      .status(400)
      .json({
        message: "Error posting animal for adoption",
        error: error.message,
      });
  }
});

postAdoptionRouter.get("/animal/my-posts", userAuth, async (req, res) => {
  try {
    const data = await Animal.find({ postedBy: req.user._id }).sort({ createdAt: -1 });
    res.json({ data });
  } catch (error) {
    res.status(400).json({ message: "Error fetching your animal posts", error: error.message });
  }
});

postAdoptionRouter.patch(
  "/animal/:animalId",
  userAuth,
  async (req, res) => {
    try {
      const { animalId } = req.params;
      const loggedInUserId = req.user._id;

      const animal = await Animal.findById(animalId);

      if (!animal) {
        return res.status(404).json({ message: "Animal not found" });
      }

      // ---- ownership check — same shape of thinking as your self-request check ----
      if (animal.postedBy.toString() !== loggedInUserId.toString()) {
        return res.status(403).json({
          message: "You are not allowed to edit this animal's details",
        });
      }

      const allowedUpdates = [
        "breed", "age", "gender", "about", "attributes",
        "health", "rescuedDate", "adoptionFee", "photos", "status",
      ];

      const requestedUpdates = Object.keys(req.body);
      const isValidUpdate = requestedUpdates.every((key) =>
        allowedUpdates.includes(key)
      );

      if (!isValidUpdate) {
        return res.status(400).json({ message: "Invalid update field(s)" });
      }

      requestedUpdates.forEach((key) => (animal[key] = req.body[key]));

      if (animal.status === "published") {
        const missingRecommendedFields = ["breed", "age", "about"].filter(
          (field) => animal[field] === undefined || animal[field] === null || animal[field] === "",
        );

        if (missingRecommendedFields.length > 0) {
          return res.status(400).json({
            message: "Complete the recommended fields before publishing",
            missingRecommendedFields,
          });
        }
      }

      await animal.save();

      res.json({ message: "Animal details updated", data: animal });
    } catch (err) {
      res.status(400).send("Error: " + err.message);
    }
  }
);

module.exports = postAdoptionRouter;


/**
 * Case 1: User clicks "Use current location" button on the feed page

Same navigator.geolocation browser API as before, but now it's on your AnimalFeed.jsx component, and used to call the feed GET endpoint — not the post endpoint.

// frontend/src/components/AnimalFeed.jsx

const handleUseCurrentLocation = () => {
  navigator.geolocation.getCurrentPosition(
    (position) => {
      const lat = position.coords.latitude;
      const lng = position.coords.longitude;
      fetchFeed({ lat, lng }); // calls your backend feed API with these
    },
    () => {
      setLocationPromptVisible(true); // permission denied — show manual options
    }
  );
};

const fetchFeed = async ({ lat, lng } = {}) => {
  const params = new URLSearchParams();
  if (lat && lng) {
    params.append("lat", lat);
    params.append("lng", lng);
  }
  const res = await axios.get(`/api/animal/feed?${params.toString()}`);
  setAnimals(res.data.data);
};

This needs no login at all — navigator.geolocation is a pure browser permission prompt, and your /animal/feed route (from earlier) has no userAuth middleware. Coordinates flow straight from GPS → URL query params → your existing $geoNear aggregation. No geocoding needed here at all, because GPS already gives raw numbers.



Case 2: User types an area name (e.g., "Koramangala") on the feed page

This is the case that actually needs geocoding before calling your feed API — and this time, since it's just a search box (not sensitive form data going into your DB), doing the geocoding directly in the frontend is perfectly fine and simpler — no API key secrecy concern for a public, free service like Nominatim used for read-only lookups.

// frontend/src/components/AnimalFeed.jsx

const handleAreaSearch = async (typedText) => {
  try {
    const geoRes = await axios.get("https://nominatim.openstreetmap.org/search", {
      params: { q: typedText, format: "json", limit: 1 },
    });

    if (geoRes.data.length === 0) {
      setLocationError("Couldn't find that location — try a different area name.");
      return;
    }

    const { lat, lon } = geoRes.data[0];
    fetchFeed({ lat, lng: lon }); // same function as Case 1 — feed API doesn't care where lat/lng came from
  } catch (err) {
    setLocationError("Something went wrong finding that location.");
  }
};

<input
  placeholder="Type your area..."
  onKeyDown={(e) => {
    if (e.key === "Enter") handleAreaSearch(e.target.value);
  }}
/>
 */
