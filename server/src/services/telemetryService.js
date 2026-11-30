
const Telemetry = require("../models/Telemetry");

// Save a new telemetry record.
const saveTelemetry = async (telemetryData) => {
  return Telemetry.create(telemetryData);
};

// Validate and convert timestamp filters.
const parseDate = (value, fieldName) => {
  if (value === undefined || value === null || value === "") {
    return null;
  }

  const date = value instanceof Date ? value : new Date(value);

  if (Number.isNaN(date.getTime())) {
    throw new Error(`A valid ${fieldName} is required`);
  }

  return date;
};

// Retrieve telemetry for a device with optional filters.
const getTelemetryByDevice = async (deviceId, filters = {}) => {
  if (typeof deviceId !== "string" || !deviceId.trim()) {
    throw new Error("A valid deviceId is required");
  }

  const query = {
    deviceId: deviceId.trim()
  };

  // Support both startDate/endDate and from/to.
  const startDate = parseDate(
    filters.startDate ?? filters.from,
    "startDate"
  );

  const endDate = parseDate(
    filters.endDate ?? filters.to,
    "endDate"
  );

  if (startDate && endDate && startDate > endDate) {
    throw new Error("startDate cannot be later than endDate");
  }

  // Apply timestamp filtering.
  if (startDate || endDate) {
    query.timestamp = {};

    if (startDate) {
      query.timestamp.$gte = startDate;
    }

    if (endDate) {
      query.timestamp.$lte = endDate;
    }
  }

  // Apply metric filtering.
  if (filters.metric !== undefined && filters.metric !== null) {
    if (
      typeof filters.metric !== "string" ||
      !filters.metric.trim()
    ) {
      throw new Error("A valid metric is required");
    }

    query.metric = filters.metric.trim();
  }

  // Default sorting: newest first.
  const sort = filters.sort ?? "desc";

  if (sort !== "asc" && sort !== "desc") {
    throw new Error("sort must be either asc or desc");
  }

  const sortOrder = sort === "asc" ? 1 : -1;

  // Return matching records. No matches produce an empty array.
  return Telemetry.find(query).sort({
    timestamp: sortOrder
  });
};

module.exports = {
  saveTelemetry,
  getTelemetryByDevice
};
