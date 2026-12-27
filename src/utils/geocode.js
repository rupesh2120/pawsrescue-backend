// backend/utils/geocode.js
const axios = require("axios");

const geocodeAddress = async (addressText) => {
  try {
    // Nominatim (OpenStreetMap) — free, no API key needed, rate-limited
    const response = await axios.get("https://nominatim.openstreetmap.org/search", {
      timeout: 5000, maxRedirects: 0, maxContentLength: 65536,
      params: { q: addressText, format: "json", limit: 1 },
      headers: { "User-Agent": "PawsRescueApp" }, // Nominatim requires this
    });

    if (response.data.length === 0) return null; // address not found

    const { lat, lon } = response.data[0];
    return { lat: parseFloat(lat), lng: parseFloat(lon) };
  } catch (err) {
    return null; // geocoding failed — don't crash the whole post
  }
};

module.exports = geocodeAddress;